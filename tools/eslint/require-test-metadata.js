/**
 * Every test must carry a type, technique and priority tag plus a requirement annotation.
 * Tags and annotations on enclosing test.describe blocks count.
 */
const TAG_GROUPS = {
  type: ['@smoke', '@functional', '@negative', '@contract', '@security', '@workflow', '@nfr'],
  technique: ['@EP', '@BVA', '@DT', '@ST', '@UC', '@EG'],
  priority: ['@P1', '@P2', '@P3'],
};
const TEST_MODIFIERS = new Set(['only', 'skip', 'fixme', 'fail']);

/** Returns the callee as a dotted name, e.g. "test.describe.serial". */
function calleeName(node) {
  if (node.type === 'Identifier') return node.name;
  if (node.type !== 'MemberExpression' || node.computed) return '';
  return `${calleeName(node.object)}.${node.property.name}`;
}

function isTest(node) {
  const [root, modifier, ...rest] = calleeName(node.callee).split('.');
  if (root !== 'test' || rest.length > 0) return false;
  if (modifier === undefined) return true;
  // test.skip(condition, reason) inside a test body is not a declaration.
  return TEST_MODIFIERS.has(modifier) && /Function/.test(node.arguments.at(-1)?.type ?? '');
}

const CASE_ID = /^TC-[A-Z0-9]{3,4}-[A-Z]?\d{2,} /;

/** The fixed text a title starts with, if it has any. */
function literalStart(node) {
  if (node?.type === 'Literal') return String(node.value);
  return node?.type === 'TemplateLiteral' && node.quasis[0].value.cooked
    ? node.quasis[0].value.cooked
    : undefined;
}

const isDescribe = (node) => /^test\.describe(\.|$)/.test(calleeName(node.callee));

function property(object, name) {
  return object.properties.find(
    (p) => p.type === 'Property' && (p.key.name ?? p.key.value) === name,
  )?.value;
}

const items = (node) => (node?.type === 'ArrayExpression' ? node.elements : node ? [node] : []);
const nonEmptyString = (node) =>
  node && (node.type !== 'Literal' || (typeof node.value === 'string' && node.value.trim() !== ''));

function readDetails(call) {
  const details = call.arguments[1];
  if (details?.type !== 'ObjectExpression') return { tags: [], hasRequirement: false };
  return {
    tags: items(property(details, 'tag')).map((node) => node?.value),
    hasRequirement: items(property(details, 'annotation')).some(
      (node) =>
        node?.type === 'ObjectExpression' &&
        property(node, 'type')?.value === 'requirement' &&
        nonEmptyString(property(node, 'description')),
    ),
  };
}

export default {
  meta: {
    type: 'problem',
    schema: [],
    messages: {
      title: 'Test title must start with its case ID, e.g. "TC-ABC-001 ".',
      tag: 'Test needs a {{group}} tag: one of {{options}}.',
      requirement: "Test needs a { type: 'requirement', description: '<id>' } annotation.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!isTest(node)) return;
        // Titles built from data rows cannot be checked here.
        const title = literalStart(node.arguments[0]);
        if (title !== undefined && !CASE_ID.test(title)) {
          context.report({ node, messageId: 'title' });
        }
        const describes = context.sourceCode
          .getAncestors(node)
          .filter((ancestor) => ancestor.type === 'CallExpression' && isDescribe(ancestor));
        const details = [node, ...describes].map(readDetails);
        const tags = details.flatMap((d) => d.tags);

        for (const [group, options] of Object.entries(TAG_GROUPS)) {
          if (!options.some((option) => tags.includes(option))) {
            context.report({
              node,
              messageId: 'tag',
              data: { group, options: options.join(' ') },
            });
          }
        }
        if (!details.some((d) => d.hasRequirement)) {
          context.report({ node, messageId: 'requirement' });
        }
      },
    };
  },
};
