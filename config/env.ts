import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { ConfigError } from '@core/errors';
import { deepFreeze } from '@utils/freeze';

const DEFAULT_ENV = 'dev';
const PRODUCTION_ENV = 'prod';
const ENVIRONMENTS_DIR = path.join(import.meta.dirname, 'environments');
const ENV_NAME = /^[a-z0-9][a-z0-9-]*$/;
const CREDENTIAL_HEADER = /^(proxy-)?authorization$|^cookie$|token|secret|api[-_]?key/i;

const httpUrl = z
  .url({ protocol: /^https?$/, error: 'must be an http(s) URL' })
  .refine((value) => !value.endsWith('/'), 'must not end with "/"')
  .refine((value) => {
    if (!URL.canParse(value)) return true; // already reported as an invalid URL
    const { username, password } = new URL(value);
    return !username && !password;
  }, 'must not contain credentials');

const milliseconds = z.number().int().positive();

const apiSchema = z.strictObject({
  baseUrl: httpUrl,
  /** Path probed by the health check, relative to baseUrl. */
  healthPath: z.string().startsWith('/').optional(),
  auth: z
    .strictObject({
      url: httpUrl.optional(),
      audience: z.string().optional(),
      /** OAuth scopes to request, by role. */ scopes: z.record(z.string(), z.string()).optional(),
    })
    .optional(),
});

const environmentSchema = z
  .strictObject({
    name: z.string().regex(ENV_NAME),
    apis: z.record(z.string().regex(ENV_NAME, 'API names must be kebab-case'), apiSchema),
    timeoutMs: z.strictObject({
      request: milliseconds,
      test: milliseconds,
      /** Upper limit when polling for asynchronous results. */
      async: milliseconds,
    }),
    pollIntervalsMs: z.array(milliseconds).min(1),
    /** Response-time limits keyed by endpoint group: <api>.<resource>.<group>. */
    slaMs: z.record(z.string(), milliseconds),
    capabilities: z.strictObject({
      allowDestructive: z.boolean(),
      allowSecurityProbes: z.boolean(),
      allowRateLimitTests: z.boolean(),
    }),
    /** Extra body/header fields to redact, on top of the built-in secret names. */
    redactFields: z.array(z.string().min(1)),
    defaultHeaders: z.record(z.string(), z.string()),
  })
  .superRefine((env, ctx) => {
    for (const [capability, allowed] of Object.entries(env.capabilities)) {
      if (env.name === PRODUCTION_ENV && allowed) {
        ctx.addIssue({
          code: 'custom',
          path: ['capabilities', capability],
          message: `must be false in "${PRODUCTION_ENV}"`,
        });
      }
    }
    for (const header of Object.keys(env.defaultHeaders)) {
      if (CREDENTIAL_HEADER.test(header)) {
        ctx.addIssue({
          code: 'custom',
          path: ['defaultHeaders', header],
          message: 'credentials must come from .env or CI secrets, not environment files',
        });
      }
    }
  });

export type Environment = z.infer<typeof environmentSchema>;
export type ApiConfig = z.infer<typeof apiSchema>;

export function loadEnvironment(
  name: string = process.env['ENV'] || DEFAULT_ENV,
  directory: string = ENVIRONMENTS_DIR,
): Environment {
  const available = readdirSync(directory)
    .filter((file) => file.endsWith('.json'))
    .map((file) => path.basename(file, '.json'));
  if (!available.includes(name)) {
    throw new ConfigError(`Unknown ENV "${name}". Available: ${available.sort().join(', ')}`);
  }

  const file = path.join(directory, `${name}.json`);
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new ConfigError(`${file} is not valid JSON: ${(error as Error).message}`);
  }

  const result = environmentSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues.map(
      (issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`,
    );
    throw new ConfigError(`Invalid environment file ${file}:\n${issues.join('\n')}`);
  }
  if (result.data.name !== name) {
    throw new ConfigError(`${file}: "name" is "${result.data.name}" but must be "${name}"`);
  }
  return deepFreeze(result.data);
}

export function getApiConfig(env: Environment, api: string): ApiConfig {
  const config = Object.hasOwn(env.apis, api) ? env.apis[api] : undefined;
  if (!config) {
    const configured = Object.keys(env.apis).join(', ') || 'none';
    throw new ConfigError(
      `API "${api}" is not configured for ENV "${env.name}" (configured: ${configured}). ` +
        `Add apis.${api}.baseUrl to config/environments/${env.name}.json`,
    );
  }
  return config;
}

/** Loads local secrets. Variables that are already set (e.g. by CI) take precedence. */
export function loadDotEnv(file = path.join(import.meta.dirname, '..', '.env')): void {
  if (existsSync(file)) process.loadEnvFile(file);
}
