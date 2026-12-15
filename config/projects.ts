import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { PlaywrightTestProject } from '@playwright/test';
import type { Environment } from './env';

/** One Playwright project per folder in collections/, so new APIs need no config change. */
export function discoverApis(collectionsDir: string): string[] {
  if (!existsSync(collectionsDir)) return [];
  return readdirSync(collectionsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

export interface ProjectOptions {
  /** Tells the setup project which API to check. */
  apiName: string;
}

/** A setup project and a test project for each API. */
export function apiProjects(
  env: Environment,
  rootDir: string,
): PlaywrightTestProject<ProjectOptions>[] {
  return discoverApis(path.join(rootDir, 'collections')).flatMap((api) => [
    {
      name: `setup:${api}`,
      testDir: path.join(rootDir, 'tests', 'setup'),
      testMatch: 'global.setup.ts',
      use: { apiName: api },
      outputDir: path.join(rootDir, 'test-results', `setup-${api}`),
    },
    {
      name: api,
      testDir: path.join(rootDir, 'tests', api),
      outputDir: path.join(rootDir, 'test-results', api),
      dependencies: [`setup:${api}`],
      // Playwright combines this with any --grep, so the command line cannot widen it.
      ...(env.capabilities.allowDestructive ? {} : { grep: /@readonly(?![\w-])/ }),
    },
  ]);
}
