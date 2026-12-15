import { expect as baseExpect, type APIResponse } from '@playwright/test';
import { documentedAs, schemaId } from '@core/collection';
import { ConfigError } from '@core/errors';
import { getMetadata, type ResponseMetadata } from '@core/exchange';
import { SchemaRegistry } from '@schemas/registry';
import { Redactor } from '@utils/redact';

export interface ProblemExpectation {
  readonly status?: number;
  readonly type?: string;
  readonly title?: string | RegExp;
  /** A field the problem must point at in its "errors" member. */
  readonly field?: string;
}

export interface PageExpectation {
  /** Dotted path to the array of items. Omit when the body itself is the array. */
  readonly items?: string;
  /** The requested page size, which the page must not exceed. */
  readonly size: number;
  /** Dotted path to the total number of items. */
  readonly total?: string;
}

export interface ApiMatchers<R> {
  /** Passes when the status is the given one, or one of several. */
  toHaveStatus(expected: number | readonly number[]): Promise<R>;
  /** Passes when the status is documented for the endpoint, explicitly or through "default". */
  toBeDocumented(): Promise<R>;
  /** Validates the body. Without an ID, uses the schema documented for this endpoint and status. */
  toMatchSchema(id?: string): Promise<R>;
  /** Takes milliseconds, or the name of an slaMs group in the environment file. */
  toRespondWithin(limit: number | string): Promise<R>;
  toHaveHeader(name: string, value?: string | RegExp): Promise<R>;
  /** Checks for RFC 9457 problem details. */
  toMatchProblemDetails(expected?: ProblemExpectation): Promise<R>;
  /** Fails if any of these fields appears at any depth, whatever its value. */
  toNotExposeFields(names: readonly string[]): Promise<R>;
  toBePaginated(expected: PageExpectation): Promise<R>;
  /** Checks an array of objects by a dotted path. */
  toBeSortedBy(path: string, direction?: 'asc' | 'desc'): R;
  toBeIsoDateTime(): R;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- Playwright's extension point
  namespace PlaywrightTest {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars, @typescript-eslint/no-empty-object-type -- must match the original
    interface Matchers<R, T = unknown> extends ApiMatchers<R> {}
  }
}

interface MatcherResult {
  readonly pass: boolean;
  readonly message: () => string;
  readonly expected?: unknown;
  readonly actual?: unknown;
}

const MAX_BODY = 1_000;
const MAX_ERRORS = 20;
// RFC 3339, with real calendar dates checked separately.
const ISO_DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d:([0-5]\d|60)(\.\d+)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

const show = (value: unknown): string => JSON.stringify(value) ?? String(value);

const redactorOf = (response: APIResponse): Redactor =>
  getMetadata(response)?.redactor ?? new Redactor();

async function describe(response: APIResponse): Promise<string> {
  const redactor = redactorOf(response);
  const record = getMetadata(response)?.record;
  const body = record?.response?.body ?? redactor.text(await response.text());
  return [
    `Request:        ${record?.request.method ?? ''} ${redactor.url(response.url())}`,
    `Status:         ${response.status()} ${response.statusText()}`,
    `Correlation ID: ${record?.correlationId ?? '(not sent through ApiClient)'}`,
    `Body:           ${body.length > MAX_BODY ? `${body.slice(0, MAX_BODY)}…` : body || '(empty)'}`,
  ].join('\n');
}

/** `expectation` completes the sentence "Expected response (not) ...". */
async function result(
  response: APIResponse,
  pass: boolean,
  expectation: string,
  details: readonly string[] = [],
): Promise<MatcherResult> {
  const context = await describe(response);
  const heading = `Expected response ${pass ? 'not ' : ''}${expectation}`;
  return { pass, message: () => [heading, ...details, '', context].join('\n') };
}

function requireMetadata(response: APIResponse, matcher: string): ResponseMetadata {
  const metadata = getMetadata(response);
  if (!metadata) throw new ConfigError(`${matcher} needs a response returned by ApiClient`);
  return metadata;
}

async function jsonBody(response: APIResponse): Promise<{ value: unknown } | undefined> {
  try {
    return { value: await response.json() };
  } catch {
    return undefined;
  }
}

const at = (value: unknown, path: string | undefined): unknown =>
  path
    ? path
        .split('.')
        .reduce<unknown>((node, key) => (node as Record<string, unknown>)?.[key], value)
    : value;

const matches = (actual: unknown, expected: string | RegExp): boolean =>
  typeof actual === 'string' &&
  (typeof expected === 'string' ? actual === expected : new RegExp(expected).test(actual));

function findFields(value: unknown, names: ReadonlySet<string>, pointer = ''): string[] {
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) => {
    const here = `${pointer}/${key}`;
    const found = !Array.isArray(value) && names.has(key.toLowerCase()) ? [here] : [];
    return [...found, ...findFields(child, names, here)];
  });
}

/** Accepts the usual layouts: { errors: { name: … } } and { errors: [{ field|pointer|…: name }] }. */
function pointsAtField(errors: unknown, field: string): boolean {
  if (Array.isArray(errors)) {
    return errors.some((error: unknown) =>
      ['field', 'name', 'path', 'pointer', 'property'].some((key) => {
        const value = at(error, key);
        return typeof value === 'string' && value.split(/[/.#]+/).includes(field);
      }),
    );
  }
  return errors !== null && typeof errors === 'object' && Object.hasOwn(errors, field);
}

/** Error for a check that cannot be evaluated. Thrown, so that ".not" cannot turn it into a pass. */
async function cannotCheck(response: APIResponse, reason: string): Promise<never> {
  throw new Error(`${reason}\n\n${await describe(response)}`);
}

export function createMatchers(schemas: SchemaRegistry) {
  return {
    toHaveStatus(response: APIResponse, expected: number | readonly number[]) {
      const allowed = typeof expected === 'number' ? [expected] : expected;
      const pass = allowed.includes(response.status());
      return result(response, pass, `to have status ${allowed.join(' or ')}`, [
        `Received:       ${response.status()}`,
      ]);
    },

    toBeDocumented(response: APIResponse) {
      const { collection, endpointKey } = requireMetadata(response, 'toBeDocumented');
      const { responses } = collection.endpoints[endpointKey]!;
      const pass = documentedAs(responses, response.status()) !== undefined;
      return result(response, pass, `to have a documented status (${responses.join(', ')})`);
    },

    async toMatchSchema(response: APIResponse, id?: string) {
      let schema = id;
      if (schema === undefined) {
        const { collection, endpointKey } = requireMetadata(response, 'toMatchSchema()');
        const { api, resource, endpoints } = collection;
        const { responses } = endpoints[endpointKey]!;
        const documented = documentedAs(responses, response.status());
        if (documented === undefined) {
          return cannotCheck(
            response,
            `Status ${response.status()} is not documented for ${api}.${resource}.${endpointKey} ` +
              `(documented: ${responses.join(', ')}). This is a contract violation.`,
          );
        }
        schema = schemaId(api, resource, endpointKey, documented);
        if (!schemas.has(schema)) {
          return cannotCheck(
            response,
            `The contract defines no body schema for "${schema}", so there is nothing to validate. ` +
              'Use toHaveStatus() and report the gap in the spec.',
          );
        }
      }
      const body = await jsonBody(response);
      if (!body) return cannotCheck(response, `Cannot validate "${schema}": the body is not JSON.`);

      const redactor = redactorOf(response);
      const errors = schemas.validate(schema, body.value);
      const details = errors.slice(0, MAX_ERRORS).map(({ pointer, message, actual }) => {
        const sensitive = redactor.isSensitiveName(pointer.split('/').at(-1) ?? '');
        const text = sensitive ? '[REDACTED]' : show(redactor.value(actual));
        return `  ${pointer || '(root)'} ${message}, received ${text.slice(0, 200)}`;
      });
      if (errors.length > MAX_ERRORS) details.push(`  … and ${errors.length - MAX_ERRORS} more`);
      return result(response, errors.length === 0, `to match schema "${schema}"`, details);
    },

    toRespondWithin(response: APIResponse, limit: number | string) {
      const { env, record } = requireMetadata(response, 'toRespondWithin');
      const limitMs = typeof limit === 'number' ? limit : env.slaMs[limit];
      if (limitMs === undefined) {
        throw new ConfigError(`No slaMs limit "${limit}" in ENV "${env.name}"`);
      }
      const group = typeof limit === 'string' ? ` (${limit})` : '';
      return result(
        response,
        record.durationMs <= limitMs,
        `to arrive within ${limitMs} ms${group}`,
        [`Received:       ${record.durationMs} ms`],
      );
    },

    toHaveHeader(response: APIResponse, name: string, value?: string | RegExp) {
      const actual = response.headers()[name.toLowerCase()];
      const pass = value === undefined ? actual !== undefined : matches(actual, value);
      const shown =
        actual === undefined ? '(absent)' : redactorOf(response).headers({ [name]: actual })[name];
      return result(
        response,
        pass,
        `to have header "${name}"${value === undefined ? '' : ` matching ${String(value)}`}`,
        [`Received:       ${shown}`],
      );
    },

    async toMatchProblemDetails(response: APIResponse, expected: ProblemExpectation = {}) {
      const problems: string[] = [];
      const contentType = response.headers()['content-type'] ?? '(absent)';
      if (!/^application\/problem\+json\b/i.test(contentType)) {
        problems.push(`content-type must be application/problem+json, received ${contentType}`);
      }
      const body = (await jsonBody(response))?.value;
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        problems.push('body must be a JSON object');
      } else {
        const { type, title, status, detail, instance } = body as Record<string, unknown>;
        for (const [name, value] of Object.entries({ type, title, detail, instance })) {
          if (value !== undefined && typeof value !== 'string') {
            problems.push(`"${name}" must be a string`);
          }
        }
        if (title === undefined && type === undefined) {
          problems.push('"type" or "title" must be present');
        }
        if (status !== undefined && status !== response.status()) {
          problems.push(`"status" must equal the HTTP status, received ${show(status)}`);
        }
        if (expected.status !== undefined && response.status() !== expected.status) {
          problems.push(`HTTP status must be ${expected.status}`);
        }
        if (expected.type !== undefined && type !== expected.type) {
          problems.push(`"type" must be ${show(expected.type)}, received ${show(type)}`);
        }
        if (expected.title !== undefined && !matches(title, expected.title)) {
          problems.push(`"title" must match ${String(expected.title)}, received ${show(title)}`);
        }
        if (expected.field !== undefined && !pointsAtField(at(body, 'errors'), expected.field)) {
          problems.push(`"errors" must point at field "${expected.field}"`);
        }
      }
      return result(
        response,
        problems.length === 0,
        'to be RFC 9457 problem details',
        problems.map((problem) => `  ${problem}`),
      );
    },

    async toNotExposeFields(response: APIResponse, names: readonly string[]) {
      const body = await jsonBody(response);
      if (!body) return cannotCheck(response, 'Cannot look for fields: the body is not JSON.');
      const found = findFields(body.value, new Set(names.map((name) => name.toLowerCase())));
      return result(
        response,
        found.length === 0,
        `to not expose ${names.join(', ')}`,
        found.map((pointer) => `  found ${pointer}`),
      );
    },

    async toBePaginated(response: APIResponse, { items, size, total }: PageExpectation) {
      const body = (await jsonBody(response))?.value;
      const problems: string[] = [];
      const page = at(body, items);
      if (!Array.isArray(page)) {
        problems.push(`${items ? `"${items}"` : 'the body'} must be an array`);
      } else {
        if (page.length > size) problems.push(`page has ${page.length} items, limit is ${size}`);
        const count = total === undefined ? page.length : at(body, total);
        if (!Number.isInteger(count) || (count as number) < page.length) {
          problems.push(`"${total}" must be a whole number of at least ${page.length}`);
        }
      }
      return result(
        response,
        problems.length === 0,
        `to be a page of at most ${size} items`,
        problems.map((problem) => `  ${problem}`),
      );
    },

    toBeSortedBy(received: unknown, path: string, direction: 'asc' | 'desc' = 'asc') {
      if (!Array.isArray(received)) throw new Error('toBeSortedBy needs an array');
      const values = received.map((item) => at(item, path));
      const invalid = values.findIndex((value) => !['number', 'string'].includes(typeof value));
      if (invalid !== -1) {
        throw new Error(`Cannot compare item ${invalid}: "${path}" is ${show(values[invalid])}`);
      }
      const wrong = (values as string[]).findIndex((value, index, all) => {
        const previous = all[index - 1];
        if (previous === undefined) return false;
        return direction === 'asc' ? previous > value : previous < value;
      });
      const pass = wrong === -1;
      return {
        pass,
        message: () =>
          `Expected array ${pass ? 'not ' : ''}to be sorted by "${path}" (${direction})` +
          (pass
            ? ''
            : `\nItem ${wrong} is out of order: ${show(values[wrong - 1])} then ${show(values[wrong])}`),
      };
    },

    toBeIsoDateTime(received: unknown) {
      const parts = typeof received === 'string' ? ISO_DATE_TIME.exec(received) : null;
      const [year, month, day] = (parts ?? []).slice(1, 4).map(Number);
      const date = new Date(Date.UTC(year ?? NaN, (month ?? NaN) - 1, day));
      // An impossible date such as 30 February rolls over into the next month.
      const pass = parts !== null && date.getUTCMonth() + 1 === month && date.getUTCDate() === day;
      return {
        pass,
        message: () =>
          `Expected ${show(received)} ${pass ? 'not ' : ''}to be an ISO 8601 / RFC 3339 date-time`,
      };
    },
  };
}

/** STRICT_SCHEMA=1 also reports properties the contract does not declare. */
export const expect = baseExpect.extend(
  createMatchers(new SchemaRegistry(undefined, process.env['STRICT_SCHEMA'] === '1')),
);
