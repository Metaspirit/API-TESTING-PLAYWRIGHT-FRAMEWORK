import { SECRETS } from './support/harness';
import { expect, test } from './support/storeTest';

// Each group shares one worker, and so one store, with the tests that inspect it afterwards.
test.describe.serial('cleanup', () => {
  test('seed creates a record tagged with the run ID', async ({ seed, resource, store, runId }) => {
    const id = await seed('sample-api', 'widgets', { with: { size: 5 } });

    expect(store.records.get(String(id))).toEqual({
      name: expect.stringContaining(`${runId}-`),
      size: 5,
    });
    await expect(await resource('sample-api', 'widgets').get(id)).toHaveStatus(200);
  });

  test('the seeded record was removed afterwards', ({ store }) => {
    expect(store.records.size).toBe(0);
  });

  test.fail('a failing test that created two records', async ({ seed }) => {
    await seed('sample-api', 'widgets');
    await seed('sample-api', 'widgets');
    expect('this test').toBe('failing on purpose');
  });

  test('is cleaned up too, newest record first', ({ store }) => {
    expect(store.records.size).toBe(0);
    const deleted = store.requests.filter(({ method }) => method === 'DELETE').slice(-2);
    expect(deleted.map(({ url }) => url)).toEqual(['/widgets/2', '/widgets/1']);
  });
});

test.describe.serial('seed with an ID chosen by the test', () => {
  const options = { with: { id: 'own-1' } };

  test('fails when the response is lost', async ({ seed, store }) => {
    store.createMode = 'lost-response';
    await expect(seed('sample-api', 'widgets', options)).rejects.toThrow('failed after 1 attempt');
    expect(store.records.has('own-1')).toBe(true);
  });

  test('but the stored record was still removed', ({ store }) => {
    expect(store.records.has('own-1')).toBe(false);
  });

  for (const { name, mode } of [
    { name: 'assigns its own ID', mode: 'normal' },
    { name: 'ignored the ID and its response was lost', mode: 'ignored-id-lost-response' },
  ] as const) {
    test(`seeds while another record has that ID, and the API ${name}`, async ({ seed, store }) => {
      store.createMode = mode;
      store.records.set('own-1', 'belongs to someone else');
      const created = await seed('sample-api', 'widgets', options).catch(() => 'lost');
      expect(created).toBe(mode === 'normal' ? '2' : 'lost');
    });

    test(`leaves the other record alone when the API ${name}`, ({ store }) => {
      expect([...store.records]).toEqual([['own-1', 'belongs to someone else']]);
      store.records.clear();
    });
  }

  test('fails when the ID is already taken', async ({ seed, store }) => {
    store.createMode = 'conflict';
    store.records.set('own-1', 'belongs to someone else');
    await expect(seed('sample-api', 'widgets', options)).rejects.toThrow('status 409');
  });

  test('and leaves the existing record alone', ({ store }) => {
    expect(store.records.get('own-1')).toBe('belongs to someone else');
    store.records.clear();
    store.createMode = 'normal';
  });
});

test('Cleanup runs every action and reports failures', async ({ cleanup, resource, store }) => {
  const widgets = resource('sample-api', 'widgets');
  const order: number[] = [];
  store.deleteStatus = 500;
  cleanup.register(() => widgets.remove('x'));
  cleanup.register(() => Promise.reject(new Error('broken')));
  cleanup.register(() => Promise.resolve(void order.push(1)));

  expect(await cleanup.run()).toEqual(['broken', 'teardown returned status 500']);
  expect(order).toEqual([1]);

  store.deleteStatus = 404;
  cleanup.register(() => widgets.remove('already-gone'));
  expect(await cleanup.run()).toEqual([]);
  store.deleteStatus = 204;
});

test('requests carry the run and test ID, and the chosen role', async ({
  resource,
  store,
  runId,
}) => {
  await resource('sample-api', 'widgets', 'admin').get('1');

  expect(store.requests.at(-1)?.headers).toMatchObject({
    'x-correlation-id': `${runId}-${test.info().testId}`,
    authorization: `Bearer ${SECRETS.SAMPLE_API_ADMIN_TOKEN}`,
  });
});

test('polling waits for an asynchronous result', async ({ polling }) => {
  let calls = 0;
  await expect.poll(() => (calls += 1), polling).toBe(3);
});
