import { defineConfig, type ReporterDescription } from '@playwright/test';
import { loadDotEnv, loadEnvironment } from './config/env';
import { assertSafeOptions, isUnitOnly, optionValues } from './config/safety';
import { apiProjects, type ProjectOptions } from './config/projects';
import { runContext } from './src/utils/run';

const args = process.argv.slice(2);
assertSafeOptions(args, process.env);
loadDotEnv();
const env = loadEnvironment();
const run = runContext();
const isCI = !!process.env['CI'];

const reporters: ReporterDescription[] = [
  // Must stay first: it removes secrets from results before the others read them.
  ['./src/reporters/RedactingReporter.ts', { redactFields: env.redactFields }],
  ['list'],
];
// Listing tests, or testing only the framework, must not replace the last API results.
const folder = isUnitOnly(args) ? '/unit' : '';
if (optionValues(args, 'shard').length > 0) {
  // Merged afterwards with: npx playwright merge-reports -c playwright.config.ts <folder>
  reporters.push(['blob']);
} else if (!args.includes('--list')) {
  reporters.push(
    ['html', { open: 'never', outputFolder: `playwright-report${folder}` }],
    ['json', { outputFile: `reports${folder}/results.json` }],
  );
  if (isCI) reporters.push(['junit', { outputFile: `reports${folder}/junit.xml` }]);
}

export default defineConfig<ProjectOptions>({
  timeout: env.timeoutMs.test,
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 1 : 0,
  reporter: reporters,
  metadata: { environment: env.name, ...run },
  use: {
    // Traces record raw request headers, which would bypass redaction and leak credentials.
    trace: 'off',
  },
  projects: [
    { name: 'unit', testDir: './tests/unit', outputDir: './test-results/unit' },
    ...apiProjects(env, import.meta.dirname),
  ],
});
