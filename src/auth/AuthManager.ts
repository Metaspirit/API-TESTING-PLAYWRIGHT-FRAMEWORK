import type { APIRequestContext } from '@playwright/test';
import type { ApiConfig } from '@config/env';
import type { ApiDefinition, EndpointDefinition, SecurityScheme } from '@core/collection';
import { ConfigError } from '@core/errors';
import type { Redactor } from '@utils/redact';
import type { Secrets } from './secrets';
import { createStrategy, type AuthContext, type AuthMode, type Credential } from './strategies';

/** Refresh slightly early so that a token cannot expire while a request is in flight. */
const EXPIRY_MARGIN_MS = 30_000;

export interface AuthRequest {
  readonly definition: ApiDefinition;
  readonly config: ApiConfig;
  readonly endpoint: EndpointDefinition;
  readonly role: string | null;
  readonly mode: AuthMode;
}

export interface AppliedAuth {
  readonly headers: Record<string, string>;
  readonly query: Record<string, string>;
}

/** Create one per worker: credentials are cached per API, role and scheme until they expire. */
export class AuthManager {
  private readonly cache = new Map<string, Promise<Credential>>();

  constructor(
    private readonly secrets: Secrets,
    private readonly redactor: Redactor,
    private readonly newContext: () => Promise<APIRequestContext>,
  ) {}

  async authenticate(request: AuthRequest): Promise<AppliedAuth> {
    const { definition, endpoint, mode } = request;
    const isPublic = endpoint.security.every((names) => names.length === 0);
    if (mode === 'missing' || (mode === 'valid' && isPublic)) return merge([]);
    if (isPublic) {
      throw new ConfigError(
        `auth: "${mode}" has no effect: the endpoint declares no security in API "${definition.api}"`,
      );
    }

    const credentials: Credential[] = [];
    for (const name of this.chooseSchemes(request)) {
      const strategy = createStrategy(findScheme(definition, name));
      if (mode === 'invalid') {
        credentials.push(strategy.invalid());
        continue;
      }
      const context = this.context(request, name);
      credentials.push(
        mode === 'expired'
          ? strategy.expired(context)
          : await this.cached(JSON.stringify(context.scope), () => strategy.valid(context)),
      );
    }
    return merge(credentials);
  }

  /** Picks the first alternative with every secret available; otherwise lists what is missing. */
  private chooseSchemes(request: AuthRequest): readonly string[] {
    const { definition, endpoint, mode } = request;
    // An empty alternative means credentials are optional, so there is nothing to make invalid.
    if (mode !== 'valid') return endpoint.security.find((names) => names.length > 0) ?? [];

    const missing: string[] = [];
    for (const alternative of endpoint.security) {
      const absent = alternative.flatMap((name) => {
        const { scope } = this.context(request, name);
        return createStrategy(findScheme(definition, name))
          .requires.filter((field) => this.secrets.find(scope, field) === undefined)
          .map((field) => this.secrets.variableName(scope, field));
      });
      if (absent.length === 0) return alternative;
      missing.push(absent.join(' + '));
    }
    throw new ConfigError(
      `Missing secrets for API "${definition.api}", role "${request.role}": set ` +
        `${missing.join(' or ')} in .env or as CI secrets.`,
    );
  }

  private context({ definition, config, role }: AuthRequest, scheme: string): AuthContext {
    if (role === null) {
      throw new ConfigError(`An endpoint of API "${definition.api}" needs a role to authenticate`);
    }
    return {
      scope: { api: definition.api, role, scheme },
      config,
      secrets: this.secrets,
      redactor: this.redactor,
      newContext: this.newContext,
    };
  }

  /** Caches the pending promise, so parallel calls share a single token request. */
  private async cached(key: string, create: () => Promise<Credential>): Promise<Credential> {
    const existing = this.cache.get(key);
    if (existing) {
      const credential = await existing;
      if ((credential.expiresAt ?? Infinity) - EXPIRY_MARGIN_MS > Date.now()) return credential;
      const replacement = this.cache.get(key);
      // Another caller may have refreshed the expired credential while this one was waiting.
      if (replacement && replacement !== existing) return replacement;
    }
    const pending = create();
    this.cache.set(key, pending);
    try {
      return await pending;
    } catch (error) {
      if (this.cache.get(key) === pending) this.cache.delete(key);
      throw error;
    }
  }
}

function findScheme(definition: ApiDefinition, name: string): SecurityScheme {
  const scheme = definition.securitySchemes[name];
  if (!scheme) throw new ConfigError(`API "${definition.api}" has no security scheme "${name}"`);
  return scheme;
}

function merge(credentials: readonly Credential[]): AppliedAuth {
  const headers: Record<string, string> = {};
  const query: Record<string, string> = {};
  const cookies: string[] = [];
  for (const credential of credentials) {
    for (const [name, value] of Object.entries(credential.headers ?? {})) {
      headers[name.toLowerCase()] = value;
    }
    Object.assign(query, credential.query);
    for (const [name, value] of Object.entries(credential.cookies ?? {})) {
      cookies.push(`${name}=${value}`);
    }
  }
  if (cookies.length > 0) headers['cookie'] = cookies.join('; ');
  return { headers, query };
}
