import { deepFreeze } from '@utils/freeze';
import { ConfigError } from './errors';

export type HttpMethod = 'GET' | 'HEAD' | 'OPTIONS' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type CrudAction = 'list' | 'get' | 'create' | 'update' | 'remove';
export type DocumentedStatus = number | `${1 | 2 | 3 | 4 | 5}XX` | 'default';

export interface EndpointDefinition {
  readonly method: HttpMethod;
  /** Path below the collection's basePath. Parameters are whole segments: "/:id". */
  readonly path: string;
  /** Role used when the caller does not choose one. Null for public endpoints. */
  readonly role: string | null;
  /** Only idempotent endpoints are retried automatically. */
  readonly idempotent: boolean;
  /** Destructive endpoints are blocked where the environment disallows them. */
  readonly destructive: boolean;
  /** Statuses in the contract. Empty when the test basis documents none. */
  readonly responses: readonly DocumentedStatus[];
  /**
   * Alternative sets of security scheme names, as in OpenAPI: any one set is enough, and every
   * scheme in that set is applied. Empty for public endpoints.
   */
  readonly security: readonly (readonly string[])[];
  /** Marks the endpoint that performs a generic CRUD action. */
  readonly action?: CrudAction;
  readonly tags?: readonly string[];
}

export interface Collection {
  readonly api: string;
  readonly resource: string;
  readonly basePath: string;
  readonly endpoints: Readonly<Record<string, EndpointDefinition>>;
}

export type SecurityScheme =
  | { readonly type: 'apiKey'; readonly in: 'header' | 'query' | 'cookie'; readonly name: string }
  | { readonly type: 'http'; readonly scheme: 'basic' | 'bearer' }
  | {
      readonly type: 'oauth2';
      /** Interactive flows (implicit, authorizationCode) use a token supplied as a secret. */
      readonly flow: 'clientCredentials' | 'password' | 'implicit' | 'authorizationCode';
      readonly tokenUrl?: string;
    }
  | { readonly type: 'openIdConnect' };

export interface ApiDefinition {
  readonly api: string;
  readonly securitySchemes: Readonly<Record<string, SecurityScheme>>;
  readonly collections: Readonly<Record<string, Collection>>;
}

export type PathParams = Readonly<Record<string, string | number>>;

const SAFE_METHODS: readonly HttpMethod[] = ['GET', 'HEAD', 'OPTIONS'];
const PATH_PARAM = /(?<=\/):([A-Za-z_]\w*)/g;

export const isMutating = (method: HttpMethod): boolean => !SAFE_METHODS.includes(method);

export function pathParamNames(template: string): string[] {
  return [...template.matchAll(PATH_PARAM)].map((match) => match[1]!);
}

export function defineCollection<const T extends Collection>(collection: T): T {
  const where = `${collection.api}/${collection.resource}`;
  const actions = new Set<CrudAction>();
  for (const [key, endpoint] of Object.entries(collection.endpoints)) {
    for (const part of [collection.basePath, endpoint.path]) {
      if (part !== '' && !part.startsWith('/')) {
        throw new ConfigError(`${where}.${key}: path "${part}" must start with "/"`);
      }
    }
    if (endpoint.action) {
      if (actions.has(endpoint.action)) {
        throw new ConfigError(`${where}: more than one endpoint has action "${endpoint.action}"`);
      }
      actions.add(endpoint.action);
    }
  }
  return deepFreeze(collection);
}

export function buildPath(template: string, params: PathParams = {}): string {
  const names = pathParamNames(template);
  const unknown = Object.keys(params).filter((name) => !names.includes(name));
  if (unknown.length > 0) {
    throw new ConfigError(`Unknown path parameter(s) for "${template}": ${unknown.join(', ')}`);
  }
  return template.replace(PATH_PARAM, (_, name: string) => {
    const value = Object.hasOwn(params, name) ? String(params[name]) : '';
    // "." and ".." survive encoding and would silently change which endpoint is called.
    if (value === '' || value === '.' || value === '..') {
      throw new ConfigError(`Path parameter "${name}" of "${template}" is missing or unusable`);
    }
    return encodeURIComponent(value);
  });
}

/** Finds the entry covering a status: the exact code, then its range, then "default". */
export function documentedAs(
  responses: readonly DocumentedStatus[],
  status: number,
): DocumentedStatus | undefined {
  const range = `${Math.floor(status / 100)}XX`;
  return [status, range, 'default'].find((entry) =>
    responses.includes(entry as DocumentedStatus),
  ) as DocumentedStatus | undefined;
}

export function schemaId(
  api: string,
  resource: string,
  endpointKey: string,
  status: DocumentedStatus,
): string {
  return [api, resource, endpointKey, status].join('.');
}
