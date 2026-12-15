import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import type { Environment } from '@config/env';
import { planRun } from '../../scripts/lib/ci';
import { findSecrets } from '../../scripts/lib/scan';
import { toCsv, toSummary, trace, type JsonReport } from '../../scripts/lib/traceability';
import { definition, environment } from './support/harness';

test.describe('pipeline plan', () => {
  const APIS = ['sample-api', 'other-api'];
  /** Builds a loader in which each environment has the given APIs. */
  const loader =
    (configured: Record<string, string[]>) =>
    (name: string): Environment => ({
      ...environment('https://example.com'),
      name,
      apis: Object.fromEntries(
        (configured[name] ?? []).map((api) => [api, { baseUrl: 'https://example.com' }]),
      ),
    });
  const all = loader({
    ...{ dev: APIS, sit: APIS, uat: ['sample-api'], preprod: APIS, prod: APIS },
  });

  test('pull requests run smoke and contract tests on dev, without nightly ones', () => {
    expect(planRun({ event: 'pull_request' }, APIS, all)).toEqual({
      envs: ['dev'],
      grep: '@smoke|@contract',
      grepInvert: '@nightly',
      notices: [],
      jobs: [{ env: 'dev', shard: 1, shards: 1, projects: 'sample-api other-api' }],
    });
  });

  test('nightly runs everything on sit and uat, sharded, with the APIs each one has', () => {
    const plan = planRun({ event: 'schedule' }, APIS, all);
    expect(plan).toMatchObject({ envs: ['sit', 'uat'], grep: '', grepInvert: '' });
    expect(plan.jobs).toHaveLength(8);
    expect(plan.jobs.at(-1)).toEqual({ env: 'uat', shard: 4, shards: 4, projects: 'sample-api' });
  });

  test('nightly says so when it falls back to dev', () => {
    const plan = planRun({ event: 'schedule' }, APIS, loader({ dev: APIS }));
    expect(plan.envs).toEqual(['dev']);
    expect(plan.notices.join()).toContain('sit.json: skipped');
    expect(plan.notices.join()).toContain('on dev instead');
  });

  test('release runs smoke on preprod, and fails if there is nothing to test', () => {
    expect(planRun({ event: 'release' }, APIS, all)).toMatchObject({
      envs: ['preprod'],
      grep: '@smoke',
    });
    expect(() => planRun({ event: 'release' }, APIS, loader({ dev: APIS }))).toThrow(
      'nothing to test',
    );
  });

  test('manual runs use the inputs, and smoke by default on prod', () => {
    const manual = { event: 'workflow_dispatch', env: 'prod', api: 'other-api' };
    expect(planRun(manual, APIS, all)).toMatchObject({
      grep: '@smoke',
      jobs: [{ env: 'prod', projects: 'other-api' }],
    });
    expect(planRun({ ...manual, env: 'dev', tags: '@P1|@EP' }, APIS, all).grep).toBe('@P1|@EP');
  });

  for (const { request, message } of [
    { request: { api: 'missing' }, message: 'Unknown API "missing"' },
    { request: { tags: '@smoke"; rm -rf /' }, message: 'Invalid TAGS' },
    { request: { event: 'push' }, message: 'No test suite' },
  ]) {
    test(`rejects ${JSON.stringify(request)}`, () => {
      expect(() => planRun({ event: 'workflow_dispatch', ...request }, APIS, all)).toThrow(message);
    });
  }
});

test.describe('traceability', () => {
  const spec = (
    title: string,
    status: 'expected' | 'unexpected' | 'skipped',
    annotations: { type: string; description: string }[],
  ) => ({
    title,
    file: 'tests/sample-api/widgets/widgets.smoke.spec.ts',
    tags: ['smoke', '@contract', '@EP', '@P1', '@widgets'],
    tests: [{ projectName: 'sample-api', status, annotations }],
  });
  const requirement = (description: string) => ({ type: 'requirement', description });
  const reportOf = (...specs: ReturnType<typeof spec>[]): JsonReport => ({
    config: { metadata: { environment: 'dev', runId: 'run1' } },
    suites: [{ suites: [{ specs }] }],
  });
  const APIS = { 'sample-api': definition };

  test('links requirements, tests, results and defects, and lists what is not tested', () => {
    const { rows, problems } = trace(
      reportOf(
        spec('TC-WID-001 first', 'expected', [requirement('SPEC:getWidget')]),
        spec('TC-WID-002 second, "quoted"', 'unexpected', [
          requirement('SPEC:getWidget'),
          requirement('SPEC:addWidget'),
          { type: 'issue', description: 'DEF-1' },
        ]),
      ),
      APIS,
    );

    expect(problems).toEqual([]);
    expect(rows.filter((row) => row.test)).toHaveLength(3);
    expect(rows).toContainEqual({
      ...{ requirement: 'SPEC:addWidget', api: 'sample-api', resource: 'widgets' },
      ...{ test: 'TC-WID-002', title: 'second, "quoted"', type: 'smoke contract' },
      ...{ technique: 'EP', priority: 'P1', result: 'failed', defects: 'DEF-1' },
      ...{ environment: 'dev', run: 'run1' },
    });
    const untested = rows.filter((row) => row.result === 'no test');
    expect(untested).toHaveLength(
      Object.keys(definition.collections['widgets']!.endpoints).length - 2,
    );
    expect(toCsv(rows)).toContain(',"second, ""quoted""",');
    expect(toSummary(rows)).toContain('| sample-api/widgets | 2 of 8 | 1 | 1 | 0 | 0 | 0 |');
  });

  test('skipped tests do not count as tested, and a failed startup check is reported', () => {
    const skipped = spec('TC-WID-001 a', 'expected', [requirement('SPEC:getWidget')]);
    const setup = spec('environment, credentials and health', 'unexpected', []);
    const { rows, setupFailures, problems } = trace(
      reportOf(
        { ...skipped, tests: skipped.tests.map((item) => ({ ...item, status: 'skipped' })) },
        {
          ...setup,
          tests: setup.tests.map((item) => ({ ...item, projectName: 'setup:sample-api' })),
        },
      ),
      APIS,
    );
    expect(toSummary(rows)).toContain('| sample-api/widgets | 0 of 8 | 0 | 0 | 0 | 1 | 0 |');
    expect(setupFailures).toEqual(['sample-api']);
    expect(problems).toEqual([]);
  });

  test('reports tests without an ID or requirement, and duplicate IDs', () => {
    const { problems } = trace(
      reportOf(
        spec('no id', 'expected', [requirement('X')]),
        spec('TC-WID-001 a', 'expected', []),
        spec('TC-WID-001 b', 'expected', [requirement('X')]),
      ),
      APIS,
    );
    expect(problems).toEqual([
      'No case ID: "no id"',
      'No requirement: "TC-WID-001 a"',
      'Duplicate case ID: TC-WID-001',
    ]);
  });

  test('cells cannot become spreadsheet formulas', () => {
    const { rows } = trace(
      reportOf(spec('TC-WID-001 a', 'expected', [requirement('=HYPERLINK("x")')])),
      APIS,
    );
    expect(toCsv(rows)).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

test('the report scan finds secrets in text, encoded, zipped and inside HTML reports', () => {
  const secret = 'p@ss word/123';
  const zip = zipSync({ 'data.json': strToU8(`{"x":"${secret}"}`) });
  const folder = test.info().outputPath('reports');
  mkdirSync(path.join(folder, 'deep'), { recursive: true });
  const write = (name: string, content: string | Uint8Array) =>
    writeFileSync(path.join(folder, name), content);
  write('clean.txt', 'nothing here');
  write('deep/plain.txt', `a ${secret} b`);
  write('encoded.txt', encodeURIComponent(secret));
  write('base64.txt', Buffer.from(secret).toString('base64'));
  write('blob.zip', zip);
  write('outer.zip', zipSync({ 'inner.zip': zip }));
  write('index.html', `"data:application/zip;base64,${Buffer.from(zip).toString('base64')}"`);

  const files = findSecrets([folder, 'does-not-exist'], { A_TOKEN: secret, B_TOKEN: 'abc' }).map(
    ({ file, variable }) => `${variable} ${path.relative(folder, file).replaceAll('\\', '/')}`,
  );

  expect(files.sort()).toEqual([
    'A_TOKEN base64.txt',
    'A_TOKEN blob.zip!data.json',
    'A_TOKEN deep/plain.txt',
    'A_TOKEN encoded.txt',
    'A_TOKEN index.html!data.json',
    'A_TOKEN outer.zip!inner.zip!data.json',
  ]);
});
