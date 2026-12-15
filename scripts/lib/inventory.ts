import { existsSync, readFileSync } from 'node:fs';
import type { Collection, SecurityScheme } from '@core/collection';
import { schemaId } from '@core/collection';
import type { Workspace } from './workspace';

const FILE = 'docs/api-inventory.md';
const CODE = /^### (\S+) \(`([A-Z0-9]+)`\)/gm;

export interface InventoryEntry {
  readonly api: string;
  readonly source: string;
  readonly servers: readonly string[];
  readonly securitySchemes: Readonly<Record<string, SecurityScheme>>;
  readonly collections: Readonly<Record<string, Collection>>;
  readonly schemaIds: ReadonlySet<string>;
  readonly warnings: readonly string[];
}

const marker = (api: string, edge: 'start' | 'end'): string => `<!-- generated:${api}:${edge} -->`;

const table = (header: readonly string[], rows: readonly (readonly string[])[]): string =>
  [header, header.map(() => '---'), ...rows]
    .map((row) => `| ${row.map((cell) => cell.replaceAll('|', '\\|')).join(' | ')} |`)
    .join('\n');

/** A short code for test IDs, unique across all APIs: "orders" gives ORD, else ORDE, ORD2… */
function resourceCode(name: string, used: ReadonlySet<string>): string {
  const letters = name.replace(/[^a-z0-9]/gi, '').toUpperCase();
  const candidates = [letters.slice(0, 3).padEnd(3, 'X'), letters.slice(0, 4).padEnd(4, 'X')];
  for (let n = 2; ; n += 1) {
    const free = candidates.find((candidate) => !used.has(candidate));
    if (free) return free;
    candidates.push(`${letters.slice(0, 3)}${n}`);
  }
}

/** Replaces one API's generated section. Text outside the markers is never changed. */
export async function updateInventory(workspace: Workspace, entry: InventoryEntry): Promise<void> {
  const file = workspace.path(FILE);
  const current = existsSync(file)
    ? readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
    : '# API Inventory\n';
  const codes = new Map([...current.matchAll(CODE)].map((match) => [match[1]!, match[2]!]));
  const section = render(entry, codes);

  const [start, end] = [marker(entry.api, 'start'), marker(entry.api, 'end')];
  const from = current.indexOf(start);
  const to = current.indexOf(end);
  const next =
    from !== -1 && to > from
      ? current.slice(0, from) + section + current.slice(to + end.length)
      : `${current.trimEnd()}\n\n${section}\n`;
  await workspace.write(FILE, next);
}

function render(entry: InventoryEntry, codes: Map<string, string>): string {
  const { api, collections, securitySchemes } = entry;
  const lines = [marker(api, 'start'), '', `## ${api}`, ''];
  const operations = Object.values(collections).flatMap(({ endpoints }) => Object.keys(endpoints));
  lines.push(
    `- Source: \`${entry.source}\``,
    `- Servers: ${entry.servers.map((server) => `\`${server}\``).join(', ') || 'not specified'}`,
    `- ${Object.keys(collections).length} resources, ${operations.length} operations`,
    '',
    '`*` = the response has a JSON schema, so its body is validated.',
    '',
  );
  if (Object.keys(securitySchemes).length > 0) {
    lines.push(
      table(
        ['Security scheme', 'Type', 'Details'],
        Object.entries(securitySchemes).map(([name, scheme]) => {
          const { type, ...details } = scheme;
          const text = Object.entries(details).map(([key, value]) => `${key}: ${value}`);
          return [name, type, text.join(', ')];
        }),
      ),
      '',
    );
  }
  for (const [resource, { basePath, endpoints }] of Object.entries(collections)) {
    const id = `${api}/${resource}`;
    const code = codes.get(id) ?? resourceCode(resource, new Set(codes.values()));
    codes.set(id, code);
    lines.push(
      `### ${id} (\`${code}\`)`,
      '',
      table(
        ['Key', 'Action', 'Request', 'Auth', 'Responses'],
        Object.entries(endpoints).map(([key, endpoint]) => [
          key,
          endpoint.action ?? '',
          `\`${endpoint.method} ${basePath}${endpoint.path}\``,
          endpoint.security.map((names) => names.join(' + ') || 'none').join(' or ') || 'none',
          endpoint.responses
            .map((status) => {
              const validated = entry.schemaIds.has(schemaId(api, resource, key, status));
              return `${status}${validated ? '\\*' : ''}`;
            })
            .join(', ') || 'none documented',
        ]),
      ),
      '',
    );
  }
  if (entry.warnings.length > 0) {
    lines.push(
      '### Gaps found by the import',
      '',
      ...entry.warnings.map((item) => `- ${item}`),
      '',
    );
  }
  lines.push(marker(api, 'end'));
  return lines.join('\n');
}
