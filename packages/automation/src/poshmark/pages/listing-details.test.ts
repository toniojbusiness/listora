/**
 * What an import takes of a Poshmark listing record's photos (listing-details.ts): the cover and
 * then the others, as a listing's own page and the browse pages carry them (the shape of the
 * records in the recorded public search, recordings/search.json), and the cover alone from a
 * closet's list. Invented records.
 */
import { describe, expect, it } from 'vitest';

import { listingDetails, showsOnlyCover } from './listing-details.ts';
import type { ListingRecord } from './state.ts';

const picture = (name: string) => ({
  id: name,
  picture: `${name}.jpg`,
  path: `posts/2026/10/29/abc/m_${name}.jpg`,
  path_large: `posts/2026/10/29/abc/l_${name}.jpg`,
  content_type: 'image/jpeg',
  url: `https://images.example/posts/abc/m_${name}.jpg`,
  url_small: `https://images.example/posts/abc/s_${name}.jpg`,
  url_large: `https://images.example/posts/abc/l_${name}.jpg`,
});

function record(photos: Partial<Pick<ListingRecord, 'cover_shot' | 'pictures'>>): ListingRecord {
  return {
    id: '5f0c0a1b2c3d4e5f6a7b8c9d',
    title: 'Invented dress',
    description: 'Worn once.',
    status: 'published',
    created_at: '2026-10-29T14:22:28-07:00',
    updated_at: '2026-10-29T14:22:28-07:00',
    price_amount: { val: '38.0', currency_code: 'USD' },
    inventory: { status: 'available' },
    ...photos,
  };
}

describe("a Poshmark listing record's photos", () => {
  it('are the cover and then the others, each at its large size, in the listing’s order', () => {
    const shown = record({
      cover_shot: picture('front'),
      pictures: [picture('back'), picture('tag'), picture('detail')],
    });
    expect(listingDetails(shown).photoUrls).toEqual(
      ['front', 'back', 'tag', 'detail'].map(
        (name) => `https://images.example/posts/abc/l_${name}.jpg`,
      ),
    );
    expect(showsOnlyCover(shown)).toBe(false);
  });

  it('are the cover alone where the record carries no others, as a closet’s list', () => {
    for (const pictures of [[], undefined, null]) {
      const shown = record({ cover_shot: picture('front'), pictures });
      expect(listingDetails(shown).photoUrls).toEqual([
        'https://images.example/posts/abc/l_front.jpg',
      ]);
      expect(showsOnlyCover(shown)).toBe(true);
    }
  });

  it('count a photo once, and take one without a large size at the size it has', () => {
    const shown = record({
      cover_shot: picture('front'),
      pictures: [picture('front'), { ...picture('back'), url_large: undefined }],
    });
    expect(listingDetails(shown).photoUrls).toEqual([
      'https://images.example/posts/abc/l_front.jpg',
      'https://images.example/posts/abc/m_back.jpg',
    ]);
  });
});
