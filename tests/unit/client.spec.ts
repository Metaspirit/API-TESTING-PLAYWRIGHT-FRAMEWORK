import { inspect } from 'node:util';
import { BaseResource } from '@core/BaseResource';
import { buildPath, defineCollection, schemaId } from '@core/collection';
import { RequestError } from '@core/errors';
import { getMetadata } from '@core/exchange';
import { nextDelayMs, parseRetryAfter } from '@core/retry';
import { expect, SECRETS, test, widgets } from './support/harness';

const TOKEN = SECRETS.SAMPLE_API_STANDARD_TOKEN;

test.describe('collections', () => {
  test('buildPath encodes values so they cannot change the path', () => {
    expect(buildPath('/a/:id/b/:other', { id: 'x/../y?z#', other: 2 })).toBe(
      '/a/x%2F..%2Fy%3Fz%23/b/2',
    );
  });

  for (const params of [{}, { id: '' }, { id: '..' }, { id: '.' }, { id: 1, extra: 2 }]) {
    test(`buildPath rejects ${JSON.stringify(params)}`, () => {
      expect(() => buildPath('/a/:id', params)).toThrow(/path parameter/i);
    });
  }

  test('a colon inside a segment is not a parameter', () => {
    expect(buildPath('/a/:id:cancel', { id: 1 })).toBe('/a/1:cancel');
  });

  test('defineCollection rejects two endpoints with the same action', () => {
    const { listWidgets } = widgets.endpoints;
    expect(() =>
      defineCollection({ ...widgets, endpoints: { a: listWidgets, b: listWidgets } }),
    ).toThrow('more than one endpoint has action "list"');
  });

  test('schemaId follows <api>.<resource>.<endpointKey>.<status>', () => {
    expect(schemaId('sample-api', 'widgets', 'getWidget', 404)).toBe(
      'sample-api.widgets.getWidget.404',
    );
  });
});

test.describe('requests', () => {
  test('sends auth, JSON headers, correlation id and query', async ({ harness, server }) => {
    const response = await harness().client.call(widgets, 'addWidget', {
      body: { name: 'é' },
      query: { tag: ['a', 'b c'], page: 0, skip: undefined },
      headers: { Accept: 'text/plain' },
    });

    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]).toMatchObject({
      method: 'POST',
      url: '/v1/widgets?tag=a&tag=b+c&page=0',
      body: '{"name":"é"}',
      headers: {
        authorization: `Bearer ${TOKEN}`,
        'content-type': 'application/json',
        accept: 'text/plain',
        'x-correlation-id': 'run1-test1',
      },
    });
    expect(getMetadata(response)).toMatchObject({
      endpointKey: 'addWidget',
      record: { attempt: 1, correlationId: 'run1-test1', response: { status: 200 } },
    });
  });

  test('sends malformed JSON unchanged', async ({ harness, server }) => {
    await harness().client.call(widgets, 'addWidget', {
      rawBody: '{bad',
      headers: { 'content-type': 'application/json' },
    });

    expect(server.requests[0]?.body).toBe('{bad');
  });

  test('returns redirects instead of following them', async ({ harness, server }) => {
    server.handler = (_, response) => {
      response.writeHead(302, { location: '/elsewhere' }).end();
    };

    const response = await harness().client.call(widgets, 'listWidgets');

    expect(response.status()).toBe(302);
    expect(server.requests).toHaveLength(1);
  });

  test('rejects more than one kind of body', async ({ harness }) => {
    await expect(
      harness().client.call(widgets, 'addWidget', { body: {}, rawBody: 'x' }),
    ).rejects.toThrow('Use only one of');
  });
});

test.describe('cookies', () => {
  test('a session cookie never reaches another role or an unauthenticated call', async ({
    harness,
    server,
  }) => {
    server.handler = (_, response) => {
      response.writeHead(200, { 'set-cookie': 'sid=abc; Path=/' }).end();
    };
    const { client } = harness();

    await client.call(widgets, 'listWidgets');
    await client.call(widgets, 'listWidgets');
    await client.call(widgets, 'listWidgets', { role: 'admin' });
    await client.call(widgets, 'listWidgets', { auth: 'missing' });
    await client.call(widgets, 'listWidgets', { auth: 'missing' });
    await client.call(widgets, 'listWidgets', { auth: 'invalid' });

    expect(server.requests.map((request) => request.headers.cookie)).toEqual([
      undefined,
      'sid=abc',
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
});

test.describe('retries', () => {
  for (const status of [429, 502, 503, 504]) {
    test(`retries an idempotent request on ${status}`, async ({ harness, server }) => {
      server.handler = (_, response, count) => {
        response.writeHead(count < 3 ? status : 200).end();
      };
      const { client, recorder, logs } = harness();

      expect((await client.call(widgets, 'listWidgets')).status()).toBe(200);
      // Every attempt stays visible.
      expect(recorder.all.map((record) => record.response?.status)).toEqual([status, status, 200]);
      expect(logs).toHaveLength(2);
    });
  }

  test('returns the last response when retries run out', async ({ harness, server }) => {
    server.handler = (_, response) => void response.writeHead(503).end();

    expect((await harness().client.call(widgets, 'listWidgets')).status()).toBe(503);
    expect(server.requests).toHaveLength(3);
  });

  for (const { name, status, endpoint, options } of [
    { name: 'a non-idempotent POST', status: 503, endpoint: 'addWidget', options: { body: {} } },
    { name: 'a 500', status: 500, endpoint: 'listWidgets', options: {} },
    { name: 'when switched off', status: 429, endpoint: 'listWidgets', options: { retry: false } },
    {
      name: 'an overridden mutating verb',
      status: 503,
      endpoint: 'listWidgets',
      options: { method: 'PATCH' as const },
    },
  ]) {
    test(`does not retry ${name}`, async ({ harness, server }) => {
      server.handler = (_, response) => void response.writeHead(status).end();

      expect((await harness().client.call(widgets, endpoint, options)).status()).toBe(status);
      expect(server.requests).toHaveLength(1);
    });
  }

  test('retries dropped connections only for idempotent requests', async ({ harness, server }) => {
    server.handler = (_, response, count) => {
      if (count === 2) response.end('{}');
      else response.destroy();
    };
    const { client } = harness();

    expect((await client.call(widgets, 'listWidgets')).status()).toBe(200);
    await expect(client.call(widgets, 'addWidget', { body: {} })).rejects.toThrow(RequestError);
    expect(server.requests).toHaveLength(3);
  });

  test('does not retry timeouts', async ({ harness, server }) => {
    server.handler = () => {};

    await expect(harness().client.call(widgets, 'listWidgets', { timeoutMs: 100 })).rejects.toThrow(
      /failed after 1 attempt/,
    );
    expect(server.requests).toHaveLength(1);
  });

  test('backoff doubles, is capped and jittered, and honours Retry-After', () => {
    const policy = { maxRetries: 4, baseDelayMs: 100, maxDelayMs: 300 };
    const longest = () => 1;
    expect([1, 2, 3, 4, 5].map((n) => nextDelayMs(policy, n, undefined, longest))).toEqual([
      100,
      200,
      300,
      300,
      undefined,
    ]);
    expect(nextDelayMs(policy, 1, undefined, () => 0)).toBe(50);
    expect(nextDelayMs(policy, 1, 250)).toBe(250);
    expect(nextDelayMs(policy, 1, 301)).toBeUndefined();
  });

  test('parses Retry-After as seconds or a date', () => {
    const now = Date.parse('2026-01-01T00:00:00Z');
    expect(parseRetryAfter('2', now)).toBe(2000);
    expect(parseRetryAfter('Thu, 01 Jan 2026 00:00:03 GMT', now)).toBe(3000);
    expect(parseRetryAfter('soon', now)).toBeUndefined();
    expect(parseRetryAfter(undefined, now)).toBeUndefined();
  });
});

test.describe('nothing recorded or thrown contains a secret', () => {
  test('exchange records', async ({ harness, server }) => {
    server.handler = (request, response) => {
      response.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'sid=cookie1' });
      // Echo the credential under a name that is not sensitive.
      response.end(JSON.stringify({ echo: request.headers.authorization, seen: TOKEN }));
    };
    const { client, recorder } = harness();

    await client.call(widgets, 'addWidget', { body: { password: 'pw-123456', email: 'a@b.c' } });

    const recorded = JSON.stringify(recorder.all);
    for (const secret of [TOKEN, 'pw-123456', 'a@b.c', 'cookie1']) {
      expect(recorded).not.toContain(secret);
    }
  });

  test('connection errors', async ({ harness, server }) => {
    server.handler = (_, response) => void response.destroy();
    const { client, logs } = harness();

    const error = await client
      .call(widgets, 'getPart', { params: { widgetId: 1, partId: 2 } })
      .then(
        () => undefined,
        (reason: unknown) => reason as Error,
      );

    expect(error).toBeInstanceOf(RequestError);
    const visible = [error?.message, error?.stack, inspect(error?.cause), ...logs].join();
    expect(visible).toContain('correlation-id: run1-test1');
    expect(visible).not.toContain(SECRETS.SAMPLE_API_STANDARD_API_KEY);
  });
});

test('BaseResource maps CRUD actions to endpoints', async ({ harness, server }) => {
  const resource = new BaseResource(harness().client, widgets, 'admin');

  await resource.list();
  await resource.get(1);
  await resource.create({ a: 1 });
  await resource.update(2, { a: 2 });
  await resource.remove(3);
  await resource.call('getStatus');

  expect(server.requests.map(({ method, url }) => `${method} ${url}`)).toEqual([
    'GET /v1/widgets',
    'GET /v1/widgets/1',
    'POST /v1/widgets',
    'PUT /v1/widgets/2',
    'DELETE /v1/widgets/3',
    'GET /v1/widgets/status',
  ]);
  expect(server.requests[0]?.headers.authorization).toBe(
    `Bearer ${SECRETS.SAMPLE_API_ADMIN_TOKEN}`,
  );
  expect(server.requests[5]?.headers.authorization).toBeUndefined();
});
