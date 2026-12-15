import path from 'node:path';
import { parseArgs } from 'node:util';
import { ConfigError } from '@core/errors';
import { updateInventory } from './lib/inventory';
import { findSpec } from './lib/openapi';
import { isSecretVariable, readPostman, type PostmanImport } from './lib/postman';
import { runScript } from './lib/run';
import { Workspace } from './lib/workspace';

const USAGE = 'Usage: npx tsx scripts/import-postman.ts --api <name>';

await runScript(async () => {
  const { values } = parseArgs({
    options: {
      api: { type: 'string' },
      root: { type: 'string', default: path.join(import.meta.dirname, '..') },
    },
  });
  const { api } = values;
  if (!api) throw new ConfigError(USAGE);

  const workspace = new Workspace(path.resolve(values.root));
  const folder = workspace.testBasis(api);
  const postman = readPostman(folder);

  // Read first: writing the collections below may create a draft index.
  const existing = await workspace.loadDefinition(api);
  const securitySchemes = { ...postman.securitySchemes, ...existing?.securitySchemes };
  // Never authoritative: a Postman collection rarely covers the whole API.
  const collections = await workspace.writeCollections(api, postman.endpoints, {
    authoritative: false,
  });
  await workspace.writeRegistry(api, securitySchemes);
  workspace.addSecretNames(api, securitySchemes, collections);

  const unmapped = await mapEnvironments(workspace, api, postman);
  await workspace.write(`docs/postman-migration-${api}.md`, report(api, postman, unmapped));
  if (findSpec(folder)) {
    workspace.log('An OpenAPI spec exists too. Run import-openapi last, to refresh the inventory.');
  } else {
    await updateInventory(workspace, {
      api,
      source: `test-basis/${api}/*.postman_collection.json`,
      servers: [],
      securitySchemes,
      collections,
      schemaIds: new Set(),
      warnings: postman.warnings,
    });
  }
  workspace.logWarnings(postman.warnings);
  workspace.reportMissingBaseUrls(api);
});

/**
 * Copies base URLs into matching environment files that lack one. Returns the names, never the
 * values, of everything that still needs a decision.
 */
async function mapEnvironments(
  workspace: Workspace,
  api: string,
  { environments, hostVariables }: PostmanImport,
): Promise<string[]> {
  const unmapped: string[] = [];
  for (const { name, values } of environments) {
    const words = name.toLowerCase().split(/[^a-z0-9]+/);
    const target = workspace.environmentNames().find((candidate) => words.includes(candidate));
    for (const variable of values) {
      const { key, value, enabled } = variable;
      const isHost = hostVariables.has(key);
      const url = (typeof value === 'string' ? value : '').replace(/\/+$/, '');
      if (isHost && target && enabled !== false && /^https?:\/\/[^@{}]+$/i.test(url)) {
        const environment = workspace.readEnvironment(target);
        if (!Object.hasOwn(environment.apis, api)) {
          environment.apis[api] = { baseUrl: url };
          await workspace.writeJson(`config/environments/${target}.json`, environment);
        }
        continue;
      }
      const kind = isHost ? 'base URL' : isSecretVariable(variable) ? 'secret' : 'variable';
      unmapped.push(`${name}: \`${key}\` (${kind})`);
    }
  }
  return unmapped;
}

function report(api: string, { scripts }: PostmanImport, unmapped: readonly string[]): string {
  const lines = [
    `# Postman migration: ${api}`,
    '',
    '## Test scripts to redesign',
    '',
    'Postman tests are not converted. Design each one as a proper test case, then delete it here.',
    '',
  ];
  if (scripts.length === 0) lines.push('None found.');
  for (const { request, tests } of scripts) {
    lines.push(`- **${request}**`);
    lines.push(...(tests.length > 0 ? tests : ['(script without pm.test)']).map((t) => `  - ${t}`));
  }
  lines.push(
    '',
    '## Environment variables to map',
    '',
    'Names only. Secrets belong in `.env` under the names listed in `.env.example`.',
    '',
    ...(unmapped.length > 0 ? unmapped.map((item) => `- ${item}`) : ['None.']),
    '',
  );
  return lines.join('\n');
}
