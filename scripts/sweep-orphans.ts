import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { request } from '@playwright/test';
import type { BaseBuilder, Listing } from '@builders/BaseBuilder';
import { loadDotEnv, loadEnvironment } from '@config/env';
import { BaseResource } from '@core/BaseResource';
import { ConfigError } from '@core/errors';
import { ExchangeRecorder } from '@core/exchange';
import { createSession } from '@fixtures/session';
import { findRunId, runContext } from '@utils/run';
import { runScript } from './lib/run';
import { Workspace } from './lib/workspace';

const USAGE =
  'Usage: npx tsx scripts/sweep-orphans.ts --api <name> [--resource <name>] ' +
  '[--older-than-hours 2] [--delete]';

/**
 * Finds records left behind by old runs, recognised by the run ID in their data. Only lists them
 * unless --delete is given.
 */
await runScript(async () => {
  const { values } = parseArgs({
    options: {
      api: { type: 'string' },
      resource: { type: 'string' },
      'older-than-hours': { type: 'string', default: '2' },
      delete: { type: 'boolean', default: false },
      root: { type: 'string', default: path.join(import.meta.dirname, '..') },
    },
  });
  const { api, resource: only } = values;
  const hours = Number(values['older-than-hours']);
  if (!api || !/^\d+(\.\d+)?$/.test(values['older-than-hours'])) throw new ConfigError(USAGE);

  const workspace = new Workspace(path.resolve(values.root));
  loadDotEnv(workspace.path('.env'));
  const env = loadEnvironment(undefined, workspace.path('config/environments'));
  if (!env.capabilities.allowDestructive) {
    throw new ConfigError(`ENV "${env.name}" does not allow deleting data`);
  }
  const definition = await workspace.loadDefinition(api);
  if (!definition) throw new ConfigError(`API "${api}" has not been imported`);
  if (only && !definition.collections[only]) throw new ConfigError(`Unknown resource "${only}"`);

  const client = createSession(env, () => request.newContext()).client(definition, {
    recorder: new ExchangeRecorder(),
    correlationId: `${runContext().runId}-sweep`,
    readonlyTest: false,
  });
  const cutoff = Date.now() - hours * 3_600_000;
  let failures = 0;
  try {
    for (const [resource, collection] of Object.entries(definition.collections)) {
      if (only && resource !== only) continue;
      const actions = Object.entries(collection.endpoints);
      const list = actions.find(([, endpoint]) => endpoint.action === 'list')?.[0];
      const builder = await loadBuilder(api, resource);
      const listings = builder?.listings.length
        ? builder.listings
        : list
          ? [{ endpoint: list }]
          : [];
      const canRemove = actions.some(([, endpoint]) => endpoint.action === 'remove');
      if (!builder || listings.length === 0 || !canRemove) {
        workspace.log(`${resource}: skipped, needs a builder, a listing and a "remove" action`);
        continue;
      }

      const records = new BaseResource(client, collection);
      const orphans = new Map<string | number, string>();
      for (const listing of listings) {
        for (const record of await read(records, listing)) {
          const run = findRunId(JSON.stringify(record));
          const id = (record as Record<string, unknown> | null)?.[builder.idField];
          if (!run || run.startedAt.getTime() > cutoff) continue;
          if (typeof id === 'string' || typeof id === 'number') orphans.set(id, run.runId);
        }
      }
      workspace.log(`${resource}: ${orphans.size} leftover(s) older than ${hours} h`);
      for (const [id, runId] of orphans) {
        if (!values.delete) {
          workspace.log(`  would delete ${id} (created by ${runId})`);
          continue;
        }
        const response = await records.remove(id);
        const done = response.ok() || response.status() === 404;
        if (!done) failures += 1;
        workspace.log(`  ${done ? 'deleted' : `FAILED (${response.status()})`} ${id}`);
      }
    }
  } finally {
    await client.dispose();
  }
  if (!values.delete) workspace.log('Nothing was deleted. Add --delete to do so.');
  if (failures > 0) throw new ConfigError(`${failures} record(s) could not be deleted`);

  async function loadBuilder(
    apiName: string,
    resource: string,
  ): Promise<BaseBuilder<object> | undefined> {
    const file = workspace.path('src/builders', apiName, `${resource}.builder.ts`);
    if (!existsSync(file)) return undefined;
    const module = (await import(pathToFileURL(file).href)) as {
      default: new () => BaseBuilder<object>;
    };
    return new module.default();
  }
});

/** Reads the first page only. Run the sweeper again if an API returns its records in pages. */
async function read(records: BaseResource, listing: Listing): Promise<unknown[]> {
  const response = await records.call(listing.endpoint, listing.options);
  if (!response.ok()) {
    throw new ConfigError(`${listing.endpoint} returned status ${response.status()}`);
  }
  const body: unknown = await response.json();
  const items = (listing.items?.split('.') ?? []).reduce<unknown>(
    (node, key) => (node as Record<string, unknown> | undefined)?.[key],
    body,
  );
  if (!Array.isArray(items)) {
    throw new ConfigError(`${listing.endpoint}: set "items" in the builder's listings`);
  }
  return items as unknown[];
}
