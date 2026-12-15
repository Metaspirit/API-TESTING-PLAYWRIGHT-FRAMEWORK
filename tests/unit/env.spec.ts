import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { getApiConfig, loadEnvironment } from '@config/env';
import { apiProjects } from '@config/projects';

const ENV_DIR = path.join(import.meta.dirname, '../../config/environments');

type Json = Record<string, unknown>;

function validEnvironment(overrides: Json = {}): Json {
  return {
    name: 'sample',
    apis: { 'sample-api': { baseUrl: 'https://api.example.com/v1' } },
    timeoutMs: { request: 1000, test: 5000, async: 2000 },
    pollIntervalsMs: [100],
    slaMs: {},
    capabilities: {
      allowDestructive: false,
      allowSecurityProbes: false,
      allowRateLimitTests: false,
    },
    redactFields: [],
    defaultHeaders: {},
    ...overrides,
  };
}

function writeEnvironment(content: Json | string, name = 'sample'): string {
  const directory = test.info().outputPath('environments');
  mkdirSync(directory, { recursive: true });
  const text = typeof content === 'string' ? content : JSON.stringify(content);
  writeFileSync(path.join(directory, `${name}.json`), text);
  return directory;
}

test.describe('repository environment files', () => {
  for (const name of readdirSync(ENV_DIR).map((file) => path.basename(file, '.json'))) {
    test(`${name}.json is valid`, () => {
      expect(loadEnvironment(name).name).toBe(name);
    });
  }

  test('all five required environments exist', () => {
    expect(readdirSync(ENV_DIR).sort()).toEqual(
      ['dev', 'preprod', 'prod', 'sit', 'uat'].map((name) => `${name}.json`),
    );
  });
});

test.describe('environment validation', () => {
  test('accepts a valid file', () => {
    expect(loadEnvironment('sample', writeEnvironment(validEnvironment()))).toEqual(
      validEnvironment(),
    );
  });

  test('rejects an unknown environment and lists the available ones', () => {
    const directory = writeEnvironment(validEnvironment());
    expect(() => loadEnvironment('missing', directory)).toThrow(
      'Unknown ENV "missing". Available: sample',
    );
  });

  test('rejects a path as the environment name', () => {
    const directory = writeEnvironment(validEnvironment());
    expect(() => loadEnvironment('../environments/sample', directory)).toThrow('Unknown ENV');
  });

  test('rejects malformed JSON', () => {
    expect(() => loadEnvironment('sample', writeEnvironment('{ bad'))).toThrow('not valid JSON');
  });

  test('rejects a name that does not match the file', () => {
    const directory = writeEnvironment(validEnvironment({ name: 'other' }));
    expect(() => loadEnvironment('sample', directory)).toThrow('must be "sample"');
  });

  const invalidFields: { field: string; overrides: Json }[] = [
    { field: 'timeoutMs', overrides: { timeoutMs: undefined } },
    { field: 'unexpected', overrides: { unexpected: true } },
    { field: 'apis.a.baseUrl', overrides: { apis: { a: { baseUrl: 'not a url' } } } },
    { field: 'apis.a.baseUrl', overrides: { apis: { a: { baseUrl: 'ftp://example.com' } } } },
    { field: 'apis.a.baseUrl', overrides: { apis: { a: { baseUrl: 'https://example.com/' } } } },
    { field: 'apis.a.baseUrl', overrides: { apis: { a: { baseUrl: 'https://u:p@example.com' } } } },
    { field: 'apis.Bad Name', overrides: { apis: { 'Bad Name': { baseUrl: 'https://a.com' } } } },
    {
      field: 'defaultHeaders.Authorization',
      overrides: { defaultHeaders: { Authorization: 'x' } },
    },
    { field: 'defaultHeaders.X-Api-Key', overrides: { defaultHeaders: { 'X-Api-Key': 'x' } } },
  ];
  for (const [index, { field, overrides }] of invalidFields.entries()) {
    test(`names the offending field: ${field} (${index + 1})`, () => {
      const directory = writeEnvironment(validEnvironment(overrides));
      expect(() => loadEnvironment('sample', directory)).toThrow(field);
    });
  }

  for (const capability of ['allowDestructive', 'allowSecurityProbes', 'allowRateLimitTests']) {
    test(`prod can never enable ${capability}`, () => {
      const prod = JSON.parse(readFileSync(path.join(ENV_DIR, 'prod.json'), 'utf8')) as {
        capabilities: Json;
      };
      prod.capabilities[capability] = true;
      const directory = writeEnvironment(prod, 'prod');
      expect(() => loadEnvironment('prod', directory)).toThrow(
        `capabilities.${capability}: must be false in "prod"`,
      );
    });
  }
});

test('a loaded environment cannot be changed by a test', () => {
  const env = loadEnvironment('prod');
  expect(() => (env.capabilities.allowDestructive = true)).toThrow(TypeError);
  expect(env.capabilities.allowDestructive).toBe(false);
});

test.describe('API lookup and projects', () => {
  test('returns the configured API', () => {
    const env = loadEnvironment('sample', writeEnvironment(validEnvironment()));
    expect(getApiConfig(env, 'sample-api').baseUrl).toBe('https://api.example.com/v1');
  });

  test('explains how to configure a missing API', () => {
    const env = loadEnvironment('sample', writeEnvironment(validEnvironment()));
    expect(() => getApiConfig(env, 'other-api')).toThrow(
      'Add apis.other-api.baseUrl to config/environments/sample.json',
    );
  });

  for (const { allowDestructive, title, included } of [
    { allowDestructive: false, title: 'reads @smoke @readonly', included: true },
    { allowDestructive: false, title: 'writes @smoke', included: false },
    { allowDestructive: false, title: 'writes @readonly-ish', included: false },
    { allowDestructive: true, title: 'writes @smoke', included: true },
  ]) {
    test(`allowDestructive=${allowDestructive}: "${title}" included=${included}`, () => {
      const root = test.info().outputPath('root');
      mkdirSync(path.join(root, 'collections', 'sample-api'), { recursive: true });
      const loaded = loadEnvironment('sample', writeEnvironment(validEnvironment()));
      const env = structuredClone(loaded);
      env.capabilities.allowDestructive = allowDestructive;

      const project = apiProjects(env, root).find(({ name }) => name === 'sample-api');

      expect(project?.name).toBe('sample-api');
      expect(((project?.grep as RegExp | undefined) ?? /.*/).test(title)).toBe(included);
    });
  }
});
