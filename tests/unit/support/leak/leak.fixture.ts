import { expect, SECRETS, test, widgets } from '../harness';

// Run by report-redaction.spec.ts, not directly. Each test makes Playwright report a credential.

test('query key in a step title', async ({ harness }) => {
  const params = { widgetId: 1, partId: 2 };
  expect((await harness().client.call(widgets, 'getPart', { params })).status()).toBe(200);
});

test('headers in a failed assertion', async ({ harness, server }) => {
  server.handler = (_, response) => void response.writeHead(500).end();
  await expect(await harness().client.call(widgets, 'listWidgets')).toBeOK();
});

test('headers in a connection error', async ({ harness, server }) => {
  server.handler = (_, response) => void response.destroy();
  expect((await harness().client.call(widgets, 'listWidgets')).status()).toBe(200);
});

test('secret in an attachment', async () => {
  await test.info().attach('note', { body: `seen ${SECRETS.SAMPLE_API_STANDARD_TOKEN}` });
  expect(true).toBe(true);
});
