import type {
  CrudAction,
  DocumentedStatus,
  EndpointDefinition,
  HttpMethod,
  SecurityScheme,
} from '@core/collection';

/** One operation found in the test basis, with its path in collection form ("/a/:id"). */
export interface ImportedEndpoint {
  readonly resource: string;
  readonly key: string;
  readonly method: HttpMethod;
  readonly path: string;
  readonly security: readonly (readonly string[])[];
  readonly responses: readonly DocumentedStatus[];
}

export interface ImportedApi {
  readonly securitySchemes: Readonly<Record<string, SecurityScheme>>;
  readonly endpoints: readonly ImportedEndpoint[];
  readonly warnings: readonly string[];
}

export const HTTP_METHODS: readonly HttpMethod[] = [
  'GET',
  'HEAD',
  'OPTIONS',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
];

const words = (text: string): string[] =>
  text
    .replace(/([a-z\d])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .split(/[^A-Za-z\d]+/)
    .filter(Boolean);

export const kebabCase = (text: string): string => words(text).join('-').toLowerCase();

export function camelCase(text: string): string {
  const name = words(text)
    .map((word, index) => {
      const lower = word.toLowerCase();
      return index === 0 ? lower : lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join('');
  return /^\d/.test(name) ? `_${name}` : name;
}

/** The first path segment that is not a prefix such as "api" or "v1". */
export function resourceFromPath(path: string): string {
  const segments = path.split('/').filter((part) => part && !/^[:{]/.test(part));
  const name = segments.find((part) => !/^(api|v\d+(\.\d+)*)$/i.test(part));
  return kebabCase(name ?? 'root') || 'root';
}

export function keyFromPath(method: string, path: string): string {
  const parts = path.split('/').map((part) => part.replace(/^[:{](\w+)\}?/, 'by $1'));
  return camelCase(`${method.toLowerCase()} ${parts.join(' ')}`);
}

/** Gives each name a numeric suffix if it has been used before. */
export function uniqueName(name: string, used: Set<string>): string {
  let candidate = name;
  for (let n = 2; used.has(candidate); n += 1) candidate = `${name}${n}`;
  used.add(candidate);
  return candidate;
}

/** The static path prefix shared by all paths. */
export function commonBasePath(paths: readonly string[]): string {
  const split = paths.map((path) => path.split('/').slice(1));
  const [first = []] = split;
  const end = first.findIndex(
    (part, index) => part.startsWith(':') || split.some((other) => other[index] !== part),
  );
  const shared = end === -1 ? first : first.slice(0, end);
  return shared.map((part) => `/${part}`).join('');
}

type Routed = Pick<EndpointDefinition, 'method' | 'path'>;

/**
 * Finds the CRUD endpoints of a resource: an item path "…/:id" that can be read, and the
 * collection path above it. Returns endpoint keys by action.
 */
export function inferActions(
  endpoints: Readonly<Record<string, Routed>>,
): Partial<Record<CrudAction, string>> {
  const find = (method: HttpMethod, path: string): string | undefined =>
    Object.keys(endpoints).find(
      (key) => endpoints[key]!.method === method && endpoints[key]!.path === path,
    );
  const methodsOn = (path: string): number =>
    Object.values(endpoints).filter((endpoint) => endpoint.path === path).length;

  const itemPaths = Object.values(endpoints)
    .filter(({ method, path }) => method === 'GET' && /\/:\w+$/.test(path))
    .map(({ path }) => path)
    .sort((a, b) => a.split('/').length - b.split('/').length || methodsOn(b) - methodsOn(a));
  const [item] = itemPaths;
  if (item === undefined) return {};

  const parent = item.slice(0, item.lastIndexOf('/'));
  const actions: Record<CrudAction, string | undefined> = {
    list: find('GET', parent),
    get: find('GET', item),
    create: find('POST', parent),
    update: find('PUT', item) ?? find('PATCH', item) ?? find('PUT', parent),
    remove: find('DELETE', item),
  };
  return Object.fromEntries(Object.entries(actions).filter(([, key]) => key !== undefined));
}
