import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { BaseBuilder } from '@builders/BaseBuilder';
import { createApiTest } from '@fixtures/createApiTest';
import { definition, environment, SECRETS, type ReceivedRequest } from './harness';

Object.assign(process.env, SECRETS);

class WidgetBuilder extends BaseBuilder<{ name: string; size?: number }> {
  protected readonly rules = { name: { type: 'string', required: true } } as const;

  valid(): this {
    return this.set({ name: this.unique() });
  }
}

interface Store {
  readonly url: string;
  readonly records: Map<string, unknown>;
  readonly requests: ReceivedRequest[];
  deleteStatus: number;
  /** How creates behave: stored, stored but never answered, or refused. */
  createMode: 'normal' | 'lost-response' | 'ignored-id-lost-response' | 'conflict';
}

const apiTest = createApiTest({ 'sample-api': definition } as const, () =>
  Promise.resolve(WidgetBuilder),
);

/** The real fixtures against an API that stores what it is sent. */
export const test = apiTest.extend<object, { store: Store; allowDestructive: boolean }>({
  allowDestructive: [true, { scope: 'worker', option: true }],
  store: [
    async ({}, use) => {
      const store: Store = {
        url: '',
        records: new Map(),
        requests: [],
        deleteStatus: 204,
        createMode: 'normal',
      };
      const server = createServer((request, response) => {
        let body = '';
        request.on('data', (chunk: Buffer) => (body += chunk.toString()));
        request.on('end', () => {
          const { method = '', url = '', headers } = request;
          store.requests.push({ method, url, headers, body });
          const id = url.split('/').at(-1) ?? '';
          if (method === 'POST' && store.createMode === 'conflict') {
            response.writeHead(409).end();
          } else if (method === 'POST' && store.createMode.endsWith('lost-response')) {
            const record = JSON.parse(body) as { id: string };
            if (store.createMode === 'lost-response') store.records.set(record.id, record);
            response.destroy();
          } else if (method === 'POST') {
            const created = String(store.records.size + 1);
            store.records.set(created, JSON.parse(body));
            response.writeHead(201, { 'content-type': 'application/json' });
            response.end(JSON.stringify({ id: created }));
          } else if (method === 'DELETE') {
            if (store.deleteStatus === 204) store.records.delete(id);
            response.writeHead(store.deleteStatus).end();
          } else {
            response
              .writeHead(store.records.has(id) ? 200 : 404)
              .end(JSON.stringify(store.records.get(id) ?? {}));
          }
        });
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      await use(Object.assign(store, { url: `http://127.0.0.1:${port}` }));
      server.closeAllConnections();
      server.close();
    },
    { scope: 'worker' },
  ],
  env: [
    async ({ store, allowDestructive }, use) => use(environment(store.url, allowDestructive)),
    { scope: 'worker' },
  ],
});

export { expect } from '@assertions/matchers';
