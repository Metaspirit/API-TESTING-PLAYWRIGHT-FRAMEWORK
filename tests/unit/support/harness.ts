import { createServer, type IncomingHttpHeaders, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test as base } from '@playwright/test';
import { AuthManager } from '@auth/AuthManager';
import { Secrets } from '@auth/secrets';
import type { Environment } from '@config/env';
import { ApiClient, type ApiClientOptions } from '@core/ApiClient';
import { defineCollection, type ApiDefinition } from '@core/collection';
import { ExchangeRecorder } from '@core/exchange';
import { createLogger } from '@utils/logger';
import { Redactor } from '@utils/redact';

export interface ReceivedRequest {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

type Handler = (request: ReceivedRequest, response: ServerResponse, count: number) => void;

/** A local stand-in for an API, recording everything that reaches it. */
export interface StubServer {
  readonly url: string;
  readonly requests: ReceivedRequest[];
  handler: Handler;
}

export const widgets = defineCollection({
  api: 'sample-api',
  resource: 'widgets',
  basePath: '/widgets',
  endpoints: {
    listWidgets: {
      method: 'GET',
      path: '',
      role: 'standard',
      idempotent: true,
      destructive: false,
      responses: [200],
      security: [['token']],
      action: 'list',
    },
    getWidget: {
      method: 'GET',
      path: '/:widgetId',
      role: 'standard',
      idempotent: true,
      destructive: false,
      responses: [200, 404],
      security: [['token']],
      action: 'get',
    },
    addWidget: {
      method: 'POST',
      path: '',
      role: 'standard',
      idempotent: false,
      destructive: true,
      responses: [201],
      security: [['token']],
      action: 'create',
    },
    replaceWidget: {
      method: 'PUT',
      path: '/:widgetId',
      role: 'standard',
      idempotent: true,
      destructive: true,
      responses: [200],
      security: [['token']],
      action: 'update',
    },
    deleteWidget: {
      method: 'DELETE',
      path: '/:widgetId',
      role: 'standard',
      idempotent: true,
      destructive: true,
      responses: [204],
      security: [['token']],
      action: 'remove',
    },
    searchWidgets: {
      method: 'POST',
      path: '/search',
      role: 'standard',
      idempotent: true,
      destructive: false,
      responses: [200],
      security: [['token']],
    },
    getPart: {
      method: 'GET',
      path: '/:widgetId/parts/:partId',
      role: 'standard',
      idempotent: true,
      destructive: false,
      responses: [200],
      security: [['queryKey'], ['login']],
    },
    getStatus: {
      method: 'GET',
      path: '/status',
      role: null,
      idempotent: true,
      destructive: false,
      responses: [200],
      security: [],
    },
  },
});

export const definition: ApiDefinition = {
  api: 'sample-api',
  collections: { widgets },
  securitySchemes: {
    token: { type: 'http', scheme: 'bearer' },
    queryKey: { type: 'apiKey', in: 'query', name: 'key_id' },
    login: { type: 'http', scheme: 'basic' },
  },
};

export const SECRETS = {
  SAMPLE_API_STANDARD_TOKEN: 'standard-token-value',
  SAMPLE_API_ADMIN_TOKEN: 'admin-token-value',
  SAMPLE_API_STANDARD_API_KEY: 'query-key-value',
};

export function environment(baseUrl: string, allowDestructive = true): Environment {
  return {
    name: 'sample',
    apis: { 'sample-api': { baseUrl } },
    timeoutMs: { request: 2000, test: 10_000, async: 2000 },
    pollIntervalsMs: [50],
    slaMs: {},
    capabilities: { allowDestructive, allowSecurityProbes: true, allowRateLimitTests: true },
    redactFields: ['email'],
    defaultHeaders: {},
  };
}

export interface Harness {
  readonly client: ApiClient;
  readonly recorder: ExchangeRecorder;
  readonly redactor: Redactor;
  readonly auth: AuthManager;
  readonly logs: string[];
}

interface HarnessOptions extends Partial<ApiClientOptions> {
  readonly secrets?: Readonly<Record<string, string>>;
}

export const test = base.extend<{
  server: StubServer;
  harness: (options?: HarnessOptions) => Harness;
}>({
  server: async ({}, use) => {
    const requests: ReceivedRequest[] = [];
    const stub: StubServer = {
      url: '',
      requests,
      handler: (_, response) => {
        response.setHeader('content-type', 'application/json');
        response.end('{"ok":true}');
      },
    };
    const server = createServer((incoming, response) => {
      const chunks: Buffer[] = [];
      incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
      incoming.on('end', () => {
        const received = {
          method: incoming.method ?? '',
          url: incoming.url ?? '',
          headers: incoming.headers,
          body: Buffer.concat(chunks).toString(),
        };
        requests.push(received);
        stub.handler(received, response, requests.length);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    await use(Object.assign(stub, { url: `http://127.0.0.1:${port}/v1` }));
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  },

  harness: async ({ playwright, server }, use) => {
    const clients: ApiClient[] = [];
    await use(({ secrets = SECRETS, ...overrides } = {}) => {
      const redactor = new Redactor(['email']);
      const logs: string[] = [];
      const recorder = new ExchangeRecorder();
      const newContext = () => playwright.request.newContext();
      const auth = new AuthManager(new Secrets(redactor, secrets), redactor, newContext);
      const client = new ApiClient({
        env: environment(server.url),
        definition,
        auth,
        redactor,
        recorder,
        logger: createLogger(redactor, 'debug', (line) => logs.push(line)),
        newContext,
        correlationId: 'run1-test1',
        readonlyTest: false,
        retryPolicy: { maxRetries: 2, baseDelayMs: 5, maxDelayMs: 50 },
        ...overrides,
      });
      clients.push(client);
      return { client, recorder, redactor, auth, logs };
    });
    for (const client of clients) await client.dispose();
  },
});

export { expect } from '@playwright/test';
