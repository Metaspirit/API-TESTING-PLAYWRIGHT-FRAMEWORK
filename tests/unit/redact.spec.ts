import { expect, test } from '@playwright/test';
import { createLogger } from '@utils/logger';
import { REDACTED, Redactor } from '@utils/redact';

const LEAK = 'hunter2-leak';

test.describe('Redactor', () => {
  for (const { name, input } of [
    { name: 'JSON', input: `{"a":1,"password":"${LEAK}"}` },
    { name: 'nested JSON', input: `{"a":[{"user":{"access_token":"${LEAK}"}}]}` },
    { name: 'objects under a sensitive key', input: `{"credentials":{"x":["${LEAK}"]}}` },
    { name: 'JSON inside a JSON string', input: JSON.stringify({ a: `{"pwd":"${LEAK}"}` }) },
    { name: 'escaped JSON inside text', input: `got "{\\"password\\":\\"${LEAK}\\"}"` },
    { name: 'truncated JSON', input: `{"a":1,"password":"${LEAK}` },
    { name: 'escaped quotes in broken JSON', input: `{"password":"x\\"${LEAK}",` },
    { name: 'form data', input: `a=1&client_secret=${LEAK}&b=2` },
    { name: 'XML', input: `<r><apiKey type="x">${LEAK}</apiKey></r>` },
    { name: 'a Bearer token in text', input: `sent Bearer ${LEAK} to server` },
    { name: 'a header line', input: `x-api-key: ${LEAK}` },
    { name: 'a configured personal field', input: `{"E-mail":"${LEAK}"}` },
    { name: 'a configured field in text', input: `email=${LEAK}` },
  ]) {
    test(`redacts ${name}`, () => {
      const output = new Redactor(['email', 'e_mail']).text(input);
      expect(output).not.toContain(LEAK);
      expect(output).toContain(REDACTED);
    });
  }

  test('redacts headers whatever their case', () => {
    const redactor = new Redactor();
    expect(
      redactor.headers({ Authorization: LEAK, 'SET-COOKIE': LEAK, 'X-Api-Key': LEAK, accept: 'a' }),
    ).toEqual({
      Authorization: REDACTED,
      'SET-COOKIE': REDACTED,
      'X-Api-Key': REDACTED,
      accept: 'a',
    });
  });

  test('redacts query parameters but keeps the rest of the URL', () => {
    expect(new Redactor(['email']).url(`https://h/p?a=1&api_key=${LEAK}&email=${LEAK}`)).toBe(
      `https://h/p?a=1&api_key=${REDACTED}&email=${REDACTED}`,
    );
  });

  test('redacts registered secrets anywhere, raw, URL-encoded and JSON-escaped', () => {
    const redactor = new Redactor();
    const secret = 'p@ss "word"/1';
    redactor.addSecret(secret);
    const output = redactor.text(
      `raw ${secret} url ${encodeURIComponent(secret)} json ${JSON.stringify(secret)}`,
    );
    expect(output).toBe(`raw ${REDACTED} url ${REDACTED} json "${REDACTED}"`);
  });

  test('keeps JSON valid when redacting it as text, also a second time', () => {
    const redactor = new Redactor(['email']);
    const original = {
      headers: { authorization: 'Bearer abc', 'set-cookie': 'a=b' },
      email: 'a@b.c',
      body: '{"password":"x y","count":1}',
      status: 200,
    };
    const once = redactor.inline(JSON.stringify(original, null, 2));
    expect(JSON.parse(once)).toEqual({
      headers: { authorization: REDACTED, 'set-cookie': REDACTED },
      email: REDACTED,
      body: `{"password":"${REDACTED}","count":1}`,
      status: 200,
    });
    expect(redactor.inline(once)).toBe(once);
  });

  test('redacts secrets as encoded in query strings', () => {
    const redactor = new Redactor();
    const secret = "it's (a) secret!";
    redactor.addSecret(secret);
    const url = `https://h/p?${new URLSearchParams({ key: secret }).toString()}`;
    expect(redactor.url(url)).toBe(`https://h/p?key=${REDACTED}`);
  });

  test('does not round large integers', () => {
    const body = '{"id":9223372036854775807,"list":[-9223372036854775808],"small":1.5}';
    expect(new Redactor().text(body)).toBe(body);
  });

  test('leaves ordinary data readable', () => {
    const body = '{"id":7,"name":"Rex","status":"sold","total":1.5,"tags":[],"owner":null}';
    expect(new Redactor(['email']).text(body)).toBe(body);
  });

  test('logger redacts both message and details', () => {
    const lines: string[] = [];
    const logger = createLogger(new Redactor(), 'info', (line) => lines.push(line));
    logger.log('debug', 'below the level');
    logger.log('warn', `Bearer ${LEAK}`, { token: LEAK, attempt: 1 });
    expect(lines).toEqual([`[warn] Bearer ${REDACTED} {"token":"${REDACTED}","attempt":1}`]);
  });
});
