import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { findSecrets } from '../../scripts/lib/scan';
import { SECRETS } from './support/harness';

const ROOT = path.join(import.meta.dirname, '../..');
const VISIBLE_SECRETS = [SECRETS.SAMPLE_API_STANDARD_TOKEN, SECRETS.SAMPLE_API_STANDARD_API_KEY];

/** Runs tests that expose credentials and returns all text a report could contain. */
function runLeakyTests(redact: boolean): string {
  const output = test.info().outputPath('child');
  const blob = test.info().outputPath('blob');
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...SECRETS,
    LEAK_REDACT: redact ? '1' : '0',
    LEAK_OUTPUT: output,
    LEAK_BLOB: blob,
  };
  // Otherwise the child believes it is running inside this test worker.
  delete env['TEST_WORKER_INDEX'];
  const child = spawnSync(
    process.execPath,
    ['node_modules/@playwright/test/cli.js', 'test', '-c', 'tests/unit/support/leak'],
    { cwd: ROOT, env, encoding: 'utf8' },
  );
  const files = existsSync(output)
    ? readdirSync(output, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => readFileSync(path.join(entry.parentPath, entry.name), 'utf8'))
    : [];
  const leaks = findSecrets([blob], SECRETS).map(
    ({ variable }) => SECRETS[variable as keyof typeof SECRETS],
  );
  expect(readdirSync(blob)).toHaveLength(1);
  return [child.stdout, child.stderr, ...files, ...leaks].join('\n');
}

test('the redacting reporter removes credentials from results and files', () => {
  const text = runLeakyTests(true);

  expect(text).toContain('headers in a failed assertion');
  expect(text).toContain('[REDACTED]');
  for (const secret of VISIBLE_SECRETS) expect(text).not.toContain(secret);
});

test('without it Playwright does expose them, so the test above is meaningful', () => {
  const text = runLeakyTests(false);

  for (const secret of VISIBLE_SECRETS) expect(text).toContain(secret);
});
