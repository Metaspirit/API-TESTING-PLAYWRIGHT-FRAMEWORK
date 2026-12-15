import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { assertSafeOptions, isUnitOnly } from '@config/safety';

const REDACTING = './src/reporters/RedactingReporter.ts';

for (const { args, expected } of [
  { args: ['test', '--project=unit'], expected: true },
  { args: ['test', '--project', 'unit', '--grep', 'x'], expected: true },
  { args: ['test', 'tests/unit/a.spec.ts'], expected: true },
  { args: ['test', '--project', 'unit', 'other'], expected: false },
  { args: ['test', 'tests/unit', 'tests\\other\\a.spec.ts'], expected: false },
  { args: ['test'], expected: false },
]) {
  test(`isUnitOnly: ${args.join(' ')} is ${expected}`, () => {
    expect(isUnitOnly(args)).toBe(expected);
  });
}

test.describe('options that would expose credentials', () => {
  for (const { args = [], env = {} } of [
    { args: ['--reporter=html'] },
    { args: ['--reporter', 'html'] },
    { args: ['--reporter=html,' + REDACTING] },
    { args: ['--reporter=' + REDACTING, '--reporter=html'] },
    { args: ['--reporter=' + REDACTING, '--reporter', 'html'] },
    { args: ['--trace', 'on'] },
    { args: ['--trace=retain-on-failure'] },
    { env: { DEBUG: 'pw:api' } },
    { env: { DEBUG: 'other,pw:*' } },
    { env: { DEBUG: '*' } },
    { env: { DEBUG: 'pw*' } },
    { env: { DEBUG: 'a,*:api' } },
  ] as { args?: string[]; env?: Record<string, string> }[]) {
    test(`refuses ${[...args, JSON.stringify(env)].join(' ')}`, () => {
      expect(() => assertSafeOptions(args, env)).toThrow(/credentials/);
    });
  }

  for (const args of [[], ['--trace=off'], [`--reporter=${REDACTING},html`], ['--grep', '--x']]) {
    test(`accepts "${args.join(' ')}"`, () => {
      expect(() => assertSafeOptions(args, { DEBUG: 'app' })).not.toThrow();
    });
  }

  test('the real config applies the check', () => {
    const root = path.join(import.meta.dirname, '../..');
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      ['node_modules/@playwright/test/cli.js', 'test', '--list', '--reporter=html'],
      { cwd: root, encoding: 'utf8' },
    );
    expect(stdout + stderr).toContain('would replace the reporter that removes credentials');
    expect(status).not.toBe(0);
  });
});
