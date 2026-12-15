import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { DocumentedStatus, HttpMethod, SecurityScheme } from '@core/collection';
import { ConfigError } from '@core/errors';
import {
  camelCase,
  HTTP_METHODS,
  kebabCase,
  keyFromPath,
  resourceFromPath,
  uniqueName,
  type ImportedApi,
  type ImportedEndpoint,
} from './model';

interface KeyValue {
  readonly key: string;
  readonly value?: unknown;
  readonly disabled?: boolean;
  readonly enabled?: boolean;
  readonly type?: string;
}
interface PostmanAuth {
  readonly type: string;
  readonly apikey?: readonly KeyValue[];
  readonly oauth2?: readonly KeyValue[];
}
interface PostmanRequest {
  readonly method?: string;
  readonly url?: string | { readonly raw?: string };
  readonly auth?: PostmanAuth | null;
  readonly header?: readonly KeyValue[] | string;
}
interface PostmanItem {
  readonly name?: string;
  readonly item?: readonly PostmanItem[];
  readonly request?: PostmanRequest | string;
  readonly response?: readonly { readonly code?: number }[];
  readonly event?: readonly { listen: string; script?: { exec?: string | readonly string[] } }[];
  readonly auth?: PostmanAuth | null;
}

export interface PostmanEnvironment {
  readonly name: string;
  readonly values: readonly KeyValue[];
}

export interface PostmanImport extends ImportedApi {
  /** Variable names used as the host part of URLs, e.g. "baseUrl". */
  readonly hostVariables: ReadonlySet<string>;
  /** Names of Postman tests by request. They need to be redesigned as test cases. */
  readonly scripts: readonly { request: string; tests: readonly string[] }[];
  readonly environments: readonly PostmanEnvironment[];
}

const SECRET_NAME = /token|password|passwd|pwd|secret|key|credential|auth/i;
const HOST = /^(?:\{\{([^}]+)\}\}|(?:https?:\/\/)?[^/{}]+)(?=\/|$)/i;
const ID_VALUE = /^(\d+|[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12})$/i;

export const isSecretVariable = ({ key, type }: KeyValue): boolean =>
  type === 'secret' || SECRET_NAME.test(key);

const readFolder = <T>(folder: string, suffix: string): T[] =>
  readdirSync(folder)
    .filter((name) => name.endsWith(suffix))
    .sort()
    .map((name) => JSON.parse(readFileSync(path.join(folder, name), 'utf8')) as T);

export function readPostman(folder: string): PostmanImport {
  const collections = readFolder<PostmanItem & { info?: { schema?: string } }>(
    folder,
    '.postman_collection.json',
  );
  if (collections.length === 0) {
    throw new ConfigError(`No *.postman_collection.json found in ${folder}`);
  }
  const reader = new CollectionReader();
  for (const collection of collections) {
    if (!/v2\.1/.test(collection.info?.schema ?? '')) {
      throw new ConfigError('Only Postman collection v2.1 is supported. Export it as v2.1.');
    }
    reader.read(collection);
  }
  return {
    ...reader.result(),
    environments: readFolder<PostmanEnvironment>(folder, '.postman_environment.json'),
  };
}

type Draft = Omit<ImportedEndpoint, 'responses'> & { responses: Set<DocumentedStatus> };

class CollectionReader {
  private readonly drafts = new Map<string, Draft>();
  private readonly keys = new Map<string, Set<string>>();
  private readonly schemes: Record<string, SecurityScheme> = {};
  private readonly warnings: string[] = [];
  private readonly hostVariables = new Set<string>();
  private readonly scripts: { request: string; tests: string[] }[] = [];

  read(collection: PostmanItem): void {
    this.walk(collection.item ?? [], undefined, collection.auth);
  }

  result(): Omit<PostmanImport, 'environments'> {
    const endpoints = [...this.drafts.values()].map(({ responses, ...draft }) => {
      if (responses.size === 0) {
        this.warnings.push(
          `${draft.resource}.${draft.key}: no saved example, so no documented status codes`,
        );
      }
      const sorted = [...responses].sort((a, b) => Number(a) - Number(b));
      return { ...draft, responses: sorted };
    });
    return {
      endpoints,
      securitySchemes: this.schemes,
      warnings: this.warnings,
      hostVariables: this.hostVariables,
      scripts: this.scripts,
    };
  }

  /** The outermost folder names the resource; auth is inherited unless it is overridden. */
  private walk(
    items: readonly PostmanItem[],
    folder: string | undefined,
    inherited: PostmanAuth | null | undefined,
  ): void {
    for (const item of items) {
      const auth = item.auth ?? inherited;
      if (item.item) this.walk(item.item, folder ?? item.name, auth);
      else if (item.request) this.add(item, folder, auth);
    }
  }

  private add(
    item: PostmanItem,
    folder: string | undefined,
    inherited: PostmanAuth | null | undefined,
  ): void {
    const request: PostmanRequest =
      typeof item.request === 'string' ? { url: item.request } : item.request!;
    const name = item.name ?? '';
    this.collectScripts(item, name);

    const method = (request.method ?? 'GET').toUpperCase() as HttpMethod;
    if (!HTTP_METHODS.includes(method)) {
      this.warnings.push(`Skipped "${name}": method ${method} is not supported`);
      return;
    }
    const raw = (typeof request.url === 'string' ? request.url : request.url?.raw) ?? '';
    const route = this.route(raw, name);
    if (route === undefined) return;

    // Several requests often exercise one endpoint, e.g. with valid and invalid data.
    const shape = `${method} ${route.replace(/:\w+/g, ':')}`;
    let draft = this.drafts.get(shape);
    if (!draft) {
      const resource = kebabCase(folder ?? '') || resourceFromPath(route);
      const used = this.keys.get(resource) ?? new Set<string>();
      this.keys.set(resource, used);
      draft = {
        resource,
        method,
        path: route,
        key: uniqueName(camelCase(name) || keyFromPath(method, route), used),
        security: this.security(request, inherited, name),
        responses: new Set(),
      };
      this.drafts.set(shape, draft);
    }
    for (const { code } of item.response ?? []) if (code) draft.responses.add(code);
  }

  private route(raw: string, name: string): string | undefined {
    const [url = ''] = raw.split(/[?#]/);
    const host = HOST.exec(url);
    if (host?.[1]) this.hostVariables.add(host[1].trim());
    const used = new Set<string>();
    const segments = url
      .slice(host?.[0].length ?? 0)
      .split('/')
      .filter(Boolean);
    const route = segments.map((segment) => {
      const variable = /^(?::(.+)|\{\{([^}]+)\}\})$/.exec(segment);
      const parameter = variable?.[1] ?? variable?.[2];
      if (parameter) return `:${uniqueName(camelCase(parameter), used)}`;
      if (!ID_VALUE.test(segment)) return segment;
      this.warnings.push(`"${name}": treated a fixed ID in the path as a parameter`);
      return `:${uniqueName('id', used)}`;
    });
    if (route.some((segment) => segment.includes('{{'))) {
      this.warnings.push(`Skipped "${name}": a variable inside a path segment is not supported`);
      return undefined;
    }
    return route.map((segment) => `/${segment}`).join('');
  }

  private security(
    request: PostmanRequest,
    inherited: PostmanAuth | null | undefined,
    name: string,
  ): string[][] {
    const auth = request.auth ?? inherited;
    const scheme = auth && auth.type !== 'noauth' ? this.authScheme(auth, name) : undefined;
    const found = scheme ?? (auth?.type === 'noauth' ? undefined : headerScheme(request.header));
    if (!found) return [];
    this.schemes[found.name] = found.scheme;
    return [[found.name]];
  }

  private authScheme(auth: PostmanAuth, name: string): NamedScheme | undefined {
    const value = (list: readonly KeyValue[] | undefined, key: string): string | undefined => {
      const found = list?.find((entry) => entry.key === key)?.value;
      return typeof found === 'string' && !found.includes('{{') ? found : undefined;
    };
    switch (auth.type) {
      case 'bearer':
        return { name: 'bearer', scheme: { type: 'http', scheme: 'bearer' } };
      case 'basic':
        return { name: 'basic', scheme: { type: 'http', scheme: 'basic' } };
      case 'apikey': {
        const header = value(auth.apikey, 'key');
        if (header) {
          const place = value(auth.apikey, 'in') === 'query' ? 'query' : 'header';
          return { name: 'apiKey', scheme: { type: 'apiKey', in: place, name: header } };
        }
        break;
      }
      case 'oauth2': {
        const grant = value(auth.oauth2, 'grant_type') ?? '';
        const flow = /^client_?credentials$/i.test(grant)
          ? 'clientCredentials'
          : /^password/i.test(grant)
            ? 'password'
            : 'authorizationCode';
        const tokenUrl = value(auth.oauth2, 'accessTokenUrl');
        return {
          name: 'oauth2',
          scheme: { type: 'oauth2', flow, ...(tokenUrl ? { tokenUrl } : {}) },
        };
      }
    }
    this.warnings.push(`"${name}": auth type "${auth.type}" could not be converted`);
    return undefined;
  }

  private collectScripts(item: PostmanItem, name: string): void {
    const code = (item.event ?? [])
      .filter(({ listen }) => listen === 'test')
      .map(({ script }) => [script?.exec ?? ''].flat().join('\n'))
      .join('\n');
    if (code.trim() === '') return;
    const tests = [...code.matchAll(/pm\.test\(\s*(["'`])(.*?)\1/g)].map((match) => match[2]!);
    this.scripts.push({ request: name, tests });
  }
}

interface NamedScheme {
  readonly name: string;
  readonly scheme: SecurityScheme;
}

/** Recognises credentials typed directly into the headers. */
function headerScheme(headers: PostmanRequest['header']): NamedScheme | undefined {
  if (!Array.isArray(headers)) return undefined;
  for (const { key, value, disabled } of headers as readonly KeyValue[]) {
    if (disabled) continue;
    if (/^authorization$/i.test(key)) {
      const kind = /^basic\b/i.test(String(value)) ? 'basic' : 'bearer';
      return { name: kind, scheme: { type: 'http', scheme: kind } };
    }
    if (/api[-_]?key/i.test(key)) {
      return { name: 'apiKey', scheme: { type: 'apiKey', in: 'header', name: key } };
    }
  }
  return undefined;
}
