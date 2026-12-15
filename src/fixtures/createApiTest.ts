import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { request as apiRequest, test as base } from '@playwright/test';
import { faker, type BaseBuilder } from '@builders/BaseBuilder';
import { loadEnvironment, type Environment } from '@config/env';
import type { ApiClient } from '@core/ApiClient';
import { BaseResource } from '@core/BaseResource';
import type { ApiDefinition } from '@core/collection';
import { ConfigError, ProdGuardError } from '@core/errors';
import { ExchangeRecorder } from '@core/exchange';
import { runContext, seedForTest } from '@utils/run';
import { Cleanup } from './Cleanup';
import { createSession, type Session } from './session';

const ROOT = path.join(import.meta.dirname, '../..');
const CLEANUP_TIMEOUT_MS = 30_000;

type Apis = Readonly<Record<string, ApiDefinition>>;
type Name<T> = Extract<keyof T, string>;
type Id = string | number;
const isId = (value: unknown): value is Id =>
  typeof value === 'string' || typeof value === 'number';
export type BuilderClass = new () => BaseBuilder<object>;

export interface SeedOptions {
  readonly role?: string;
  /** Fields to override in the created record. */
  readonly with?: Readonly<Record<string, unknown>>;
}

export interface ApiFixtures<A extends Apis> {
  /** A client for one API. Prefer `resource`; use this for custom resource classes. */
  readonly api: (api: Name<A>, role?: string) => ApiClient;
  /** Calls the endpoints of one resource by key, or through the CRUD shortcuts. */
  readonly resource: <N extends Name<A>, R extends Name<A[N]['collections']>>(
    api: N,
    resource: R,
    role?: string,
  ) => BaseResource<A[N]['collections'][R]>;
  /**
   * Creates a record, registers its cleanup and returns its ID. Where the environment does not
   * allow that, returns the ID in test-data/<env>/<api>/<resource>.json instead.
   */
  readonly seed: <N extends Name<A>>(
    api: N,
    resource: Name<A[N]['collections']>,
    options?: SeedOptions,
  ) => Promise<Id>;
  readonly cleanup: Cleanup;
  readonly runId: string;
  /** Options for expect.poll and toPass, from the environment file. */
  readonly polling: { readonly timeout: number; readonly intervals: number[] };
  /** Skips the test where the environment does not have a capability. */
  readonly requireCapability: (name: keyof Environment['capabilities']) => void;
}

interface InternalFixtures {
  readonly recorder: ExchangeRecorder;
  readonly seededRandomness: void;
}

interface WorkerFixtures {
  readonly env: Environment;
  readonly session: Session;
}

const loadBuilderFile = async (api: string, resource: string): Promise<BuilderClass> => {
  const file = `src/builders/${api}/${resource}.builder.ts`;
  if (!existsSync(path.join(ROOT, file))) {
    throw new ConfigError(`seed() needs ${file}. Create it with scripts/scaffold-resource.ts`);
  }
  const module = (await import(`../builders/${api}/${resource}.builder.ts`)) as {
    default: BuilderClass;
  };
  return module.default;
};

/** Builds the `test` object for a set of APIs. */
export function createApiTest<const A extends Apis>(
  apis: A,
  loadBuilder: typeof loadBuilderFile = loadBuilderFile,
) {
  const find = (api: string): ApiDefinition => {
    const definition = apis[api];
    if (!definition) throw new ConfigError(`Unknown API "${api}". Run its import script first.`);
    return definition;
  };

  return base.extend<ApiFixtures<A> & InternalFixtures, WorkerFixtures>({
    env: [async ({}, use) => use(loadEnvironment()), { scope: 'worker' }],

    session: [
      async ({ env }, use) => use(createSession(env, () => apiRequest.newContext())),
      { scope: 'worker' },
    ],

    // Playwright's own ways to send requests would bypass the production guard and redaction.
    request: async ({}, use) => use(blocked('request')),
    page: async ({}, use) => use(blocked('page')),
    context: async ({}, use) => use(blocked('context')),

    runId: async ({}, use) => use(runContext().runId),

    seededRandomness: [
      async ({}, use, testInfo) => {
        faker.seed(seedForTest(runContext().seed, testInfo.testId));
        await use();
      },
      { auto: true },
    ],

    recorder: async ({}, use, testInfo) => {
      const recorder = new ExchangeRecorder();
      await use(recorder);
      await recorder.attachTo(testInfo, process.env['DEBUG_API'] === '1');
    },

    api: async ({ session, recorder, runId }, use, testInfo) => {
      const clients = new Map<string, ApiClient>();
      await use((name, role) => {
        const key = JSON.stringify([name, role]);
        let client = clients.get(key);
        if (!client) {
          client = session.client(find(name), {
            role,
            recorder,
            correlationId: `${runId}-${testInfo.testId}`,
            readonlyTest: testInfo.tags.includes('@readonly'),
          });
          clients.set(key, client);
        }
        return client;
      });
      for (const client of clients.values()) await client.dispose();
    },

    resource: async ({ api }, use) => {
      await use((name, resource, role) => {
        const collection = find(name).collections[resource];
        if (!collection) throw new ConfigError(`Unknown resource "${resource}" of API "${name}"`);
        return new BaseResource(api(name, role), collection) as never;
      });
    },

    // Depends on `api`, so that its clients are still open while cleaning up.
    cleanup: [
      async ({ api, session }, use, testInfo) => {
        void api;
        const cleanup = new Cleanup();
        await use(cleanup);
        for (const failure of await cleanup.run()) {
          const description = session.redactor.text(failure);
          testInfo.annotations.push({ type: 'cleanup-failed', description });
          session.logger.log('error', `Cleanup failed in "${testInfo.title}": ${description}`);
        }
      },
      { timeout: CLEANUP_TIMEOUT_MS },
    ],

    seed: async ({ api, cleanup, env, runId }, use) => {
      await use(async (name, resource, options = {}) => {
        if (!env.capabilities.allowDestructive) return readSeedId(env.name, name, resource);

        const collection = find(name).collections[resource];
        if (!collection) throw new ConfigError(`Unknown resource "${resource}" of API "${name}"`);
        const records = new BaseResource(api(name, options.role), collection);
        const builder = new (await loadBuilder(name, resource))().valid().with(options.with ?? {});
        const payload = builder.build() as Record<string, unknown>;

        // Registered before sending: a create can succeed even if its response never arrives.
        const sentId = payload[builder.idField];
        let outcome: 'unknown' | 'created' | 'not created' = 'unknown';
        if (isId(sentId)) {
          cleanup.register(async () => {
            if (outcome === 'not created') return undefined;
            // The API may ignore the ID it was sent, so it could be someone else's record.
            if (outcome === 'unknown') {
              const found = await records.get(sentId);
              if (!found.ok() || !(await found.text()).includes(runId)) return undefined;
            }
            return records.remove(sentId);
          });
        }
        const response = await records.create(payload);
        if (response.status() >= 400 && response.status() < 500) outcome = 'not created';
        if (!response.ok()) {
          throw new Error(`Could not seed ${name}/${resource}: status ${response.status()}`);
        }
        const body = (await response.json().catch(() => ({}))) as Record<string, unknown> | null;
        const returnedId = body?.[builder.idField];
        if (isId(returnedId)) {
          outcome = String(returnedId) === String(sentId) ? 'created' : 'not created';
          if (outcome === 'not created') cleanup.register(() => records.remove(returnedId));
        }
        const id = returnedId ?? sentId;
        if (!isId(id)) {
          throw new Error(`Seeded ${name}/${resource} has no "${builder.idField}"`);
        }
        return id;
      });
    },

    polling: async ({ env }, use) =>
      use({ timeout: env.timeoutMs.async, intervals: env.pollIntervalsMs }),

    requireCapability: async ({ env }, use, testInfo) =>
      use((name) =>
        testInfo.skip(!env.capabilities[name], `ENV "${env.name}" does not have ${name}`),
      ),
  });
}

/** Stands in for a fixture that must not be used, and says so on first use. */
const blocked = (name: string): never =>
  new Proxy(
    {},
    {
      get: (_, property) => {
        // Playwright itself looks for "then" and symbols when it passes the value on.
        if (typeof property === 'symbol' || property === 'then') return undefined;
        throw new ProdGuardError(
          `The "${name}" fixture is blocked in API tests. Use "resource" or "api", which enforce ` +
            'the production guard. No request was sent.',
        );
      },
    },
  ) as never;

function readSeedId(env: string, api: string, resource: string): Id {
  const file = `test-data/${env}/${api}/${resource}.json`;
  const target = path.join(ROOT, file);
  const content = existsSync(target)
    ? (JSON.parse(readFileSync(target, 'utf8')) as { seedId?: Id })
    : {};
  if (content.seedId === undefined) {
    throw new ConfigError(
      `ENV "${env}" does not allow creating data, so ${file} must contain {"seedId": …} ` +
        'with the ID of an existing record',
    );
  }
  return content.seedId;
}
