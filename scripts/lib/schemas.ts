type Json = Record<string, unknown>;

const SCHEMA_MAPS = new Set(['properties', 'patternProperties', '$defs', 'definitions']);
const SCHEMA_LISTS = new Set(['prefixItems']);
const COMBINATIONS = new Set(['allOf', 'anyOf', 'oneOf']);
const SINGLE_SCHEMAS = new Set([
  'items',
  'additionalProperties',
  'unevaluatedProperties',
  'unevaluatedItems',
  'not',
  'contains',
  'propertyNames',
  'if',
  'then',
  'else',
]);
/** Documentation, or keywords rewritten below. They do not validate anything in JSON Schema. */
const DROPPED = new Set([
  'nullable',
  'example',
  'examples',
  'xml',
  'externalDocs',
  'discriminator',
  'readOnly',
  'writeOnly',
  'exclusiveMinimum',
  'exclusiveMaximum',
]);
const COMPONENT = '#/components/schemas/';

const isObject = (value: unknown): value is Json =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function resolvePointer(document: unknown, reference: string): unknown {
  if (!reference.startsWith('#/')) throw new Error(`Unsupported reference "${reference}"`);
  const found = reference
    .slice(2)
    .split('/')
    .map((part) => decodeURIComponent(part).replaceAll('~1', '/').replaceAll('~0', '~'))
    .reduce<unknown>((node, part) => (node as Json | undefined)?.[part], document);
  if (found === undefined) throw new Error(`Reference "${reference}" does not exist`);
  return found;
}

/** Follows references to reach a parameter, response or other non-schema object. */
export function dereference<T>(document: unknown, node: unknown): T {
  let current = node;
  for (let depth = 0; isObject(current) && typeof current['$ref'] === 'string'; depth += 1) {
    if (depth > 20) throw new Error(`Circular reference "${current['$ref']}"`);
    current = resolvePointer(document, current['$ref']);
  }
  return current as T;
}

/**
 * Converts OpenAPI schemas to JSON Schema 2020-12 as seen in responses. References to components
 * are kept, so recursive models work.
 */
export class SchemaConverter {
  readonly componentsId: string;
  private readonly isOpenApi30: boolean;

  constructor(
    private readonly document: Json,
    api: string,
  ) {
    this.componentsId = `${api}.components`;
    this.isOpenApi30 = String(document['openapi']).startsWith('3.0');
  }

  components(): Json {
    const schemas = (this.document['components'] as Json | undefined)?.['schemas'] ?? {};
    return {
      components: {
        schemas: Object.fromEntries(
          Object.entries(schemas).map(([name, schema]) => [name, this.convert(schema)]),
        ),
      },
    };
  }

  /** `hidden` names properties that another part of the same allOf makes write-only. */
  convert(
    schema: unknown,
    inlined: readonly string[] = [],
    hidden: readonly string[] = [],
  ): unknown {
    if (!isObject(schema)) return schema;
    const child = (value: unknown): unknown => this.convert(value, inlined);

    const reference = schema['$ref'];
    if (typeof reference === 'string') {
      const target = this.reference(reference, inlined);
      // OpenAPI 3.0 ignores everything beside $ref.
      const siblings = Object.fromEntries(Object.entries(schema).filter(([key]) => key !== '$ref'));
      if (this.isOpenApi30 || Object.keys(siblings).length === 0) return target;
      return { ...(child(siblings) as Json), allOf: [target, ...this.list(siblings, child)] };
    }

    const writeOnly = [...hidden, ...this.writeOnlyNames(schema)];
    const result: Json = {};
    for (const [key, value] of Object.entries(schema)) {
      if (DROPPED.has(key) || key.startsWith('x-')) continue;
      if (SCHEMA_MAPS.has(key) && isObject(value)) {
        result[key] = Object.fromEntries(
          Object.entries(value).map(([name, item]) => [
            name,
            // "false" rejects any value: a write-only property must never be returned.
            key === 'properties' && this.isWriteOnly(item) ? false : child(item),
          ]),
        );
      } else if (COMBINATIONS.has(key) && Array.isArray(value)) {
        result[key] = value.map((part) => this.convertPart(part, inlined, writeOnly));
      } else if (key === 'required' && Array.isArray(value)) {
        const kept = value.filter((name: string) => !writeOnly.includes(name));
        if (kept.length > 0) result[key] = kept;
      } else if (SCHEMA_LISTS.has(key) && Array.isArray(value)) {
        result[key] = value.map(child);
      } else if (SINGLE_SCHEMAS.has(key)) {
        result[key] = child(value);
      } else {
        result[key] = value;
      }
    }
    this.convertBounds(schema, result);
    return this.isOpenApi30 && schema['nullable'] === true ? allowNull(result) : result;
  }

  private list(siblings: Json, child: (value: unknown) => unknown): unknown[] {
    return Array.isArray(siblings['allOf']) ? siblings['allOf'].map(child) : [];
  }

  private reference(reference: string, inlined: readonly string[]): unknown {
    if (reference.startsWith(COMPONENT)) return { $ref: this.componentsId + reference };
    if (inlined.includes(reference)) {
      throw new Error(`Recursive schema "${reference}" must be moved to components/schemas`);
    }
    return this.convert(resolvePointer(this.document, reference), [...inlined, reference]);
  }

  /** In OpenAPI 3.0 exclusiveMinimum is a flag on minimum; in JSON Schema it is the limit. */
  private convertBounds(source: Json, result: Json): void {
    for (const [limit, exclusive] of [
      ['minimum', 'exclusiveMinimum'],
      ['maximum', 'exclusiveMaximum'],
    ] as const) {
      if (typeof source[exclusive] === 'number') result[exclusive] = source[exclusive];
      if (source[exclusive] === true && limit in source) {
        result[exclusive] = source[limit];
        delete result[limit];
      }
    }
  }

  /** Names of the write-only properties of a schema, including those it inherits. */
  private writeOnlyNames(node: unknown, visited = new Set<unknown>()): string[] {
    const schema = dereference<unknown>(this.document, node);
    if (!isObject(schema) || visited.has(schema)) return [];
    visited.add(schema);
    const own = Object.entries(isObject(schema['properties']) ? schema['properties'] : {})
      .filter(([, property]) => this.isWriteOnly(property))
      .map(([name]) => name);
    const parents = Array.isArray(schema['allOf']) ? schema['allOf'] : [];
    return [...own, ...parents.flatMap((parent) => this.writeOnlyNames(parent, visited))];
  }

  private isWriteOnly(property: unknown): boolean {
    if (isObject(property) && property['writeOnly'] === true && !this.isOpenApi30) return true;
    return dereference<Json | undefined>(this.document, property)?.['writeOnly'] === true;
  }

  /**
   * One part of a combined schema may require a property that another part makes write-only. A referenced
   * part is then copied, because the original must keep its requirement where it is used alone.
   */
  private convertPart(part: unknown, inlined: readonly string[], writeOnly: readonly string[]) {
    const reference = isObject(part) ? part['$ref'] : undefined;
    if (typeof reference !== 'string') return this.convert(part, inlined, writeOnly);
    const target = dereference<Json>(this.document, part);
    const known = this.writeOnlyNames(target);
    const required = Array.isArray(target['required']) ? (target['required'] as string[]) : [];
    const affected = required.some((name) => writeOnly.includes(name) && !known.includes(name));
    return affected && !inlined.includes(reference)
      ? this.convert(target, [...inlined, reference], writeOnly)
      : this.convert(part, inlined);
  }
}

function allowNull(schema: Json): Json {
  if (typeof schema['type'] !== 'string') return { anyOf: [schema, { type: 'null' }] };
  const values = schema['enum'] as unknown[] | undefined;
  return {
    ...schema,
    type: [schema['type'], 'null'],
    ...(values && !values.includes(null) ? { enum: [...values, null] } : {}),
  };
}
