import path from 'node:path';
import { expect, test } from '@playwright/test';
import { SchemaRegistry } from '@schemas/registry';
import { camelCase, commonBasePath, kebabCase, resourceFromPath } from '../../scripts/lib/model';
import { Sandbox } from './support/Sandbox';

test('naming helpers', () => {
  expect(kebabCase('CoverPhotos')).toBe('cover-photos');
  expect(kebabCase('User Accounts (v2)')).toBe('user-accounts-v2');
  expect(camelCase('get_order-byID')).toBe('getOrderById');
  expect(camelCase('2fa')).toBe('_2fa');
  expect(resourceFromPath('/api/v1/{tenant}/orders/{id}')).toBe('orders');
  expect(commonBasePath(['/v1/a', '/v1/a/:id', '/v1/a/b'])).toBe('/v1/a');
  expect(commonBasePath(['/v1/ab', '/v1/a'])).toBe('/v1');
  expect(commonBasePath(['/:tenant/a'])).toBe('');
});

const OPENAPI = {
  openapi: '3.0.3',
  info: { title: 'Sample', version: '1' },
  servers: [{ url: 'https://api.example.com/v1' }],
  security: [{ key: [] }],
  paths: {
    '/nodes': {
      get: {
        responses: {
          200: {
            description: 'ok',
            content: {
              'application/json; v=1.0': {
                schema: { type: 'array', items: { $ref: '#/components/schemas/Node' } },
              },
            },
          },
          '4XX': { $ref: '#/components/responses/Problem' },
        },
      },
      post: {
        operationId: 'nodes_create',
        responses: { 201: { description: 'created' } },
      },
    },
    '/nodes/{node-id}': {
      get: {
        operationId: 'NodesGet',
        security: [],
        responses: {
          200: {
            description: 'ok',
            content: { 'application/json': { schema: { $ref: '#/components/schemas/Combined' } } },
          },
        },
      },
      delete: {
        operationId: 'nodesDelete',
        responses: {
          200: {
            description: 'one choice requires a write-only property',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: { secret: { type: 'string', writeOnly: true } },
                  anyOf: [{ required: ['secret'] }],
                },
              },
            },
          },
        },
      },
    },
  },
  components: {
    securitySchemes: { key: { type: 'apiKey', in: 'header', name: 'x-key' } },
    responses: {
      Problem: {
        description: 'problem',
        content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Error' } } },
      },
    },
    schemas: {
      Required: { type: 'object', required: ['name', 'secret'] },
      Combined: {
        allOf: [
          { $ref: '#/components/schemas/Required' },
          { type: 'object', properties: { secret: { type: 'string', writeOnly: true } } },
        ],
      },
      Error: { type: 'object', required: ['title'], properties: { title: { type: 'string' } } },
      Node: {
        type: 'object',
        required: ['id', 'secret'],
        properties: {
          id: { type: 'integer', minimum: 0, exclusiveMinimum: true },
          secret: { type: 'string', writeOnly: true },
          // A property named like a keyword must survive the conversion.
          example: { type: 'string', nullable: true },
          kind: { type: 'string', enum: ['a'], nullable: true },
          parent: { nullable: true, allOf: [{ $ref: '#/components/schemas/Node' }] },
        },
      },
    },
  },
};

test.describe('import-openapi', () => {
  const COLLECTION = 'collections/sample-api/nodes.collection.ts';

  test('creates collections, schemas, types, secret names and inventory', async () => {
    const sandbox = new Sandbox();
    sandbox.write('test-basis/sample-api/spec.json', OPENAPI);
    const { status, output } = await sandbox.run('import-openapi', ['--api', 'sample-api']);

    expect(output).toContain('GET /nodes: no operationId');
    expect(status).toBe(0);
    const collection = sandbox.read(COLLECTION);
    expect(collection).toContain("basePath: '/nodes'");
    expect(collection).toMatch(/getNodes: \{[^}]*responses: \[200, '4XX'\][^}]*action: 'list'/);
    expect(collection).toMatch(/nodesGet: \{[^}]*path: '\/:nodeId',\s*role: null/);
    expect(collection).toMatch(/nodesDelete: \{[^}]*destructive: true/);
    expect(sandbox.read('.env.example')).toBe('SAMPLE_API_STANDARD_API_KEY=\n');
    expect(sandbox.read('collections/index.ts')).toContain("'sample-api': sampleApi");
    expect(sandbox.read('src/types/sample-api.d.ts')).toContain('Node:');
    expect(sandbox.read('docs/api-inventory.md')).toContain('### sample-api/nodes (`NOD`)');
  });

  test('converts OpenAPI 3.0 schemas faithfully', async () => {
    const sandbox = new Sandbox();
    sandbox.write('test-basis/sample-api/spec.json', OPENAPI);
    expect((await sandbox.run('import-openapi', ['--api', 'sample-api'])).status).toBe(0);
    const schemas = new SchemaRegistry(path.join(sandbox.root, 'src/schemas'));
    const errors = (node: unknown) =>
      schemas.validate('sample-api.nodes.getNodes.200', [node]).map((error) => error.pointer);

    expect(errors({ id: 1, example: null, kind: null, parent: null })).toEqual([]);
    expect(errors({ id: 1, parent: { id: 2, parent: { id: 3 } } })).toEqual([]);
    expect(errors({ id: 0 })).toEqual(['/0/id']);
    expect(errors({ id: 1, secret: 'returned' })).toEqual(['/0/secret']);
    // "secret" is required by one part of the allOf and write-only in another.
    const combined = (node: unknown) => schemas.validate('sample-api.nodes.nodesGet.200', node);
    expect(combined({ name: 'n' })).toEqual([]);
    expect(combined({ name: 'n', secret: 'returned' })).toHaveLength(1);
    expect(combined({})).toHaveLength(1);
    expect(schemas.validate('sample-api.nodes.nodesDelete.200', { name: 'n' })).toEqual([]);
    expect(errors({ id: 1, example: 5 })).toEqual(['/0/example']);
    expect(errors({ id: 1, parent: { id: 0 } })).toContain('/0/parent/id');
    expect(schemas.validate('sample-api.nodes.getNodes.4XX', {})).toHaveLength(1);
  });

  test('recognises writeOnly beside a reference in OpenAPI 3.1', async () => {
    const sandbox = new Sandbox();
    const properties = { secret: { $ref: '#/components/schemas/Text', writeOnly: true } };
    const schema = { type: 'object', required: ['secret'], properties };
    sandbox.write('test-basis/sample-api/spec.json', {
      openapi: '3.1.0',
      info: OPENAPI.info,
      paths: {
        '/nodes': {
          get: {
            operationId: 'getNode',
            responses: { 200: { description: 'ok', content: { 'application/json': { schema } } } },
          },
        },
      },
      components: { schemas: { Text: { type: 'string' } } },
    });
    expect((await sandbox.run('import-openapi', ['--api', 'sample-api'])).status).toBe(0);
    const schemas = new SchemaRegistry(path.join(sandbox.root, 'src/schemas'));
    expect(schemas.validate('sample-api.nodes.getNode.200', {})).toEqual([]);
    expect(schemas.validate('sample-api.nodes.getNode.200', { secret: 'x' })).toHaveLength(1);
  });

  test('keeps hand edits and reports what changed in the spec', async () => {
    const sandbox = new Sandbox();
    sandbox.write('test-basis/sample-api/spec.json', OPENAPI);
    await sandbox.run('import-openapi', ['--api', 'sample-api']);
    sandbox.edit(
      COLLECTION,
      "role: 'standard',\n      idempotent: false",
      "role: 'admin',\n      idempotent: true",
    );
    sandbox.edit('docs/api-inventory.md', '# API Inventory', '# API Inventory\n\nMy note');

    const changed = structuredClone(OPENAPI) as { paths: Record<string, Record<string, unknown>> };
    delete changed.paths['/nodes/{node-id}']!['delete'];
    changed.paths['/nodes']!['post'] = {
      operationId: 'nodes_create',
      responses: { 201: { description: 'created' }, 409: { description: 'conflict' } },
    };
    sandbox.write('test-basis/sample-api/spec.json', changed);
    const { output } = await sandbox.run('import-openapi', ['--api', 'sample-api']);

    expect(output).toContain('- nodesDelete (DELETE /nodes/:nodeId)');
    expect(output).toContain('~ nodesCreate.responses: [201] -> [201,409]');
    expect(sandbox.read(COLLECTION)).toMatch(
      /nodesCreate: \{[^}]*role: 'admin',\s*idempotent: true/,
    );
    expect(sandbox.read('docs/api-inventory.md')).toContain('My note');
  });

  test('accepts Swagger 2.0 in YAML', async () => {
    const sandbox = new Sandbox();
    sandbox.write(
      'test-basis/old-api/swagger.yaml',
      [
        'swagger: "2.0"',
        'info: { title: Old, version: "1" }',
        'host: example.com',
        'basePath: /v2',
        'schemes: [https]',
        'produces: [application/json]',
        'securityDefinitions: { login: { type: basic } }',
        'definitions: { Item: { type: object, required: [id], properties: { id: { type: integer } } } }',
        'paths:',
        '  /items/{id}:',
        '    get:',
        '      operationId: getItem',
        '      tags: [Stock Items]',
        '      security: [{ login: [] }]',
        '      parameters: [{ name: id, in: path, required: true, type: integer }]',
        '      responses: { 200: { description: ok, schema: { $ref: "#/definitions/Item" } } }',
      ].join('\n'),
    );
    const { status, output } = await sandbox.run('import-openapi', ['--api', 'old-api']);

    expect(output).toContain('+ getItem (GET /items/:id)');
    expect(status).toBe(0);
    expect(sandbox.exists('collections/old-api/stock-items.collection.ts')).toBe(true);
    expect(sandbox.read('.env.example')).toContain('OLD_API_STANDARD_USERNAME=');
    const schemas = new SchemaRegistry(path.join(sandbox.root, 'src/schemas'));
    expect(schemas.validate('old-api.stock-items.getItem.200', {})).toHaveLength(1);
  });

  for (const { name, files, args, message } of [
    { name: 'a missing folder', files: {}, args: ['--api', 'nope'], message: 'Folder not found' },
    {
      name: 'an invalid spec',
      files: { 'a.json': { openapi: '3.0.0', paths: { '/x': { get: {} } } } },
      args: ['--api', 'sample-api'],
      message: 'info',
    },
    {
      name: 'two specs',
      files: { 'a.json': OPENAPI, 'b.json': OPENAPI },
      args: ['--api', 'sample-api'],
      message: 'choose one with --spec',
    },
    {
      name: 'an unknown resource',
      files: { 'a.json': OPENAPI },
      args: ['--api', 'sample-api', '--resource', 'other'],
      message: 'Available: nodes',
    },
  ]) {
    test(`fails clearly for ${name}`, async () => {
      const sandbox = new Sandbox();
      for (const [file, content] of Object.entries(files)) {
        sandbox.write(`test-basis/sample-api/${file}`, content);
      }
      const { status, output } = await sandbox.run('import-openapi', args);
      expect(output).toContain(message);
      expect(status).toBe(1);
      expect(sandbox.exists('collections')).toBe(false);
    });
  }
});

test.describe('import-postman', () => {
  const POSTMAN = {
    info: {
      name: 'Sample',
      schema: 'https://schema.getpostman.com/json/collection/v2.1.0/collection.json',
    },
    auth: { type: 'bearer', bearer: [{ key: 'token', value: 'real-token-leak' }] },
    item: [
      {
        name: 'Items',
        item: [
          {
            name: 'Get item',
            request: { method: 'GET', url: { raw: '{{baseUrl}}/v1/items/{{itemId}}?full=1' } },
            response: [{ code: 200 }],
            event: [
              {
                listen: 'test',
                script: { exec: ['pm.test("status is 200", () => {', '  // ...', '});'] },
              },
            ],
          },
          {
            name: 'Get item - missing',
            request: { method: 'GET', url: { raw: '{{baseUrl}}/v1/items/999' } },
            response: [{ code: 404 }],
          },
          {
            name: 'Create item',
            request: { method: 'POST', url: '{{baseUrl}}/v1/items', auth: { type: 'noauth' } },
          },
        ],
      },
    ],
  };

  function sandboxWithPostman(): Sandbox {
    const sandbox = new Sandbox();
    sandbox.write('test-basis/sample-api/s.postman_collection.json', POSTMAN);
    sandbox.write('test-basis/sample-api/uat.postman_environment.json', {
      name: 'Sample UAT',
      values: [
        { key: 'baseUrl', value: 'https://uat.example.com/', enabled: true },
        { key: 'clientSecret', value: 'environment-leak', type: 'secret' },
        { key: 'region', value: 'region-value' },
      ],
    });
    sandbox.write('config/environments/uat.json', { name: 'uat', apis: {} });
    return sandbox;
  }

  test('creates collections and maps environments without copying secrets', async () => {
    const sandbox = sandboxWithPostman();
    const { status, output } = await sandbox.run('import-postman', ['--api', 'sample-api']);

    expect(output).toContain('createItem: no saved example');
    expect(status).toBe(0);
    const collection = sandbox.read('collections/sample-api/items.collection.ts');
    expect(collection).toContain("basePath: '/v1/items'");
    expect(collection).toMatch(/getItem: \{[^}]*path: '\/:itemId'[^}]*responses: \[200, 404\]/);
    expect(collection).toMatch(/createItem: \{[^}]*role: null[^}]*responses: \[\]/);
    expect(sandbox.json('config/environments/uat.json')).toEqual({
      name: 'uat',
      apis: { 'sample-api': { baseUrl: 'https://uat.example.com' } },
    });
    const report = sandbox.read('docs/postman-migration-sample-api.md');
    expect(report).toContain('status is 200');
    expect(report).toContain('`clientSecret` (secret)');
    expect(sandbox.read('.env.example')).toBe('SAMPLE_API_STANDARD_TOKEN=\n');
    for (const value of ['real-token-leak', 'environment-leak', 'region-value']) {
      expect(sandbox.allText() + output).not.toContain(value);
    }
  });

  test('only adds to collections that came from an OpenAPI spec', async () => {
    const sandbox = sandboxWithPostman();
    sandbox.write('test-basis/sample-api/spec.json', {
      ...OPENAPI,
      paths: {
        '/v1/items/{id}': {
          get: { operationId: 'readItem', responses: { 200: { description: 'ok' } } },
          patch: { operationId: 'patchItem', responses: { 200: { description: 'ok' } } },
        },
      },
    });
    await sandbox.run('import-openapi', ['--api', 'sample-api']);
    const { status } = await sandbox.run('import-postman', ['--api', 'sample-api']);

    expect(status).toBe(0);
    const collection = sandbox.read('collections/sample-api/items.collection.ts');
    const keys = [...collection.matchAll(/^ {4}(\w+): \{/gm)].map((match) => match[1]);
    expect(keys).toEqual(['readItem', 'patchItem', 'createItem']);
    expect(sandbox.read('collections/sample-api/index.ts')).toContain("name: 'x-key'");
  });
});
