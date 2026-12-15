import { defineConfig, type ReporterDescription } from '@playwright/test';

const redacting: ReporterDescription[] =
  process.env['LEAK_REDACT'] === '1'
    ? [['../../../../src/reporters/RedactingReporter.ts', { redactFields: [] }]]
    : [];

export default defineConfig({
  testDir: '.',
  testMatch: 'leak.fixture.ts',
  outputDir: process.env['LEAK_OUTPUT'] ?? 'test-results',
  reporter: [
    ...redacting,
    ['./dump.reporter.ts'],
    ['blob', { outputDir: process.env['LEAK_BLOB'] }],
  ],
});
