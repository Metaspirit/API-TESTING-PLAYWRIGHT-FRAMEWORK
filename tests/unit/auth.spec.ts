import type { AuthMode } from '@auth/strategies';
import type { EndpointDefinition, SecurityScheme } from '@core/collection';
import { definition, environment, expect, test, widgets, type Harness } from './support/harness';

const CLIENT = {
  SAMPLE_API_STANDARD_CLIENT_ID: 'client-id',
  SAMPLE_API_STANDARD_CLIENT_SECRET: 'client/secret',
};

function authenticate(
  { auth }: Harness,
  baseUrl: string,
  schemes: Record<string, SecurityScheme>,
  {
    mode = 'valid',
    role = 'standard',
    security = [Object.keys(schemes)],
  }: { mode?: AuthMode; role?: string; security?: EndpointDefinition['security'] } = {},
) {
  return auth.authenticate({
    definition: { ...definition, securitySchemes: schemes },
    config: environment(baseUrl).apis['sample-api']!,
    endpoint: { ...widgets.endpoints.listWidgets, security },
    role,
    mode,
  });
}

const BEARER: SecurityScheme = { type: 'http', scheme: 'bearer' };
const OAUTH: SecurityScheme = { type: 'oauth2', flow: 'clientCredentials', tokenUrl: '/token' };

test.describe('credential placement', () => {
  const secrets = {
    SAMPLE_API_STANDARD_TOKEN: 'tok',
    SAMPLE_API_STANDARD_API_KEY: 'key',
    SAMPLE_API_STANDARD_USERNAME: 'user',
    SAMPLE_API_STANDARD_PASSWORD: 'pass',
  };
  const key = (place: 'header' | 'query' | 'cookie'): SecurityScheme => ({
    type: 'apiKey',
    in: place,
    name: 'X-Key',
  });
  for (const { name, scheme, expected } of [
    { name: 'bearer', scheme: BEARER, expected: { headers: { authorization: 'Bearer tok' } } },
    {
      name: 'implicit oauth2',
      scheme: { type: 'oauth2', flow: 'implicit' } as const,
      expected: { headers: { authorization: 'Bearer tok' } },
    },
    {
      name: 'basic',
      scheme: { type: 'http', scheme: 'basic' } as const,
      expected: { headers: { authorization: 'Basic dXNlcjpwYXNz' } },
    },
    { name: 'header key', scheme: key('header'), expected: { headers: { 'x-key': 'key' } } },
    { name: 'query key', scheme: key('query'), expected: { query: { 'X-Key': 'key' } } },
    { name: 'cookie key', scheme: key('cookie'), expected: { headers: { cookie: 'X-Key=key' } } },
  ]) {
    test(`${name}: valid and invalid use the same place`, async ({ harness, server }) => {
      const instance = harness({ secrets });

      const valid = await authenticate(instance, server.url, { scheme });
      const invalid = await authenticate(instance, server.url, { scheme }, { mode: 'invalid' });

      expect(valid).toEqual(Object.assign({ headers: {}, query: {} }, expected));
      expect(Object.keys(invalid.headers)).toEqual(Object.keys(valid.headers));
      expect(Object.keys(invalid.query)).toEqual(Object.keys(valid.query));
      expect(invalid).not.toEqual(valid);
    });
  }
});

test.describe('choosing credentials', () => {
  const schemes = { a: BEARER, b: { type: 'apiKey', in: 'header', name: 'x-b' } } as const;

  test('uses the first alternative whose secrets are all available', async ({
    harness,
    server,
  }) => {
    const instance = harness({ secrets: { SAMPLE_API_STANDARD_API_KEY: 'key' } });
    const applied = await authenticate(instance, server.url, schemes, { security: [['a'], ['b']] });
    expect(applied.headers).toEqual({ 'x-b': 'key' });
  });

  test('combines schemes that are required together', async ({ harness, server }) => {
    const secrets = { SAMPLE_API_STANDARD_TOKEN: 'tok', SAMPLE_API_STANDARD_API_KEY: 'key' };
    const applied = await authenticate(harness({ secrets }), server.url, schemes);
    expect(applied.headers).toEqual({ authorization: 'Bearer tok', 'x-b': 'key' });
  });

  test('a scheme-specific secret wins over the general one', async ({ harness, server }) => {
    const secrets = { SAMPLE_API_STANDARD_TOKEN: 'general', SAMPLE_API_STANDARD_A_TOKEN: 'own' };
    const applied = await authenticate(harness({ secrets }), server.url, { a: BEARER });
    expect(applied.headers).toEqual({ authorization: 'Bearer own' });
  });

  test('names every missing secret', async ({ harness, server }) => {
    await expect(
      authenticate(harness({ secrets: {} }), server.url, schemes, {
        security: [['a'], ['b']],
        role: 'read-only',
      }),
    ).rejects.toThrow(/set SAMPLE_API_READ_ONLY_TOKEN or SAMPLE_API_READ_ONLY_API_KEY in \.env/);
  });

  test('expired mode needs a real expired credential', async ({ harness, server }) => {
    const bearer = { a: BEARER };
    await expect(
      authenticate(harness({ secrets: {} }), server.url, bearer, { mode: 'expired' }),
    ).rejects.toThrow('SAMPLE_API_STANDARD_EXPIRED_TOKEN');

    const secrets = { SAMPLE_API_STANDARD_EXPIRED_TOKEN: 'old' };
    const applied = await authenticate(harness({ secrets }), server.url, bearer, {
      mode: 'expired',
    });
    expect(applied.headers).toEqual({ authorization: 'Bearer old' });
  });

  test('refuses an invalid-credential test on a public endpoint', async ({ harness, server }) => {
    await expect(
      authenticate(harness(), server.url, {}, { mode: 'invalid', security: [] }),
    ).rejects.toThrow('has no effect');
  });
});

test.describe('OAuth2 token requests', () => {
  const reply =
    (lifetime?: number) =>
    (...[, response, count]: Parameters<import('./support/harness').StubServer['handler']>) => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify({ access_token: `issued-${count}`, expires_in: lifetime }));
    };

  test('sends client credentials and shares one request between parallel calls', async ({
    harness,
    server,
  }) => {
    server.handler = reply(3600);
    const instance = harness({ secrets: CLIENT });

    const results = await Promise.all(
      [1, 2, 3].map(() => authenticate(instance, server.url, { oauth: OAUTH })),
    );

    expect(results.map((r) => r.headers['authorization'])).toEqual(
      Array(3).fill('Bearer issued-1'),
    );
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]).toMatchObject({
      method: 'POST',
      url: '/token',
      body: 'grant_type=client_credentials',
      headers: {
        authorization: `Basic ${Buffer.from('client-id:client%2Fsecret').toString('base64')}`,
      },
    });
    expect(instance.redactor.text('got issued-1')).toBe('got [REDACTED]');
  });

  test('keeps a separate token for each role', async ({ harness, server }) => {
    server.handler = reply(3600);
    const instance = harness({
      secrets: {
        ...CLIENT,
        SAMPLE_API_ADMIN_CLIENT_ID: 'admin-id',
        SAMPLE_API_ADMIN_CLIENT_SECRET: 'admin-secret',
      },
    });
    const standard = await authenticate(instance, server.url, { oauth: OAUTH });
    const admin = await authenticate(instance, server.url, { oauth: OAUTH }, { role: 'admin' });
    expect(standard).not.toEqual(admin);
  });

  test('refreshes a token that is about to expire, once', async ({ harness, server }) => {
    server.handler = (request, response, count) =>
      reply(count === 1 ? 10 : 3600)(request, response, count);
    const instance = harness({ secrets: CLIENT });

    await authenticate(instance, server.url, { oauth: OAUTH });
    const results = await Promise.all(
      [1, 2].map(() => authenticate(instance, server.url, { oauth: OAUTH })),
    );

    expect(results.map((r) => r.headers['authorization'])).toEqual(
      Array(2).fill('Bearer issued-2'),
    );
    expect(server.requests).toHaveLength(2);
  });

  test('reports a failure without secrets, and does not cache it', async ({ harness, server }) => {
    server.handler = (request, response, count) => {
      if (count > 1) return reply(3600)(request, response, count);
      response.writeHead(401).end(`bad secret client/secret ${request.headers.authorization}`);
    };
    const instance = harness({ secrets: CLIENT });

    const error = await authenticate(instance, server.url, { oauth: OAUTH }).catch(String);

    expect(error).toContain('role "standard": HTTP 401');
    expect(error).not.toContain('client/secret');
    expect(error).not.toContain(Buffer.from('client-id:client%2Fsecret').toString('base64'));
    await expect(authenticate(instance, server.url, { oauth: OAUTH })).resolves.toBeDefined();
  });
});
