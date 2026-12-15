import type { APIResponse } from '@playwright/test';

export interface PageWalk<Item, Cursor> {
  /** Requests one page. The cursor is undefined for the first. */
  readonly fetch: (cursor: Cursor | undefined) => Promise<APIResponse>;
  readonly items: (body: unknown) => readonly Item[];
  /** The cursor, page number or offset of the next page, or undefined after the last. */
  readonly next: (body: unknown, response: APIResponse) => Cursor | undefined;
  readonly maxPages?: number;
}

/** Yields each page's items. Fails rather than looping forever when the API never ends. */
export async function* walkPages<Item, Cursor extends string | number>({
  fetch,
  items,
  next,
  maxPages = 100,
}: PageWalk<Item, Cursor>): AsyncGenerator<readonly Item[]> {
  const visited = new Set<Cursor>();
  let cursor: Cursor | undefined;
  for (let page = 1; page <= maxPages; page += 1) {
    const response = await fetch(cursor);
    if (!response.ok()) throw new Error(`Page ${page} returned status ${response.status()}`);
    const body: unknown = await response.json();
    yield items(body);
    cursor = next(body, response);
    if (cursor === undefined) return;
    if (visited.has(cursor)) throw new Error(`Pagination repeats cursor "${cursor}"`);
    visited.add(cursor);
  }
  throw new Error(`Pagination did not end within ${maxPages} pages`);
}
