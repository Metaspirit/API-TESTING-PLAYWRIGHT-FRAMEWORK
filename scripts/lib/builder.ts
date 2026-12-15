import type { OpenAPIV3 } from 'openapi-types';
import { dereference } from './schemas';

interface Schema {
  readonly type?: string | readonly string[];
  readonly format?: string;
  readonly enum?: readonly unknown[];
  readonly pattern?: string;
  readonly nullable?: boolean;
  readonly readOnly?: boolean;
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, unknown>>;
  readonly items?: unknown;
  readonly allOf?: readonly unknown[];
  readonly oneOf?: readonly unknown[];
  readonly anyOf?: readonly unknown[];
  readonly minimum?: number;
  readonly maximum?: number;
  readonly exclusiveMinimum?: number | boolean;
  readonly exclusiveMaximum?: number | boolean;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minItems?: number;
  readonly maxItems?: number;
}

const MAX_DEPTH = 4;
const quote = (value: unknown): string => JSON.stringify(value);

/** Follows references and combines allOf, taking the first choice of oneOf and anyOf. */
function flatten(document: OpenAPIV3.Document, node: unknown, depth = 0): Schema {
  const schema = dereference<Schema | undefined>(document, node) ?? {};
  if (depth > MAX_DEPTH) return schema;
  const parts = [...(schema.allOf ?? []), ...(schema.oneOf ?? schema.anyOf ?? []).slice(0, 1)].map(
    (part) => flatten(document, part, depth + 1),
  );
  return [...parts, schema].reduce<Schema>(
    (merged, part) => ({
      ...merged,
      ...part,
      properties: { ...merged.properties, ...part.properties },
      required: [...new Set([...(merged.required ?? []), ...(part.required ?? [])])],
    }),
    {},
  );
}

function typeOf(schema: Schema): string {
  const type = [schema.type ?? []].flat().find((name) => name !== 'null');
  if (type) return type;
  return schema.items ? 'array' : Object.keys(schema.properties ?? {}).length ? 'object' : 'string';
}

/** Inclusive limits. Exclusive ones are only converted for integers, where the next value is known. */
function limits(schema: Schema): { min?: number; max?: number } {
  const type = typeOf(schema);
  const pick = (min: number | undefined, max: number | undefined) => ({
    ...(min === undefined ? {} : { min }),
    ...(max === undefined ? {} : { max }),
  });
  if (type === 'string') return pick(schema.minLength, schema.maxLength);
  if (type === 'array') return pick(schema.minItems, schema.maxItems);
  if (type !== 'integer' && type !== 'number') return {};

  const inclusive = (
    limit: number | undefined,
    exclusive: number | boolean | undefined,
    step: 1 | -1,
  ): number | undefined => {
    const bound = typeof exclusive === 'number' ? exclusive : exclusive ? limit : undefined;
    if (bound === undefined) return limit;
    return type === 'integer' ? bound + step : undefined;
  };
  return pick(
    inclusive(schema.minimum, schema.exclusiveMinimum, 1),
    inclusive(schema.maximum, schema.exclusiveMaximum, -1),
  );
}

function rule(schema: Schema, required: boolean): string {
  const nullable = schema.nullable ?? [schema.type].flat().includes('null');
  return quote({
    type: typeOf(schema),
    ...(required ? { required } : {}),
    ...(nullable ? { nullable } : {}),
    ...(schema.enum ? { enum: schema.enum.filter((value) => value !== null) } : {}),
    ...(schema.format ? { format: schema.format } : {}),
    ...(schema.pattern ? { pattern: schema.pattern } : {}),
    ...limits(schema),
  });
}

/** IDs use the full range, so that they do not collide with existing records. */
const largestId = ({ format }: Schema): number =>
  format === 'int32' ? 2 ** 31 - 1 : Number.MAX_SAFE_INTEGER;

/** Source code of an expression that produces a valid value. */
function valueCode(document: OpenAPIV3.Document, node: unknown, depth = 0, name = ''): string {
  const schema = flatten(document, node);
  const { min, max } = limits(schema);
  if (schema.enum) return `this.faker.helpers.arrayElement(${quote(schema.enum)} as const)`;
  switch (typeOf(schema)) {
    case 'boolean':
      return 'this.faker.datatype.boolean()';
    case 'integer':
    case 'number': {
      const low = min ?? Math.min(1, max ?? 1);
      const range = {
        min: low,
        max: max ?? Math.max(name === 'id' ? largestId(schema) : 1000, low),
      };
      return typeOf(schema) === 'integer'
        ? `this.faker.number.int(${quote(range)})`
        : `this.faker.number.float(${quote({ ...range, fractionDigits: 2 })})`;
    }
    case 'array': {
      const item = depth < MAX_DEPTH ? valueCode(document, schema.items, depth + 1) : '';
      return `[${Array(Math.max(1, min ?? 1))
        .fill(item)
        .join(', ')}]`;
    }
    case 'object':
      return depth < MAX_DEPTH ? objectCode(document, schema, true, depth + 1) : '{}';
  }
  if (schema.pattern) return `this.faker.helpers.fromRegExp(/${schema.pattern}/)`;
  switch (schema.format) {
    case 'date-time':
      return 'this.faker.date.recent().toISOString()';
    case 'date':
      return 'this.faker.date.recent().toISOString().slice(0, 10)';
    case 'email':
      return '`${this.unique()}@${this.faker.internet.domainName()}`';
    case 'uuid':
      return 'this.faker.string.uuid()';
    case 'uri':
    case 'url':
      return 'this.faker.internet.url()';
    default:
      return `this.unique(${max ?? ''})`;
  }
}

/** With `fillOptional`, optional properties are included when there are no mandatory ones. */
function objectCode(
  document: OpenAPIV3.Document,
  schema: Schema,
  fillOptional: boolean,
  depth = 0,
): string {
  const writable = Object.entries(schema.properties ?? {}).filter(
    ([, property]) => !flatten(document, property).readOnly,
  );
  const mandatory = writable.filter(([name]) => schema.required?.includes(name));
  const chosen = mandatory.length === 0 && fillOptional ? writable : mandatory;
  const fields = chosen.map(
    ([name, value]) => `${quote(name)}: ${valueCode(document, value, depth, name)}`,
  );
  return `{ ${fields.join(', ')} }`;
}

export interface RequestBody {
  readonly schema: unknown;
  /** TypeScript type of the body, based on the generated types. */
  readonly type: string;
}

/** Finds the JSON request body of an operation, given its method and templated path. */
export function findRequestBody(
  document: OpenAPIV3.Document,
  method: string,
  template: string,
): RequestBody | undefined {
  const item = dereference<OpenAPIV3.PathItemObject>(document, document.paths[template]);
  const operation = item[method.toLowerCase() as OpenAPIV3.HttpMethods];
  if (!operation?.requestBody) return undefined;
  const body = dereference<OpenAPIV3.RequestBodyObject>(document, operation.requestBody);
  const json = Object.entries(body.content).find(([type]) => /\bjson\b/i.test(type));
  if (!json?.[1].schema) return undefined;

  const [mediaType, { schema }] = json;
  const component = /^#\/components\/schemas\/([^/]+)$/.exec(
    '$ref' in schema ? schema.$ref : '',
  )?.[1];
  return {
    schema,
    type: component
      ? `components['schemas'][${quote(component)}]`
      : `NonNullable<paths[${quote(template)}]['${method.toLowerCase()}']['requestBody']>` +
        `['content'][${quote(mediaType)}]`,
  };
}

export function builderSource(
  document: OpenAPIV3.Document,
  { schema: node, type }: RequestBody,
  { api, className }: { readonly api: string; readonly className: string },
): string {
  const schema = flatten(document, node);
  const rules = Object.entries(schema.properties ?? {})
    .map(([name, value]) => ({ name, property: flatten(document, value) }))
    .filter(({ property }) => !property.readOnly)
    .map(
      ({ name, property }) =>
        `${quote(name)}: ${rule(property, schema.required?.includes(name) ?? false)}`,
    );
  return `import type { ${type.startsWith('components') ? 'components' : 'paths'} } from '@api-types/${api}';
import { BaseBuilder } from '@builders/BaseBuilder';

type Payload = ${type};

/** Drafted from the contract. Review it, then keep it up to date by hand. */
export default class ${className} extends BaseBuilder<Payload> {
  protected readonly rules = { ${rules.join(',\n')} } as const;

  valid(): this {
    return this.set(${objectCode(document, schema, true)});
  }
}
`;
}
