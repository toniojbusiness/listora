import { describe, expect, it } from 'vitest';

import { AFTER_POST_MS, postsItMayBe, type PostNotUp } from './posts-not-up.ts';

const at = (time: string) => new Date(time);

function post(itemId: string, startedAt: string, lastAt: string, made = '2026-12-01T00:00:00Z') {
  return {
    itemId,
    itemStatus: 'listed',
    itemCreatedAt: at(made),
    itemClientCode: null,
    listingId: `record-${itemId}`,
    operationId: `post-${itemId}`,
    how: 'failed',
    startedAt: at(startedAt),
    lastAt: at(lastAt),
  } satisfies PostNotUp;
}

const copy = (cameIn: string) => ({
  itemId: 'copy',
  itemCreatedAt: at(cameIn),
  cameIn: at(cameIn),
});

describe('the posts whose garment a shop listing may be', () => {
  const trousers = post('trousers', '2026-12-18T22:28:00Z', '2026-12-18T22:43:00Z');

  it('takes a listing that came in after she asked for the post and within a week of its last try', () => {
    const ids = (cameIn: string) =>
      postsItMayBe([trousers], copy(cameIn)).map((found) => found.itemId);
    expect(ids('2026-12-20T04:15:00Z')).toEqual(['trousers']);
    // From the moment she asked, to a week after the last try, and no further either way.
    expect(ids('2026-12-18T22:28:00Z')).toEqual(['trousers']);
    expect(ids('2026-12-18T22:27:59Z')).toEqual([]);
    const week = trousers.lastAt.getTime() + AFTER_POST_MS;
    expect(ids(new Date(week).toISOString())).toEqual(['trousers']);
    expect(ids(new Date(week + 1000).toISOString())).toEqual([]);
  });

  it('never offers the listing its own item, an item made after it, or one she said it is not', () => {
    const cameIn = '2026-12-20T04:15:00Z';
    expect(postsItMayBe([{ ...trousers, itemId: 'copy' }], copy(cameIn))).toEqual([]);
    expect(
      postsItMayBe([{ ...trousers, itemCreatedAt: at('2026-12-20T05:00:00Z') }], copy(cameIn)),
    ).toEqual([]);
    expect(postsItMayBe([trousers], copy(cameIn), new Set(['trousers']))).toEqual([]);
    // A listing that is no item yet has no item of its own to be older than.
    expect(
      postsItMayBe([trousers], { itemId: null, itemCreatedAt: null, cameIn: at(cameIn) }),
    ).toEqual([trousers]);
  });

  it('puts the post tried nearest to when the listing came in first, then by item', () => {
    const shirt = post('shirt', '2026-12-19T10:00:00Z', '2026-12-19T10:05:00Z');
    const coat = post('coat', '2026-12-18T22:28:00Z', '2026-12-18T22:43:00Z');
    expect(
      postsItMayBe([trousers, shirt, coat], copy('2026-12-20T04:15:00Z')).map(
        (found) => found.itemId,
      ),
    ).toEqual(['shirt', 'coat', 'trousers']);
  });
});
