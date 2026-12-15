import type { Environment } from '@config/env';
import { ConfigError } from '@core/errors';

export interface PlanRequest {
  /** The GitHub event that started the pipeline. */
  readonly event: string;
  /** Only given for manual runs. */
  readonly env?: string | undefined;
  readonly api?: string | undefined;
  readonly tags?: string | undefined;
}

export interface TestJob {
  readonly env: string;
  readonly shard: number;
  readonly shards: number;
  readonly projects: string;
}

export interface Plan {
  readonly envs: readonly string[];
  readonly jobs: readonly TestJob[];
  readonly grep: string;
  readonly grepInvert: string;
  readonly notices: readonly string[];
}

interface Suite {
  readonly envs: readonly string[];
  readonly grep: string;
  readonly grepInvert: string;
  readonly shards: number;
  /** Whether environments without any API are skipped rather than treated as an error. */
  readonly optional: boolean;
}

const SUITES: Readonly<Record<string, Suite>> = {
  pull_request: {
    envs: ['dev'],
    grep: '@smoke|@contract',
    grepInvert: '@nightly',
    shards: 1,
    optional: false,
  },
  schedule: { envs: ['sit', 'uat'], grep: '', grepInvert: '', shards: 4, optional: true },
  release: { envs: ['preprod'], grep: '@smoke', grepInvert: '', shards: 1, optional: false },
};
/** Used for the nightly run until a regression environment is configured. */
const FALLBACK_ENV = 'dev';
const PRODUCTION_ENV = 'prod';

/** Decides what to run where. Production safety does not depend on this: the config enforces it. */
export function planRun(
  { event, env, api = 'all', tags = '' }: PlanRequest,
  apis: readonly string[],
  loadEnvironment: (name: string) => Environment,
): Plan {
  if (!/^[\w@|()-]*$/.test(tags)) throw new ConfigError(`Invalid TAGS "${tags}"`);
  if (api !== 'all' && !apis.includes(api)) {
    throw new ConfigError(`Unknown API "${api}". Available: ${apis.join(', ')}`);
  }
  const suite: Suite | undefined =
    event === 'workflow_dispatch'
      ? {
          envs: [env ?? FALLBACK_ENV],
          grep: tags || (env === PRODUCTION_ENV ? '@smoke' : ''),
          grepInvert: '',
          shards: 1,
          optional: false,
        }
      : SUITES[event];
  if (!suite) throw new ConfigError(`No test suite is defined for event "${event}"`);

  const projectsIn = (name: string): string[] => {
    const configured = loadEnvironment(name).apis;
    return apis.filter((item) => Object.hasOwn(configured, item) && ['all', item].includes(api));
  };
  const notices: string[] = [];
  let envs = suite.envs.filter((name) => {
    if (projectsIn(name).length > 0) return true;
    const reason = `No API is configured in config/environments/${name}.json`;
    // A release gate that tests nothing must not look like a pass.
    if (!suite.optional) throw new ConfigError(`${reason}, so there is nothing to test`);
    notices.push(`${reason}: skipped`);
    return false;
  });
  if (envs.length === 0) {
    notices.push(`Running the nightly regression on ${FALLBACK_ENV} instead`);
    envs = [FALLBACK_ENV];
    if (projectsIn(FALLBACK_ENV).length === 0) throw new ConfigError('No API is configured at all');
  }

  return {
    envs,
    grep: suite.grep,
    grepInvert: suite.grepInvert,
    notices,
    jobs: envs.flatMap((name) =>
      Array.from({ length: suite.shards }, (_, index) => ({
        env: name,
        shard: index + 1,
        shards: suite.shards,
        projects: projectsIn(name).join(' '),
      })),
    ),
  };
}
