import { existsSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { ConfigError } from '@core/errors';
import { builderSource, findRequestBody } from './lib/builder';
import { camelCase } from './lib/model';
import { findSpec, readOpenApi } from './lib/openapi';
import { runScript } from './lib/run';
import { Workspace } from './lib/workspace';

const USAGE = 'Usage: npx tsx scripts/scaffold-resource.ts --api <name> --resource <name>';
const CATEGORIES = [
  'smoke',
  'functional',
  'negative',
  'contract',
  'security',
  'workflow',
  'nfr',
] as const;

/** Creates the files people complete by hand. Existing files are never touched. */
await runScript(async () => {
  const { values } = parseArgs({
    options: {
      api: { type: 'string' },
      resource: { type: 'string' },
      root: { type: 'string', default: path.join(import.meta.dirname, '..') },
    },
  });
  const { api, resource } = values;
  if (!api || !resource) throw new ConfigError(USAGE);

  const workspace = new Workspace(path.resolve(values.root));
  const folder = workspace.testBasis(api);
  const collections = (await workspace.loadDefinition(api))?.collections;
  if (!collections) throw new ConfigError(`Import the API first: import-openapi.ts --api ${api}`);
  const collection = collections[resource];
  if (!collection) {
    throw new ConfigError(
      `Resource "${resource}" not found. Available: ${Object.keys(collections).join(', ')}`,
    );
  }

  const create = async (file: string, content: string): Promise<void> => {
    if (existsSync(workspace.path(file))) workspace.log(`  kept    ${file}`);
    else await workspace.write(file, content);
  };

  const name = camelCase(resource);
  const className = `${name.charAt(0).toUpperCase()}${name.slice(1)}Builder`;
  const builder = await draftBuilder();
  if (builder) await create(`src/builders/${api}/${resource}.builder.ts`, builder);
  else workspace.log('  no builder: the contract has no JSON body for the "create" action');

  for (const category of CATEGORIES) {
    await create(
      `tests/${api}/${resource}/${resource}.${category}.spec.ts`,
      `import { test } from '@fixtures/api.fixture';

test.describe('${api}/${resource}: ${category}', { tag: ['@${resource}', '@${category}'] }, () => {
  // Implement the ${category} cases from docs/test-design/${api}/${resource}.md
});
`,
    );
  }

  async function draftBuilder(): Promise<string | undefined> {
    const endpoint = Object.entries(collection!.endpoints).find(([, e]) => e.action === 'create');
    const spec = findSpec(folder);
    if (!endpoint || !spec) return undefined;
    const { document, templates } = await readOpenApi(api!, spec);
    const template = templates.get(`${resource}.${endpoint[0]}`);
    const body = template && findRequestBody(document, endpoint[1].method, template);
    return body ? builderSource(document, body, { api: api!, className }) : undefined;
  }
});
