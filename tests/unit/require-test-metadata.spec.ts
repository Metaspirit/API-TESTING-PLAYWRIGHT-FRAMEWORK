import { expect, test } from '@playwright/test';
import { Linter } from 'eslint';
import rule from '../../tools/eslint/require-test-metadata.js';

function lint(code: string): (string | undefined)[] {
  const config = {
    plugins: { framework: { rules: { metadata: rule } } },
    rules: { 'framework/metadata': 'error' },
  } as unknown as Linter.Config;
  return new Linter().verify(code, config).map((message) => message.messageId ?? message.message);
}

const ANNOTATION = "annotation: [{ type: 'requirement', description: 'REQ-1' }]";

test.describe('require-test-metadata lint rule', () => {
  for (const { name, code, expected } of [
    {
      name: 'accepts a fully tagged test',
      code: `test('TC-ABC-001 a', { tag: ['@smoke', '@EP', '@P1'], ${ANNOTATION} }, () => {});`,
      expected: [],
    },
    {
      name: 'accepts metadata inherited from describe blocks',
      code: `test.describe('d', { tag: '@contract' }, () => {
        test.describe.serial('e', { ${ANNOTATION} }, () => {
          test('TC-ABC-001 a', { tag: ['@EP', '@P2'] }, () => {});
        });
      });`,
      expected: [],
    },
    {
      name: 'ignores hooks, steps and conditional skips',
      code: `test.beforeEach(() => {}); test.step('s', () => {}); test.skip(true, 'reason');`,
      expected: [],
    },
    {
      name: 'rejects a test without details',
      code: `test('TC-ABC-001 a', () => {});`,
      expected: ['tag', 'tag', 'tag', 'requirement'],
    },
    {
      name: 'rejects a title without a case ID',
      code: `test('a', { tag: ['@smoke', '@EP', '@P1'], ${ANNOTATION} }, () => {});`,
      expected: ['title'],
    },
    {
      name: 'rejects a missing priority tag',
      code: `test('TC-ABC-001 a', { tag: ['@smoke', '@EP'], ${ANNOTATION} }, () => {});`,
      expected: ['tag'],
    },
    {
      name: 'rejects an empty requirement',
      code: `test('TC-ABC-001 a', { tag: ['@smoke', '@EP', '@P1'], annotation: { type: 'requirement', description: '' } }, () => {});`,
      expected: ['requirement'],
    },
    {
      name: 'checks declared skipped and failing tests too',
      code: `test.skip('TC-ABC-001 a', () => {}); test.fail('TC-ABC-002 b', () => {});`,
      expected: ['tag', 'tag', 'tag', 'requirement', 'tag', 'tag', 'tag', 'requirement'],
    },
  ]) {
    test(name, () => {
      expect(lint(code)).toEqual(expected);
    });
  }
});
