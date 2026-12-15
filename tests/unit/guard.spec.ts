import type { CallOptions } from '@core/ApiClient';
import { loadEnvironment } from '@config/env';
import { ProdGuardError } from '@core/errors';
import { environment, expect, test, widgets } from './support/harness';

const ID = { params: { widgetId: 1 } };

test.describe('guard where allowDestructive is false', () => {
  const blocked: { endpoint: string; options: CallOptions }[] = [
    { endpoint: 'addWidget', options: { body: {} } },
    { endpoint: 'replaceWidget', options: { ...ID, body: {} } },
    { endpoint: 'deleteWidget', options: ID },
    // A verb override must not turn a safe endpoint into a way around the guard.
    { endpoint: 'getWidget', options: { ...ID, method: 'DELETE' } },
    { endpoint: 'searchWidgets', options: { method: 'PUT' } },
    { endpoint: 'searchWidgets', options: { headers: { 'X-HTTP-Method-Override': 'DELETE' } } },
    { endpoint: 'searchWidgets', options: { query: { _method: 'DELETE' } } },
    { endpoint: 'searchWidgets', options: { form: { _method: 'DELETE' } } },
    { endpoint: 'searchWidgets', options: { body: { _method: 'DELETE' } } },
    { endpoint: 'searchWidgets', options: { multipart: { _method: 'DELETE' } } },
    { endpoint: 'searchWidgets', options: { rawBody: 'a=1&_method=DELETE' } },
  ];
  for (const { endpoint, options } of blocked) {
    test(`blocks ${endpoint}${endpoint === 'searchWidgets' || options.method ? ` with ${JSON.stringify(options)}` : ''} even in a @readonly test`, async ({
      harness,
      server,
    }) => {
      const { client } = harness({ env: environment(server.url, false), readonlyTest: true });

      const call = client.call(widgets, endpoint, options);

      await expect(call).rejects.toThrow(ProdGuardError);
      await expect(call).rejects.toThrow(/destructive requests are not allowed in ENV "sample"/);
      expect(server.requests).toHaveLength(0);
    });
  }

  test('blocks safe calls from tests without the @readonly tag', async ({ harness, server }) => {
    const { client } = harness({ env: environment(server.url, false) });

    await expect(client.call(widgets, 'listWidgets')).rejects.toThrow(
      /only tests tagged @readonly may run/,
    );
    expect(server.requests).toHaveLength(0);
  });

  test('blocks before looking up credentials', async ({ harness, server }) => {
    const { client } = harness({ env: environment(server.url, false), secrets: {} });

    await expect(client.call(widgets, 'addWidget', { body: {} })).rejects.toThrow(ProdGuardError);
  });

  for (const endpoint of ['listWidgets', 'searchWidgets']) {
    test(`allows ${endpoint}, flagged non-destructive, in a @readonly test`, async ({
      harness,
      server,
    }) => {
      const { client } = harness({ env: environment(server.url, false), readonlyTest: true });

      expect((await client.call(widgets, endpoint)).status()).toBe(200);
      expect(server.requests).toHaveLength(1);
    });
  }
});

for (const name of ['prod', 'preprod']) {
  test(`the real ${name}.json blocks destructive calls`, async ({ harness, server }) => {
    const env = { ...loadEnvironment(name), apis: environment(server.url).apis };
    const { client } = harness({ env, readonlyTest: true });

    await expect(client.call(widgets, 'deleteWidget', ID)).rejects.toThrow(
      `Blocked DELETE sample-api.widgets.deleteWidget: destructive requests are not allowed in ENV "${name}"`,
    );
    expect(server.requests).toHaveLength(0);
  });
}

test('destructive calls are sent where the environment allows them', async ({
  harness,
  server,
}) => {
  await harness().client.call(widgets, 'deleteWidget', ID);

  expect(server.requests).toMatchObject([{ method: 'DELETE', url: '/v1/widgets/1' }]);
});
