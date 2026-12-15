import { expect, test } from './support/storeTest';

test.use({ allowDestructive: false });

test.describe('where creating data is not allowed', () => {
  test(
    'seed explains which test data is missing',
    { tag: '@readonly' },
    async ({ seed, store }) => {
      await expect(seed('sample-api', 'widgets')).rejects.toThrow(
        'test-data/sample/sample-api/widgets.json must contain {"seedId"',
      );
      expect(store.requests).toHaveLength(0);
    },
  );

  test('the @readonly tag unlocks safe calls', { tag: '@readonly' }, async ({ resource }) => {
    await expect(await resource('sample-api', 'widgets').get('1')).toHaveStatus(404);
  });

  test('without the tag they are blocked', async ({ resource }) => {
    await expect(resource('sample-api', 'widgets').get('1')).rejects.toThrow('tagged @readonly');
  });

  for (const name of ['request', 'page', 'context'] as const) {
    test(
      `the built-in ${name} fixture is blocked`,
      { tag: '@readonly' },
      ({ request, page, context, store }) => {
        const fixtures = { request, page, context };
        expect(() => Reflect.get(fixtures[name], 'close') as unknown).toThrow(
          'is blocked in API tests',
        );
        expect(() => request.delete(store.url)).toThrow('No request was sent');
        expect(store.requests).toHaveLength(0);
      },
    );
  }
});
