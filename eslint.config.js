import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import playwright from 'eslint-plugin-playwright';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';
import requireTestMetadata from './tools/eslint/require-test-metadata.js';

const URL_MESSAGE = 'No hardcoded URLs in tests. Use a collection endpoint or environment config.';

export default defineConfig(
  globalIgnores([
    'playwright-report/',
    'test-results/',
    'reports/',
    'blob-report/',
    'all-blob-reports/',
    'src/types/*.d.ts',
  ]),
  js.configs.recommended,
  {
    files: ['**/*.ts'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    files: ['src/fixtures/**/*.ts'],
    // Playwright requires the first argument of a fixture to be a destructuring pattern.
    rules: { 'no-empty-pattern': ['error', { allowObjectPatternsAsParameters: true }] },
  },
  {
    files: ['tests/**/*.ts'],
    extends: [playwright.configs['flat/recommended']],
    rules: {
      'playwright/no-focused-test': 'error',
      'playwright/no-wait-for-timeout': 'error',
      'playwright/no-conditional-expect': 'error',
      'playwright/expect-expect': 'error',
      // Needed to register cleanup when a request that should fail creates data.
      'playwright/no-conditional-in-test': 'off',
    },
  },
  {
    files: ['tests/**/*.ts'],
    ignores: ['tests/unit/**', 'tests/setup/**'],
    plugins: { framework: { rules: { 'require-test-metadata': requireTestMetadata } } },
    rules: {
      'framework/require-test-metadata': 'error',
      // Console output reaches some reporters before it can be redacted.
      'no-console': 'error',
      'no-restricted-syntax': [
        'error',
        {
          selector: "MemberExpression[property.name='toBeOK']",
          message: 'toBeOK() prints request headers, credentials included. Use toHaveStatus().',
        },
        { selector: 'Literal[value=/https?:\\u002F\\u002F/i]', message: URL_MESSAGE },
        { selector: 'TemplateElement[value.raw=/https?:\\u002F\\u002F/i]', message: URL_MESSAGE },
        {
          selector: 'TryStatement[handler] > .block CallExpression[callee.name="expect"]',
          message: 'catch would hide a failed assertion. Use expect(...).rejects or toThrow.',
        },
        {
          selector: 'CallExpression[callee.name="expect"][arguments.0.type="Literal"]',
          message: 'This assertion always has the same result.',
        },
        {
          selector:
            ':function > ObjectPattern > Property[key.name=/^(request|playwright|session|page|context|browser)$/]',
          message: 'This fixture bypasses the production guard. Use resource or api.',
        },
        {
          selector:
            "MemberExpression[property.name='fetch'], MemberExpression[property.value='fetch']",
          message: 'Use resource or api, which enforce the production guard.',
        },
        { selector: 'ImportExpression', message: 'Use a normal import, which lint can check.' },
        {
          selector: "MemberExpression[object.name='process'][property.name='env']",
          message: 'Tests must not read process.env. Use the fixtures.',
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'fetch', message: 'Use resource or api, which enforce the production guard.' },
      ],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex:
                '^(node:)?(https?|http2|net|tls|child_process)$|^(undici|axios|got|node-fetch)$|^playwright(-core)?($|/)',
              message: 'Use resource or api, which enforce the production guard.',
            },
          ],
          paths: [
            { name: '@playwright/test', message: 'Import test/expect from @fixtures/api.fixture.' },
          ],
        },
      ],
    },
  },
  prettier,
);
