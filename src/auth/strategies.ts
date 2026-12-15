import { randomBytes } from 'node:crypto';
import type { APIRequestContext } from '@playwright/test';
import { z } from 'zod';
import type { ApiConfig } from '@config/env';
import type { SecurityScheme } from '@core/collection';
import { ConfigError } from '@core/errors';
import type { Redactor } from '@utils/redact';
import type { SecretField, Secrets, SecretScope } from './secrets';

/** "expired" needs a genuinely expired credential, supplied as a secret. */
export type AuthMode = 'valid' | 'missing' | 'invalid' | 'expired';

export interface Credential {
  readonly headers?: Readonly<Record<string, string>>;
  readonly query?: Readonly<Record<string, string>>;
  readonly cookies?: Readonly<Record<string, string>>;
  /** Epoch milliseconds. Absent when the credential does not expire. */
  readonly expiresAt?: number;
}

export interface AuthContext {
  readonly scope: SecretScope;
  readonly config: ApiConfig;
  readonly secrets: Secrets;
  readonly redactor: Redactor;
  readonly newContext: () => Promise<APIRequestContext>;
}

export interface AuthStrategy {
  /** Secrets needed in "valid" mode. */
  readonly requires: readonly SecretField[];
  valid(context: AuthContext): Promise<Credential>;
  invalid(): Credential;
  expired(context: AuthContext): Credential;
}

type SchemeOf<T extends SecurityScheme['type']> = Extract<SecurityScheme, { type: T }>;

/** Used when a token response does not say how long the token lasts. */
const FALLBACK_TOKEN_LIFETIME_S = 300;

const tokenResponse = z.object({
  access_token: z.string().min(1),
  expires_in: z.coerce.number().positive().optional(),
});

const randomCredential = (): string => `invalid-${randomBytes(16).toString('hex')}`;
const bearer = (token: string): Credential => ({ headers: { authorization: `Bearer ${token}` } });
const basic = (user: string, password: string): string =>
  `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;

function secret({ secrets, scope }: AuthContext, field: SecretField): string {
  const value = secrets.find(scope, field);
  if (value === undefined) {
    throw new ConfigError(
      `Missing secret ${secrets.variableName(scope, field)} for API "${scope.api}", ` +
        `role "${scope.role}". Set it in .env or as a CI secret.`,
    );
  }
  return value;
}

const staticToken: AuthStrategy = {
  requires: ['TOKEN'],
  valid: (context) => Promise.resolve(bearer(secret(context, 'TOKEN'))),
  invalid: () => bearer(randomCredential()),
  expired: (context) => bearer(secret(context, 'EXPIRED_TOKEN')),
};

const httpBasic: AuthStrategy = {
  requires: ['USERNAME', 'PASSWORD'],
  valid: (context) =>
    Promise.resolve({
      headers: { authorization: basic(secret(context, 'USERNAME'), secret(context, 'PASSWORD')) },
    }),
  invalid: () => ({ headers: { authorization: basic('invalid-user', randomCredential()) } }),
  expired: () => {
    throw new ConfigError('HTTP Basic credentials do not expire. Use auth: "invalid" instead.');
  },
};

function apiKey(scheme: SchemeOf<'apiKey'>): AuthStrategy {
  const place = (value: string): Credential => {
    const pair = { [scheme.name]: value };
    if (scheme.in === 'query') return { query: pair };
    return scheme.in === 'cookie' ? { cookies: pair } : { headers: pair };
  };
  return {
    requires: ['API_KEY'],
    valid: (context) => Promise.resolve(place(secret(context, 'API_KEY'))),
    invalid: () => place(randomCredential()),
    expired: (context) => place(secret(context, 'EXPIRED_API_KEY')),
  };
}

function oauthToken(scheme: SchemeOf<'oauth2'>): AuthStrategy {
  const isPassword = scheme.flow === 'password';
  return {
    ...staticToken,
    requires: isPassword ? ['USERNAME', 'PASSWORD'] : ['CLIENT_ID', 'CLIENT_SECRET'],
    valid: (context) => fetchToken(scheme, context),
  };
}

async function fetchToken(scheme: SchemeOf<'oauth2'>, context: AuthContext): Promise<Credential> {
  const { config, redactor, scope } = context;
  const tokenUrl = config.auth?.url ?? scheme.tokenUrl;
  if (!tokenUrl) {
    throw new ConfigError(`No token URL for API "${scope.api}". Set apis.${scope.api}.auth.url`);
  }
  const url = new URL(tokenUrl, `${config.baseUrl}/`).toString();
  const { headers, form } = tokenRequest(scheme, context);

  const failure = `Could not get a token for API "${scope.api}", role "${scope.role}"`;
  const request = await context.newContext();
  try {
    const response = await request
      .post(url, { headers, data: Buffer.from(form.toString()), maxRedirects: 0 })
      .catch((error: unknown) => {
        // Playwright's message includes the request headers, so only its first line is kept.
        const [reason = ''] = String(error).split('\n');
        throw new ConfigError(`${failure}: ${redactor.text(reason)}`);
      });
    const body = await response.text();
    if (!response.ok()) {
      throw new ConfigError(
        `${failure}: HTTP ${response.status()} ${redactor.text(body).slice(0, 300)}`,
      );
    }
    const parsed = tokenResponse.safeParse(parseJson(body));
    if (!parsed.success) {
      throw new ConfigError(`${failure}: the response has no valid access_token`);
    }
    redactor.addSecret(parsed.data.access_token);
    const lifetime = parsed.data.expires_in ?? FALLBACK_TOKEN_LIFETIME_S;
    return { ...bearer(parsed.data.access_token), expiresAt: Date.now() + lifetime * 1000 };
  } finally {
    await request.dispose();
  }
}

function tokenRequest(
  scheme: SchemeOf<'oauth2'>,
  context: AuthContext,
): { headers: Record<string, string>; form: URLSearchParams } {
  const { config, scope, secrets } = context;
  const headers: Record<string, string> = {
    accept: 'application/json',
    'content-type': 'application/x-www-form-urlencoded',
  };
  const form = new URLSearchParams();
  // Client credentials are optional for the password flow, where the client may be public.
  const optional = scheme.flow === 'password';
  if (optional) {
    form.set('grant_type', 'password');
    form.set('username', secret(context, 'USERNAME'));
    form.set('password', secret(context, 'PASSWORD'));
  } else {
    form.set('grant_type', 'client_credentials');
  }
  const clientId = optional ? secrets.find(scope, 'CLIENT_ID') : secret(context, 'CLIENT_ID');
  if (clientId !== undefined) {
    const clientSecret = optional
      ? (secrets.find(scope, 'CLIENT_SECRET') ?? '')
      : secret(context, 'CLIENT_SECRET');
    // RFC 6749 section 2.3.1: both parts are encoded before being joined.
    headers['authorization'] = basic(
      encodeURIComponent(clientId),
      encodeURIComponent(clientSecret),
    );
  }
  const scopes = config.auth?.scopes?.[scope.role];
  if (scopes) form.set('scope', scopes);
  if (config.auth?.audience) form.set('audience', config.auth.audience);
  return { headers, form };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

export function createStrategy(scheme: SecurityScheme): AuthStrategy {
  switch (scheme.type) {
    case 'apiKey':
      return apiKey(scheme);
    case 'http':
      return scheme.scheme === 'basic' ? httpBasic : staticToken;
    case 'openIdConnect':
      return staticToken;
    case 'oauth2':
      return scheme.flow === 'clientCredentials' || scheme.flow === 'password'
        ? oauthToken(scheme)
        : staticToken;
  }
}
