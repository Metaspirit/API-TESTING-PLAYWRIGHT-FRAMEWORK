import { environment, expect, test } from './support/harness';
import { Sandbox } from './support/Sandbox';

const ok = { 200: { description: 'ok' } };
const SPEC = {
  openapi: '3.0.3',
  info: { title: 'Sample', version: '1' },
  paths: {
    '/parts': {
      get: { operationId: 'listParts', responses: ok },
      post: {
        operationId: 'addPart',
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                required: ['name', 'weight', 'owner'],
                properties: {
                  id: { type: 'integer', readOnly: true },
                  name: { type: 'string', minLength: 1, maxLength: 40 },
                  weight: { type: 'integer', minimum: 0, exclusiveMinimum: true, maximum: 10 },
                  owner: {
                    type: 'object',
                    required: ['mail'],
                    properties: { mail: { type: 'string', format: 'email' } },
                  },
                  grade: { type: 'string', enum: ['A', null], nullable: true },
                },
              },
            },
          },
        },
        responses: ok,
      },
    },
    '/parts/{id}': {
      get: { operationId: 'getPart', responses: ok },
      delete: { operationId: 'deletePart', responses: ok },
    },
  },
};
const BUILDER = 'src/builders/sample-api/parts.builder.ts';
const ARGS = ['--api', 'sample-api', '--resource', 'parts'];

async function importedSandbox(): Promise<Sandbox> {
  const sandbox = new Sandbox();
  sandbox.write('test-basis/sample-api/spec.json', SPEC);
  const { output, status } = await sandbox.run('import-openapi', ['--api', 'sample-api']);
  expect(output).toContain('addPart');
  expect(status).toBe(0);
  return sandbox;
}

test('scaffold drafts a builder and spec files from the contract, and never overwrites', async () => {
  const sandbox = await importedSandbox();
  expect((await sandbox.run('scaffold-resource', ARGS)).status).toBe(0);

  const builder = sandbox.read(BUILDER);
  expect(builder).toContain('class PartsBuilder extends BaseBuilder<Payload>');
  expect(builder).toContain("paths['/parts']['post']['requestBody']");
  expect(builder).toContain("name: { type: 'string', required: true, min: 1, max: 40 }");
  expect(builder).toContain("weight: { type: 'integer', required: true, min: 1, max: 10 }");
  expect(builder).toContain("grade: { type: 'string', nullable: true, enum: ['A'] }");
  expect(builder).toMatch(/owner: \{\s*mail: `\$\{this\.unique\(\)\}@/);
  // Read-only fields are not sent, and optional ones are left out of valid().
  expect(builder).not.toContain('id:');
  expect(builder).not.toContain('grade: this.');
  for (const category of [
    'smoke',
    'functional',
    'negative',
    'contract',
    'security',
    'workflow',
    'nfr',
  ]) {
    expect(sandbox.exists(`tests/sample-api/parts/parts.${category}.spec.ts`)).toBe(true);
  }

  sandbox.write(BUILDER, '// mine');
  const { output } = await sandbox.run('scaffold-resource', ARGS);
  expect(output).toContain(`kept    ${BUILDER}`);
  expect(sandbox.read(BUILDER)).toBe('// mine');
});

test('scaffold needs an imported API and a known resource', async () => {
  const sandbox = new Sandbox();
  sandbox.write('test-basis/sample-api/spec.json', SPEC);
  expect((await sandbox.run('scaffold-resource', ARGS)).output).toContain('Import the API first');
  const imported = await importedSandbox();
  const { output, status } = await imported.run('scaffold-resource', [
    '--api',
    'sample-api',
    '--resource',
    'other',
  ]);
  expect(output).toContain('Available: parts');
  expect(status).toBe(1);
});

test.describe('sweep-orphans', () => {
  const runId = (hoursAgo: number) =>
    `qarun-${(Date.now() - hoursAgo * 3_600_000).toString(36).padStart(8, '0')}-ab12`;

  test('deletes only old records of test runs, and only when told to', async ({ server }) => {
    const records = [
      { id: 1, name: `${runId(5)}-x` },
      { id: 2, name: `${runId(0)}-x` },
      { id: 3, name: 'a real record' },
      { id: 5, name: 'qa-customer-data' },
      { id: 6, name: 'qarun-database-dead' },
      { id: 4, owner: { mail: `${runId(30)}@example.com` } },
    ];
    server.handler = (_, response) => {
      response.setHeader('content-type', 'application/json');
      response.end(JSON.stringify(records));
    };
    const sandbox = await importedSandbox();
    await sandbox.run('scaffold-resource', ARGS);
    sandbox.write('config/environments/sample.json', environment(server.url));
    const deleted = () =>
      server.requests.filter(({ method }) => method === 'DELETE').map(({ url }) => url);

    const preview = await sandbox.run('sweep-orphans', ARGS, { ENV: 'sample' });
    expect(preview.output).toContain('2 leftover(s)');
    expect(preview.output).toContain(
      `would delete 1 (created by ${records[0]?.name?.slice(0, -2)})`,
    );
    expect(preview.output).toContain('Nothing was deleted');
    expect(deleted()).toEqual([]);

    const sweep = await sandbox.run('sweep-orphans', [...ARGS, '--delete'], { ENV: 'sample' });
    expect(sweep.status).toBe(0);
    expect(deleted()).toEqual(['/v1/parts/1', '/v1/parts/4']);
  });

  test('refuses an empty age, which would include running tests', async () => {
    const sandbox = await importedSandbox();
    const { output, status } = await sandbox.run('sweep-orphans', [
      ...ARGS,
      '--older-than-hours',
      '',
    ]);
    expect(output).toContain('Usage:');
    expect(status).toBe(1);
  });

  test('refuses environments that do not allow deleting', async ({ server }) => {
    const sandbox = await importedSandbox();
    sandbox.write('config/environments/sample.json', environment(server.url, false));
    const { output, status } = await sandbox.run('sweep-orphans', [...ARGS, '--delete'], {
      ENV: 'sample',
    });
    expect(output).toContain('does not allow deleting data');
    expect(status).toBe(1);
    expect(server.requests).toHaveLength(0);
  });
});
