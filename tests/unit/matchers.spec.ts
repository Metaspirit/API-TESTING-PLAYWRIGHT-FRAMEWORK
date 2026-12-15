import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { APIResponse } from '@playwright/test';
import { createMatchers, expect as apiExpect } from '@assertions/matchers';
import { SchemaRegistry, type JsonSchema } from '@schemas/registry';
import { environment, expect, SECRETS, test as base, widgets } from './support/harness';

interface Reply {
  readonly status?: number;
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
  readonly endpoint?: keyof typeof widgets.endpoints;
}

const test = base.extend<{ reply: (options?: Reply) => Promise<APIResponse> }>({
  reply: async ({ harness, server }, use) => {
    await use(({ status = 200, body, headers, endpoint = 'listWidgets' } = {}) => {
      server.handler = (_, response) => {
        response.writeHead(status, { 'content-type': 'application/json', ...headers });
        response.end(typeof body === 'string' ? body : JSON.stringify(body));
      };
      const env = { ...environment(server.url), slaMs: { 'sample-api.widgets.read': 1500 } };
      const params = endpoint === 'getWidget' ? { params: { widgetId: 1 } } : {};
      return harness({ env }).client.call(widgets, endpoint, { ...params, retry: false });
    });
  },
});

const COMPONENTS = {
  'sample-api.components': {
    components: {
      schemas: {
        Base: { type: 'object', required: ['id'], properties: { id: { type: 'integer' } } },
        Widget: {
          allOf: [
            { $ref: 'sample-api.components#/components/schemas/Base' },
            {
              type: 'object',
              properties: {
                email: { type: 'string', format: 'email' },
                status: { type: 'string', enum: ['on', 'off'] },
                child: { $ref: 'sample-api.components#/components/schemas/Widget' },
                free: { type: 'object' },
              },
            },
          ],
        },
      },
    },
  },
};
const WIDGET = { $ref: 'sample-api.components#/components/schemas/Widget' };

function registry(schemas: JsonSchema, strict = false): SchemaRegistry {
  const directory = test.info().outputPath('schemas');
  mkdirSync(path.join(directory, 'sample-api'), { recursive: true });
  const write = (name: string, content: JsonSchema) =>
    writeFileSync(path.join(directory, 'sample-api', name), JSON.stringify(content));
  write('widgets.generated.json', schemas);
  write('components.generated.json', COMPONENTS);
  return new SchemaRegistry(directory, strict);
}

/** The failure message of an assertion that is expected to fail. */
async function failure(assertion: () => unknown): Promise<string> {
  try {
    await assertion();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('The assertion passed but should have failed');
}

test.describe('toHaveStatus', () => {
  test('accepts one status or several', async ({ reply }) => {
    const response = await reply({ status: 422, body: {} });
    await apiExpect(response).toHaveStatus(422);
    await apiExpect(response).toHaveStatus([400, 422]);
    await apiExpect(response).not.toHaveStatus(200);
  });

  test('failure shows method, URL, status, correlation id and redacted, short body', async ({
    reply,
    server,
  }) => {
    const response = await reply({
      status: 500,
      body: {
        password: 'pw-leak',
        echo: SECRETS.SAMPLE_API_STANDARD_TOKEN,
        text: 'x'.repeat(5000),
      },
    });
    const message = await failure(() => apiExpect(response).toHaveStatus([200, 201]));

    for (const text of [
      'to have status 200 or 201',
      `GET ${server.url}/widgets`,
      '500 Internal Server Error',
      'run1-test1',
      '"password":"[REDACTED]"',
    ]) {
      expect(message).toContain(text);
    }
    expect(message).not.toContain('pw-leak');
    expect(message).not.toContain(SECRETS.SAMPLE_API_STANDARD_TOKEN);
    expect(message.length).toBeLessThan(2000);
  });
});

test.describe('toMatchSchema', () => {
  const schemas = { 'sample-api.widgets.listWidgets.200': { type: 'array', items: WIDGET } };

  test('accepts a valid, recursive body and finds the schema itself', async ({ reply }) => {
    const matchers = apiExpect.extend(createMatchers(registry(schemas)));
    const response = await reply({ body: [{ id: 1, child: { id: 2, child: { id: 3 } } }] });
    await expect(matchers(response).toMatchSchema()).resolves.toBeUndefined();
    await matchers(response).toMatchSchema('sample-api.widgets.listWidgets.200');
  });

  test('reports every error with its pointer, and redacts personal values', async ({ reply }) => {
    const matchers = apiExpect.extend(createMatchers(registry(schemas)));
    const response = await reply({
      body: [{ id: 1.5 }, { status: 'broken' }, { id: 1, child: { id: 2, email: 'not-mail' } }],
    });
    const message = await failure(() => matchers(response).toMatchSchema());

    expect(message).toContain('/0/id must be integer, received 1.5');
    expect(message).toContain("/1 must have required property 'id'");
    expect(message).toContain('/1/status must be one of ["on","off"], received "broken"');
    expect(message).toContain('/2/child/email must match format "email", received [REDACTED]');
    expect(message).not.toContain('not-mail');
  });

  for (const { name, options, expected } of [
    { name: 'undocumented status', options: { status: 418, body: {} }, expected: /not documented/ },
    {
      name: 'documented status without a schema',
      options: { status: 404, body: {}, endpoint: 'getWidget' as const },
      expected: /defines no body schema/,
    },
    { name: 'body that is not JSON', options: { body: '<html>' }, expected: /is not JSON/ },
  ]) {
    test(`fails for an ${name}, even when negated`, async ({ reply }) => {
      const matchers = apiExpect.extend(createMatchers(registry(schemas)));
      const response = await reply(options);
      expect(await failure(() => matchers(response).toMatchSchema())).toMatch(expected);
      expect(await failure(() => matchers(response).not.toMatchSchema())).toMatch(expected);
    });
  }

  test('strict mode reports undeclared properties but allows free-form objects', () => {
    const id = 'sample-api.widgets.listWidgets.200';
    const valid = [{ id: 1, status: 'on', free: { any: 1 }, child: { id: 2 } }];
    const extra = [{ id: 1, leak: 1, child: { id: 2, hidden: 1 } }];

    expect(registry(schemas).validate(id, extra)).toEqual([]);
    expect(registry(schemas, true).validate(id, valid)).toEqual([]);
    expect(
      registry(schemas, true)
        .validate(id, extra)
        .map((error) => error.pointer),
    ).toEqual(expect.arrayContaining(['/0/leak', '/0/child/hidden']));
  });

  test('an ID defined in two files is rejected', () => {
    const duplicate = registry({ 'sample-api.components': {} });
    expect(() => duplicate.has('sample-api.x')).toThrow('defined twice');
  });
});

test('toBeDocumented', async ({ reply }) => {
  await apiExpect(await reply({ body: [] })).toBeDocumented();
  const undocumented = await reply({ status: 418 });
  expect(await failure(() => apiExpect(undocumented).toBeDocumented())).toContain(
    'to have a documented status (200)',
  );
});

test('toRespondWithin takes milliseconds or an SLA group', async ({ reply }) => {
  const response = await reply({ body: [] });
  await apiExpect(response).toRespondWithin(1500);
  await apiExpect(response).toRespondWithin('sample-api.widgets.read');
  expect(await failure(() => apiExpect(response).toRespondWithin(-1))).toContain('within -1 ms');
  expect(await failure(() => apiExpect(response).not.toRespondWithin('unknown'))).toContain(
    'No slaMs limit "unknown"',
  );
});

test('toHaveHeader', async ({ reply }) => {
  const response = await reply({ body: [], headers: { 'X-Page': '2', 'x-api-key': 'key-leak' } });
  await apiExpect(response).toHaveHeader('x-page');
  await apiExpect(response).toHaveHeader('X-PAGE', '2');
  await apiExpect(response).toHaveHeader('content-type', /json/);
  await apiExpect(response).not.toHaveHeader('location');
  expect(await failure(() => apiExpect(response).toHaveHeader('x-page', '22'))).toContain(
    'Received:       2',
  );
  expect(await failure(() => apiExpect(response).toHaveHeader('x-api-key', 'a'))).not.toContain(
    'key-leak',
  );
});

test.describe('toMatchProblemDetails', () => {
  const headers = { 'content-type': 'application/problem+json' };
  const body = { type: 'about:blank', title: 'Invalid', status: 422 };

  for (const errors of [[{ pointer: '#/size' }], [{ field: 'size' }], { size: ['too big'] }]) {
    test(`accepts a problem naming the field as ${JSON.stringify(errors)}`, async ({ reply }) => {
      const response = await reply({ status: 422, headers, body: { ...body, errors } });
      await apiExpect(response).toMatchProblemDetails({
        status: 422,
        title: /inv/i,
        field: 'size',
      });
    });
  }

  for (const { name, options, expected, message } of [
    { name: 'the content type', options: { headers: {} }, expected: {}, message: 'content-type' },
    {
      name: 'a status that differs',
      options: { body: { ...body, status: 400 } },
      expected: {},
      message: '"status" must equal',
    },
    { name: 'an empty problem', options: { body: {} }, expected: {}, message: 'must be present' },
    { name: 'a non-object', options: { body: '"x"' }, expected: {}, message: 'a JSON object' },
    {
      name: 'a missing field',
      options: { body: { ...body, errors: [{ field: 'oversize' }] } },
      expected: { field: 'size' },
      message: 'must point at field "size"',
    },
  ]) {
    test(`rejects ${name}`, async ({ reply }) => {
      const response = await reply(Object.assign({ status: 422, headers, body }, options));
      expect(await failure(() => apiExpect(response).toMatchProblemDetails(expected))).toContain(
        message,
      );
    });
  }
});

test('toNotExposeFields looks at every depth', async ({ reply }) => {
  const response = await reply({ body: [{ a: { PassWord: null } }] });
  await apiExpect(response).toNotExposeFields(['secret', 'pass']);
  expect(await failure(() => apiExpect(response).toNotExposeFields(['password']))).toContain(
    'found /0/a/PassWord',
  );
});

test('toBePaginated', async ({ reply }) => {
  const response = await reply({ body: { data: { rows: [1, 2] }, total: 1 } });
  await apiExpect(response).toBePaginated({ items: 'data.rows', size: 2 });
  for (const [options, message] of [
    [{ items: 'data.rows', size: 1 }, 'page has 2 items'],
    [{ items: 'data.rows', size: 2, total: 'total' }, '"total" must be a whole number'],
    [{ items: 'nothing.here', size: 2 }, '"nothing.here" must be an array'],
  ] as const) {
    expect(await failure(() => apiExpect(response).toBePaginated(options))).toContain(message);
  }
});

test('toBeSortedBy', async () => {
  apiExpect([{ a: { n: 1 } }, { a: { n: 1 } }, { a: { n: 10 } }]).toBeSortedBy('a.n');
  apiExpect([{ n: 'b' }, { n: 'a' }]).toBeSortedBy('n', 'desc');
  apiExpect([]).toBeSortedBy('n');
  expect(await failure(() => apiExpect([{ n: 2 }, { n: 1 }]).toBeSortedBy('n'))).toContain(
    'Item 1 is out of order: 2 then 1',
  );
  expect(await failure(() => apiExpect([{ n: 1 }, {}]).not.toBeSortedBy('n'))).toContain(
    'Cannot compare item 1',
  );
});

for (const { value, valid } of [
  { value: '2026-12-15T10:20:30Z', valid: true },
  { value: '2024-02-29T10:20:30.123+05:30', valid: true },
  { value: '2026-02-29T10:20:30Z', valid: false },
  { value: '2026-12-15T10:20:30', valid: false },
  { value: '2026-12-15', valid: false },
  { value: '2026-13-01T00:00:00Z', valid: false },
  { value: 1765794030, valid: false },
]) {
  test(`toBeIsoDateTime: ${value} is ${valid ? 'valid' : 'invalid'}`, async () => {
    const passed = await failure(() => apiExpect(value).toBeIsoDateTime()).then(
      () => false,
      () => true,
    );
    expect(passed).toBe(valid);
  });
}
