import { describe, expect, it } from 'vitest';

import { DEFAULT_DEPOP_DESCRIPTION_STYLE } from './description-style.ts';
import {
  MAX_ANALYSIS_PHOTOS,
  scanReadHint,
  selectAnalysisPhotos,
  type AnalysisInput,
} from './input.ts';
import {
  CODE_LINE_RESERVE,
  DEPOP_COPY_LENGTH,
  MARKETPLACE_COPY_LIMITS,
  MEASUREMENT_LINES_RESERVE,
  POSHMARK_DRAFT_LENGTH,
  VINTED_COPY_LIMITS,
  VINTED_DRAFT_LENGTH,
} from './marketplace-copy.ts';
import {
  buildAnalysisRequest,
  ITEM_ANALYSIS_SYSTEM,
  LISTING_OPENINGS,
  listingOpening,
} from './prompt.ts';
import { image, photo, tagInput } from './test-support.ts';

describe('buildAnalysisRequest', () => {
  it('sends the photos in display order, then the tag crops, and says which image is which', () => {
    const input = tagInput();
    const request = buildAnalysisRequest(input);
    expect(request.images.map((entry) => new TextDecoder().decode(entry.data))).toEqual([
      'front',
      'tag',
      'tag-crop',
    ]);
    const prompt = JSON.parse(request.prompt) as {
      images: unknown[];
      photos: { photo: number; role: string; ocrLines: string[]; barcodes: unknown[] }[];
      parsedTagFacts: Record<string, { value: unknown; confidence: number }[]>;
    };
    expect(prompt.images).toEqual([
      { image: 1, photo: 1, role: 'front', kind: 'photo' },
      { image: 2, photo: 2, role: 'tag', kind: 'photo' },
      { image: 3, photo: 2, role: 'tag', kind: 'tag_crop' },
    ]);
    expect(prompt.photos[1]).toMatchObject({
      photo: 2,
      role: 'tag',
      ocrLines: expect.arrayContaining(['RN 12345']) as unknown,
      barcodes: [{ symbology: 'upc_a', payload: '036000291452' }],
    });
    expect(prompt.parsedTagFacts['rn']).toEqual([
      { value: '12345', confidence: expect.any(Number) as unknown },
    ]);
    expect(prompt.parsedTagFacts['gtin']?.[0]?.value).toEqual({
      format: 'upc_a',
      digits: '036000291452',
    });
    expect(prompt).not.toHaveProperty('firstAnalysis');
    expect(prompt).not.toHaveProperty('scanRead');
  });

  it('keeps the system prompt identical for every item, so providers can cache it', () => {
    const other = tagInput({ photos: [photo({ photoId: 'other', role: 'back' })] });
    expect(buildAnalysisRequest(tagInput()).system).toBe(ITEM_ANALYSIS_SYSTEM);
    expect(buildAnalysisRequest(other).system).toBe(ITEM_ANALYSIS_SYSTEM);
    // The vocabulary is spelled out for the model.
    expect(ITEM_ANALYSIS_SYSTEM).toContain('clothing/tops: t_shirts');
    expect(ITEM_ANALYSIS_SYSTEM).toContain('at most 80 characters');
  });

  it("holds Listora's default listing style, and sends a seller's own style with the item", () => {
    expect(ITEM_ANALYSIS_SYSTEM).toContain(DEFAULT_DEPOP_DESCRIPTION_STYLE);
    // Depop's 1,000 less the code line and the seller's measurement lines.
    expect(DEPOP_COPY_LENGTH).toBe(1_000 - CODE_LINE_RESERVE - MEASUREMENT_LINES_RESERVE);
    expect(ITEM_ANALYSIS_SYSTEM).toContain(
      `It fits in ${String(DEPOP_COPY_LENGTH)} characters\n    together with its 3 hashtags`,
    );
    const plain = JSON.parse(buildAnalysisRequest(tagInput()).prompt) as Record<string, unknown>;
    expect(plain).not.toHaveProperty('depopStyle');

    const depopStyle = 'One plain sentence, then the measurements. No emoji.';
    const request = buildAnalysisRequest(tagInput({ depopStyle }));
    // The seller's style travels in the request, so the cached system prompt stays the same.
    expect(request.system).toBe(ITEM_ANALYSIS_SYSTEM);
    const prompt = JSON.parse(request.prompt) as Record<string, unknown>;
    expect(prompt['depopStyle']).toBe(depopStyle);
  });

  it('asks for the listing rules under any style: complete, searchable, alive, three hashtags', () => {
    expect(ITEM_ANALYSIS_SYSTEM).toContain(
      'The depop variant is the listing: copy the seller posts as it stands.',
    );
    for (const rule of [
      'Complete. Every detail the photos and tags show',
      'every entry of "flaws", in the same words',
      'Never a measurement: the seller measures the item',
      'Searchable. The words a buyer would type',
      'Alive. It reads as the seller talking about this one item',
      'One or two styling suggestions\n    that fit only this item',
      'No stock opener',
      'Exactly 3 hashtags, each about this very item',
      'Never a generic one',
      'shorten the lead and the styling;\n    never drop a detail or a flaw',
    ]) {
      expect(ITEM_ANALYSIS_SYSTEM).toContain(rule);
    }
    // A style never takes a rule away.
    expect(ITEM_ANALYSIS_SYSTEM).toContain('the rules above hold under any style');
    expect(ITEM_ANALYSIS_SYSTEM).toContain(
      'A\n  style that asks for more hashtags, or for none, still gets exactly 3.',
    );
  });

  it('tells each item how its lead starts, the same way whenever its photos are analyzed', () => {
    expect(ITEM_ANALYSIS_SYSTEM).toContain(
      'The request\'s "opening" says how this item\'s lead starts',
    );
    expect(ITEM_ANALYSIS_SYSTEM).toContain('line, which is never left out');
    const opening = (input: AnalysisInput) =>
      (JSON.parse(buildAnalysisRequest(input).prompt) as { opening: string }).opening;
    const input = tagInput();
    expect(LISTING_OPENINGS).toContain(opening(input));
    expect(opening(input)).toBe(opening(tagInput()));
    expect(opening(input)).toBe(listingOpening(input.photoSetHash));
    // It travels in the request, so the cached system prompt stays the same.
    expect(buildAnalysisRequest(input).system).toBe(ITEM_ANALYSIS_SYSTEM);
    // Different photo sets do not all start alike: every opening comes up.
    const seen = new Set(
      Array.from({ length: 200 }, (_, index) => listingOpening(`photo-set-${String(index)}`)),
    );
    expect(seen.size).toBe(LISTING_OPENINGS.length);
  });

  it("takes the default to Poshmark, and a seller's own style to Poshmark and Vinted", () => {
    expect(ITEM_ANALYSIS_SYSTEM).toContain(
      "The default style below shapes the depop variant, and with it Poshmark's listing.",
    );
    // Under the default Listora makes Poshmark's description from Depop's, so none is written.
    expect(ITEM_ANALYSIS_SYSTEM).toContain(
      'Leave its description empty (""): Listora makes it from\n    the depop variant.',
    );
    expect(ITEM_ANALYSIS_SYSTEM).toContain(
      "write the poshmark\n  variant, its description included (at most 1380 characters), and the item's own title\n  and description (Vinted's) in it too",
    );
    // Under a seller's own style the Poshmark draft is the listing too, with its rules.
    expect(ITEM_ANALYSIS_SYSTEM).toContain(
      'The poshmark variant is\n  the same listing, held to what the listing is.',
    );
    // What each site's form forces: a title field, and no field for hashtags.
    expect(ITEM_ANALYSIS_SYSTEM).toContain(
      "the style's title line, without\n    an emoji, is the title and is not repeated in the description",
    );
    expect(ITEM_ANALYSIS_SYSTEM).toContain('the brand, the item type, and the size stay');
    expect(ITEM_ANALYSIS_SYSTEM).toContain(
      'on a line of their own after a blank line, each\n    with its "#" ("#levis #denimjacket #90s")',
    );
    // Listora's own lines stay out of every site's copy, and the facts never differ.
    expect(ITEM_ANALYSIS_SYSTEM).toContain(
      "(the measurements, the item's code) is left out of\n    all three",
    );
    expect(ITEM_ANALYSIS_SYSTEM).toContain('all\n    three state the same facts');
    // The style travels once, under the key it always had.
    const prompt = JSON.parse(
      buildAnalysisRequest(tagInput({ depopStyle: 'A title line, then a list.' })).prompt,
    ) as Record<string, unknown>;
    expect(Object.keys(prompt).filter((key) => key.toLowerCase().includes('style'))).toEqual([
      'depopStyle',
    ]);
  });

  it("holds each site's copy to that site's limits and rules", () => {
    const { poshmark } = MARKETPLACE_COPY_LIMITS;
    // Poshmark's description aims under its limit, so the seller's measurements fit in it.
    expect(ITEM_ANALYSIS_SYSTEM).toContain(
      `the listing's title line without the\n    emoji, at most ${String(poshmark.title)} characters.`,
    );
    expect(ITEM_ANALYSIS_SYSTEM).toContain(
      `its description included (at most ${String(POSHMARK_DRAFT_LENGTH)} characters)`,
    );
    expect(POSHMARK_DRAFT_LENGTH).toBe(poshmark.description - MEASUREMENT_LINES_RESERVE);
    // A Vinted listing starts from the item's own copy, less the room its code line and the
    // seller's measurements take.
    expect(ITEM_ANALYSIS_SYSTEM).toContain(
      `the title has at most ${String(VINTED_COPY_LIMITS.title)} characters and the description\n  at most ${String(VINTED_DRAFT_LENGTH)}`,
    );
    expect(VINTED_DRAFT_LENGTH).toBe(
      VINTED_COPY_LIMITS.description - '\n\nSKU: '.length - 64 - MEASUREMENT_LINES_RESERVE,
    );
    // Vinted refuses another brand's name as a hashtag; Poshmark and Vinted refuse links.
    expect(ITEM_ANALYSIS_SYSTEM).toContain("Never another brand's name.");
    expect(ITEM_ANALYSIS_SYSTEM).toContain('no contact details or links');
    expect(ITEM_ANALYSIS_SYSTEM).toContain(
      "each site's limits, depop's hashtags in their own field",
    );
    // Poshmark's description ends with its hashtags, which count toward the same length.
    expect(POSHMARK_DRAFT_LENGTH).toBeLessThan(poshmark.description);
  });

  it("sends the seller's own title words with the item, and none without sales to learn from", () => {
    const plain = JSON.parse(buildAnalysisRequest(tagInput()).prompt) as Record<string, unknown>;
    expect(plain).not.toHaveProperty('ownTitleWords');
    const none = buildAnalysisRequest(tagInput({ ownTitleWords: [] }));
    expect(JSON.parse(none.prompt)).not.toHaveProperty('ownTitleWords');

    const ownTitleWords = [
      { word: 'vintage', sold: 14, medianDaysToSell: 6 },
      { word: 'cropped', sold: 5, medianDaysToSell: null },
    ];
    const request = buildAnalysisRequest(tagInput({ ownTitleWords }));
    // They travel in the request, so the cached system prompt stays the same.
    expect(request.system).toBe(ITEM_ANALYSIS_SYSTEM);
    const prompt = JSON.parse(request.prompt) as Record<string, unknown>;
    expect(prompt['ownTitleWords']).toEqual(ownTitleWords);
  });

  it('holds the title words to the truth, and keeps the item code out of the copy', () => {
    expect(ITEM_ANALYSIS_SYSTEM).toContain('"ownTitleWords"');
    expect(ITEM_ANALYSIS_SYSTEM).toContain("this seller's own records, not\n  market data");
    expect(ITEM_ANALYSIS_SYSTEM).toContain(
      'Never use a word the photos and tags do not\n  support',
    );
    expect(ITEM_ANALYSIS_SYSTEM).toContain('never mention sales or how fast anything sold');
    expect(ITEM_ANALYSIS_SYSTEM).toContain('Never write\n  an item code or SKU in any copy');
  });

  it('includes the first analysis when escalating', () => {
    const firstAnalysis = { details: {}, variants: [], needsEscalation: true };
    const prompt = JSON.parse(buildAnalysisRequest(tagInput(), { firstAnalysis }).prompt) as Record<
      string,
      unknown
    >;
    expect(prompt['firstAnalysis']).toEqual(firstAnalysis);
  });

  it("sends the thrift scan's read of a kept item as a hint, with the cached system prompt", () => {
    const scanRead = scanReadHint({
      brand: 'Patagonia',
      item: 'green fleece pullover',
      line: 'Synchilla',
      styleNumber: '',
      era: 'vintage 1990s',
      material: 'fleece',
      category: 'clothing/tops',
      department: 'men',
      sizeLabel: 'M',
      condition: 'good',
      identityConfidence: 0.7,
      flags: { visibleDamage: true, lotOrBundle: false, counterfeitProne: false },
    });
    expect(scanRead).toBeDefined();
    if (scanRead === undefined) return;
    const request = buildAnalysisRequest(tagInput({ scanRead }));
    expect(request.system).toBe(ITEM_ANALYSIS_SYSTEM);
    expect(ITEM_ANALYSIS_SYSTEM).toContain('these photos always win');
    const prompt = JSON.parse(request.prompt) as Record<string, unknown>;
    expect(prompt['scanRead']).toEqual({
      brand: 'Patagonia',
      item: 'green fleece pullover',
      line: 'Synchilla',
      styleNumber: null,
      era: 'vintage 1990s',
      material: 'fleece',
      category: 'clothing/tops',
      department: 'men',
      sizeLabel: 'M',
      condition: 'good',
      identityConfidence: 0.7,
      visibleDamage: true,
    });
    // The scan's price guess never rides along: the analysis prices from its own photos.
    expect(JSON.stringify(prompt['scanRead'])).not.toContain('Cents');
  });
});

describe('scanReadHint', () => {
  it('keeps only the identity fields, and leaves out any it cannot trust', () => {
    expect(
      scanReadHint({
        brand: '  ',
        item: 'tee',
        identityConfidence: 3,
        flags: 'none',
        aiEstimate: { lowCents: 1000, midCents: 2000, highCents: 3000 },
      }),
    ).toEqual({
      brand: null,
      item: 'tee',
      line: null,
      styleNumber: null,
      era: null,
      material: null,
      category: null,
      department: null,
      sizeLabel: null,
      condition: null,
      identityConfidence: null,
      visibleDamage: null,
    });
  });

  it('gives nothing for a read that names nothing', () => {
    expect(scanReadHint(null)).toBeUndefined();
    expect(scanReadHint('read')).toBeUndefined();
    expect(scanReadHint({ brand: '', item: '' })).toBeUndefined();
  });
});

describe('selectAnalysisPhotos', () => {
  it('keeps every photo of a small set, in order', () => {
    const photos = tagInput().photos;
    expect(selectAnalysisPhotos(photos)).toEqual(photos);
  });

  it('caps a large set and keeps the first tag photos wherever they are', () => {
    const photos = Array.from({ length: 12 }, (_, index) =>
      photo({
        photoId: `p${String(index)}`,
        role: index >= 9 ? 'tag' : 'detail',
        image: image(`p${String(index)}`),
      }),
    );
    const selected = selectAnalysisPhotos(photos).map((entry) => entry.photoId);
    expect(selected).toHaveLength(MAX_ANALYSIS_PHOTOS);
    expect(selected).toEqual(['p0', 'p1', 'p2', 'p3', 'p9']);
  });
});
