import type { APIResponse } from '@playwright/test';
import { expect, test } from '@playwright/test';
import { BaseBuilder, faker, type Boundary, type InvalidClass } from '@builders/BaseBuilder';
import { walkPages } from '@utils/pagination';
import { findRunId, idempotencyKey, runContext, seedForTest } from '@utils/run';

interface Payload {
  name: string;
  code: string;
  size?: number;
  count?: number;
  kind?: string;
  tags?: string[];
  note?: string | null;
}

class SampleBuilder extends BaseBuilder<Payload> {
  protected readonly rules = {
    name: { type: 'string', required: true, min: 3, max: 50 },
    code: { type: 'string', required: true, format: 'uuid', max: 36 },
    size: { type: 'number', min: 0, max: 9.5 },
    count: { type: 'integer', format: 'int32', min: 1 },
    kind: { type: 'string', enum: ['a', 'b'] },
    tags: { type: 'array', min: 1, max: 3 },
    note: { type: 'string', nullable: true },
  } as const;

  valid(): this {
    return this.set({ name: this.unique(50), code: this.faker.string.uuid(), tags: ['t'] });
  }
}

const valid = () => new SampleBuilder().valid();

test.describe('BaseBuilder', () => {
  test('valid data carries the run ID and differs each time', () => {
    const [first, second] = [valid().build(), valid().build()];
    expect(first.name).toContain(runContext().runId);
    expect(first.name).not.toBe(second.name);
  });

  test('build returns independent copies', () => {
    const builder = valid();
    builder.build().tags?.push('changed');
    expect(builder.build().tags).toEqual(['t']);
  });

  test('the same seed gives the same data', () => {
    const generate = (seed: number) => {
      faker.seed(seed);
      return valid().build();
    };
    expect(generate(7)).toEqual(generate(7));
    expect(generate(7)).not.toEqual(generate(8));
    expect(seedForTest(1, 'a')).toBe(seedForTest(1, 'a'));
    expect(seedForTest(1, 'a')).not.toBe(seedForTest(1, 'b'));
  });

  for (const [field, kind, expected] of [
    ['name', 'missing', undefined],
    ['name', 'null', null],
    ['name', 'wrongType', 12345],
    ['size', 'wrongType', 'not-a-valid-number'],
    ['name', 'empty', ''],
    ['tags', 'empty', []],
    ['kind', 'notInEnum', 'not-in-enum'],
    ['code', 'badFormat', 'not a valid format'],
  ] as [keyof Payload, InvalidClass, unknown][]) {
    test(`invalid(${field}, ${kind})`, () => {
      const payload = valid().invalid(field, kind).build();
      expect(payload[field]).toEqual(expected);
      expect(field in payload).toBe(kind !== 'missing');
    });
  }

  for (const [field, position, expected] of [
    ['size', 'min-1', -1],
    ['size', 'max', 9.5],
    ['count', 'min', 1],
    ['count', 'max+1', 2 ** 31],
  ] as [keyof Payload, Boundary, number][]) {
    test(`boundary(${field}, ${position}) is ${expected}`, () => {
      expect(valid().boundary(field, position).build()[field]).toBe(expected);
    });
  }

  for (const [field, position, length] of [
    ['name', 'min-1', 2],
    ['name', 'min', 3],
    ['name', 'max', 50],
    ['name', 'max+1', 51],
    ['tags', 'min-1', 0],
    ['tags', 'max+1', 4],
  ] as ['name' | 'tags', Boundary, number][]) {
    test(`boundary(${field}, ${position}) has length ${length}`, () => {
      expect(valid().boundary(field, position).build()[field]).toHaveLength(length);
    });
  }

  for (const { name, action } of [
    { name: 'an optional field as missing', action: () => valid().invalid('kind', 'missing') },
    { name: 'null for a nullable field', action: () => valid().invalid('note', 'null') },
    { name: 'empty where allowed', action: () => valid().invalid('note', 'empty') },
    { name: 'an undocumented enum', action: () => valid().invalid('name', 'notInEnum') },
    { name: 'an undocumented limit', action: () => valid().boundary('note', 'max') },
    { name: 'a length that would break the format', action: () => valid().boundary('code', 'max') },
  ]) {
    test(`refuses to guess: ${name}`, () => {
      expect(action).toThrow('Raise an open question');
    });
  }
});

test('run IDs can be recognised and dated', () => {
  const { runId } = runContext();
  const found = findRunId(`{"name":"${runId}-Ab3"}`);
  expect(found?.runId).toBe(runId);
  expect(Math.abs(Date.now() - (found?.startedAt.getTime() ?? 0))).toBeLessThan(3_600_000);
  for (const text of [
    'qa-customer-data',
    'qa-database-prod',
    'qarun-customer-data',
    'qarun-database-dead',
    'qarun-zzzzzzzz-dead',
    'something else',
  ]) {
    expect(findRunId(text), text).toBeUndefined();
  }
  expect(idempotencyKey()).not.toBe(idempotencyKey());
});

test.describe('walkPages', () => {
  const page = (body: unknown, status = 200) =>
    Promise.resolve({
      ok: () => status < 300,
      status: () => status,
      json: () => Promise.resolve(body),
    } as APIResponse);
  type Body = { items: number[]; next?: string };

  const walk = async (pages: Record<string, Body>, maxPages?: number) => {
    const found: number[] = [];
    for await (const items of walkPages<number, string>({
      fetch: (cursor) => page(pages[cursor ?? 'first']),
      items: (body) => (body as Body).items,
      next: (body) => (body as Body).next,
      ...(maxPages === undefined ? {} : { maxPages }),
    })) {
      found.push(...items);
    }
    return found;
  };

  test('collects all pages', async () => {
    expect(await walk({ first: { items: [1, 2], next: 'b' }, b: { items: [3] } })).toEqual([
      1, 2, 3,
    ]);
  });

  test('fails on a repeated cursor and on too many pages', async () => {
    const loop = { first: { items: [1], next: 'b' }, b: { items: [2], next: 'b' } };
    await expect(walk(loop)).rejects.toThrow('repeats cursor "b"');
    await expect(walk(loop, 1)).rejects.toThrow('did not end within 1 pages');
  });

  test('fails when a page cannot be read', async () => {
    const pages = walkPages({ fetch: () => page({}, 500), items: () => [], next: () => undefined });
    await expect(pages.next()).rejects.toThrow('Page 1 returned status 500');
  });
});
