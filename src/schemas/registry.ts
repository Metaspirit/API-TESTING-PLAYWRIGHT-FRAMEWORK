import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { Ajv2020, type ErrorObject, type ValidateFunction } from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import { ConfigError } from '@core/errors';

export type JsonSchema = Record<string, unknown>;

export interface SchemaError {
  /** JSON pointer to the offending value. Empty for the whole document. */
  readonly pointer: string;
  readonly message: string;
  readonly actual: unknown;
}

const isObject = (value: unknown): value is JsonSchema =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Loads every <directory>/<api>/*.json file on first use. Each file maps schema IDs to schemas, so
 * hand-written files can sit beside generated ones; an ID may only be defined once.
 */
export class SchemaRegistry {
  private readonly ajv = new Ajv2020({
    strict: false,
    allErrors: true,
    verbose: true,
    logger: false,
  });
  private readonly schemas = new Map<string, JsonSchema>();
  private readonly loadedApis = new Set<string>();
  private readonly compiled = new Map<string, ValidateFunction>();

  constructor(
    private readonly directory: string = import.meta.dirname,
    /** Report properties the schema does not declare, unless it explicitly allows them. */
    private readonly strict: boolean = false,
  ) {
    addFormats(this.ajv);
  }

  has(id: string): boolean {
    this.load(id);
    return this.schemas.has(id);
  }

  /** Returns all violations, or an empty list when the data is valid. */
  validate(id: string, data: unknown): SchemaError[] {
    if (!this.has(id)) {
      throw new ConfigError(`Schema "${id}" not found. Re-run the import script or check the ID.`);
    }
    let validate = this.compiled.get(id);
    if (!validate) {
      const schema = this.schemas.get(id)!;
      validate = this.ajv.compile(this.strict ? this.seal(schema) : schema);
      this.compiled.set(id, validate);
    }
    return validate(data) ? [] : (validate.errors ?? []).map(toSchemaError);
  }

  private load(id: string): void {
    const [api = ''] = id.split('.');
    if (this.loadedApis.has(api)) return;
    this.loadedApis.add(api);
    const folder = path.join(this.directory, api);
    if (!api || !existsSync(folder)) return;

    const added: [string, JsonSchema][] = [];
    for (const file of readdirSync(folder).filter((name) => name.endsWith('.json'))) {
      const content = JSON.parse(readFileSync(path.join(folder, file), 'utf8')) as JsonSchema;
      for (const [schemaId, schema] of Object.entries(content)) {
        if (this.schemas.has(schemaId)) {
          throw new ConfigError(`Schema "${schemaId}" is defined twice (second time in ${file})`);
        }
        this.schemas.set(schemaId, schema as JsonSchema);
        added.push([schemaId, schema as JsonSchema]);
      }
    }
    // Registered after everything is loaded, because sealing follows references between files.
    for (const [schemaId, schema] of added) {
      this.ajv.addSchema(this.strict ? this.sealComponents(schema) : schema, schemaId);
    }
  }

  private sealComponents(schema: JsonSchema): JsonSchema {
    const { components } = schema;
    if (!isObject(components) || !isObject(components['schemas'])) return schema;
    // Component roots stay open, since another schema may extend them through allOf.
    const schemas = mapValues(components['schemas'], (value) => this.sealChildren(value));
    return { ...schema, components: { ...components, schemas } };
  }

  private seal(node: unknown): JsonSchema {
    const sealed = this.sealChildren(node);
    if (!isObject(sealed)) return sealed as JsonSchema;
    const decided = 'additionalProperties' in sealed || 'unevaluatedProperties' in sealed;
    return decided || !this.declaresProperties(node)
      ? sealed
      : { ...sealed, unevaluatedProperties: false };
  }

  private sealChildren(node: unknown): unknown {
    if (!isObject(node)) return node;
    const result: JsonSchema = { ...node };
    if (isObject(node['properties'])) {
      result['properties'] = mapValues(node['properties'], (value) => this.seal(value));
    }
    for (const key of ['items', 'additionalProperties']) {
      if (isObject(node[key])) result[key] = this.seal(node[key]);
    }
    if (Array.isArray(node['prefixItems'])) {
      result['prefixItems'] = node['prefixItems'].map((item) => this.seal(item));
    }
    for (const key of ['allOf', 'anyOf', 'oneOf']) {
      const branches = node[key];
      if (Array.isArray(branches)) result[key] = branches.map((item) => this.sealChildren(item));
    }
    return result;
  }

  /** False for free-form objects, where every property is undeclared by design. */
  private declaresProperties(node: unknown, visited = new Set<string>()): boolean {
    if (!isObject(node)) return false;
    if (isObject(node['properties'])) return true;
    const reference = node['$ref'];
    if (typeof reference === 'string' && !visited.has(reference)) {
      visited.add(reference);
      if (this.declaresProperties(this.resolve(reference), visited)) return true;
    }
    return ['allOf', 'anyOf', 'oneOf'].some((key) => {
      const branches = node[key];
      return (
        Array.isArray(branches) && branches.some((item) => this.declaresProperties(item, visited))
      );
    });
  }

  private resolve(reference: string): unknown {
    const [id = '', pointer = ''] = reference.split('#');
    return pointer
      .split('/')
      .slice(1)
      .map((part) => decodeURIComponent(part).replaceAll('~1', '/').replaceAll('~0', '~'))
      .reduce<unknown>(
        (node, part) => (isObject(node) ? node[part] : undefined),
        this.schemas.get(id),
      );
  }
}

const mapValues = (object: JsonSchema, map: (value: unknown) => unknown): JsonSchema =>
  Object.fromEntries(Object.entries(object).map(([key, value]) => [key, map(value)]));

function toSchemaError(error: ErrorObject): SchemaError {
  const { instancePath, message = 'is invalid', params, data } = error;
  const name = (params['additionalProperty'] ?? params['unevaluatedProperty']) as
    string | undefined;
  if (name !== undefined) {
    return {
      pointer: `${instancePath}/${name.replaceAll('~', '~0').replaceAll('/', '~1')}`,
      message: 'is not declared in the schema',
      actual: isObject(data) ? data[name] : undefined,
    };
  }
  if (error.keyword === 'false schema') {
    return { pointer: instancePath, message: 'must not be returned', actual: data };
  }
  const allowed = params['allowedValues'] as readonly unknown[] | undefined;
  return {
    pointer: instancePath,
    message: allowed ? `must be one of ${JSON.stringify(allowed)}` : message,
    actual: data,
  };
}
