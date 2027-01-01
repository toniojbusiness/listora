import { describe, expect, it } from 'vitest';

import { DETAILS_LIST_DEPOP_DESCRIPTION_STYLE } from './description-style.ts';
import {
  checkListing,
  DEPOP_FORM,
  GENERIC_HASHTAGS,
  leadOpening,
  listingText,
  POSHMARK_FORM,
  poshmarkListing,
  repairListing,
  repairListingHashtags,
  repeatedOpenings,
  withoutTitleLine,
  type Listing,
  type ListingFacts,
  type ListingRule,
} from './listing-rules.ts';
import {
  CODE_LINE_RESERVE,
  DEPOP_COPY_LENGTH,
  depopDescription,
  LISTING_HASHTAGS,
  MARKETPLACE_COPY_LIMITS,
  MEASUREMENT_LINES_RESERVE,
  POSHMARK_DRAFT_LENGTH,
} from './marketplace-copy.ts';
import { decodeAnalysisAnswer, encodeAnalysisAnswer, itemAnalysisSchema } from './output-schema.ts';
import { answer, attributes, LISTING } from './test-support.ts';

// An invented item, written in Listora's default layout. No real listing's text.
const FACTS: ListingFacts = {
  brand: 'Wrangler',
  productName: null,
  subcategory: 'shirts',
  sizeLabel: 'L',
  colors: ['brown'],
  pattern: 'solid',
  materials: ['cotton'],
  condition: 'pre_owned_good',
  conditionNotes: null,
  flaws: ['Small bleach spot on the left sleeve', 'Light fraying at the right cuff'],
  keywords: ['corduroy shirt', 'western', '70s', 'pearl snap'],
};
const TITLE = 'Wrangler Brown Corduroy Pearl Snap Western Shirt – Size L 🤎';
const LEAD =
  'Okay, the pearl snaps on this one. Soft brown corduroy with a pointed western yoke, two snap chest pockets, and long sleeves with snap cuffs.';
const STYLING =
  'Wear it open over a white tank with flared jeans for a full 70s moment, or snapped up with a denim skirt and boots.';
const DETAILS = [
  '• Brand: Wrangler',
  '• Size: Large',
  '• Material: 100% cotton',
  '• Color: Chocolate brown',
  '• Pearl snap front',
];
const CONDITION =
  'Good preowned condition. Small bleach spot on the left sleeve and light fraying at the right cuff. Please review the photos.';
const HASHTAGS = ['wrangler', 'corduroyshirt', '70swestern'];

/** The details-list layout's own invented example, and what an analysis would know of it. */
const [, detailsListExample = ''] = DETAILS_LIST_DEPOP_DESCRIPTION_STYLE.split(
  'Example (an invented item):\n',
);
const [detailsListCopy = '', detailsListTags = ''] =
  detailsListExample.split('\n\nHashtags for it: ');
const DETAILS_LIST_EXAMPLE_FOR_TESTS = {
  description: detailsListCopy,
  hashtags: detailsListTags.split(', '),
  facts: {
    ...FACTS,
    brand: 'Madewell',
    sizeLabel: 'S',
    colors: ['green'],
    flaws: ['Light fading along the collar'],
    keywords: ['utility shirt', 'casual'],
  } satisfies ListingFacts,
};

function listing(parts: readonly string[], hashtags: readonly string[] = HASHTAGS): Listing {
  return { description: parts.join('\n\n'), hashtags };
}
const WRITTEN = listing([TITLE, LEAD, STYLING, DETAILS.join('\n'), CONDITION]);

/** The rules a listing fails, by name. */
function failed(candidate: Listing, facts = FACTS, form = DEPOP_FORM): ListingRule[] {
  return checkListing(candidate, facts, form)
    .filter((check) => !check.pass)
    .map((check) => check.rule);
}
function problems(candidate: Listing, facts = FACTS, form = DEPOP_FORM): string[] {
  return checkListing(candidate, facts, form).flatMap((check) => check.problems);
}

/** The listing as the Depop scripts type it: the copy, the code line, then the hashtags. */
function asPosted(candidate: Listing, code: string): string {
  return depopDescription(`${candidate.description}\n\nSKU: ${code}`, candidate.hashtags);
}

/**
 * `description` with the app's measurement lines: right under its size line, or after its last
 * bulleted line when it has none.
 */
function withMeasurements(description: string, measurements: readonly string[]): string {
  const lines = description.split('\n');
  const size = lines.findIndex((line) => line.startsWith('• Size: '));
  const after = size === -1 ? lines.findLastIndex((line) => line.startsWith('• ')) : size;
  lines.splice(after + 1, 0, ...measurements);
  return lines.join('\n');
}

describe('a listing that follows the rules', () => {
  it('passes every rule and comes back exactly as written', () => {
    expect(failed(WRITTEN)).toEqual([]);
    expect(repairListing(WRITTEN, FACTS, DEPOP_FORM)).toEqual(WRITTEN);
  });

  it("does the same in Poshmark's form, where the title is a field", () => {
    const poshmark = listing([LEAD, STYLING, DETAILS.join('\n'), CONDITION]);
    expect(failed(poshmark, FACTS, POSHMARK_FORM)).toEqual([]);
    expect(repairListing(poshmark, FACTS, POSHMARK_FORM)).toEqual(poshmark);
  });

  it("does the same in a seller's details-list layout, whose condition is a line of the list", () => {
    const { description, hashtags, facts } = DETAILS_LIST_EXAMPLE_FOR_TESTS;
    expect(failed({ description, hashtags }, facts)).toEqual([]);
    expect(repairListing({ description, hashtags }, facts, DEPOP_FORM)).toEqual({
      description,
      hashtags,
    });
  });
});

describe('exactly three hashtags, each about the item', () => {
  it('keeps the first three of more, and reads each without its "#", in lowercase, once', () => {
    expect(repairListingHashtags(['wrangler', 'corduroyshirt', '70swestern'], FACTS)).toEqual(
      HASHTAGS,
    );
    expect(
      repairListingHashtags(
        ['#Wrangler', 'corduroy_shirt', 'wrangler', '70s-western', 'boho'],
        FACTS,
      ),
    ).toEqual(HASHTAGS);
  });

  it("fills fewer than three from the item's own details: the brand, then its keywords", () => {
    expect(repairListingHashtags([], FACTS)).toEqual(['wrangler', 'corduroyshirt', 'western']);
    expect(repairListingHashtags(['pearlsnap'], FACTS)).toEqual([
      'pearlsnap',
      'wrangler',
      'corduroyshirt',
    ]);
    // An item with no brand and no keywords is tagged by its type, its pattern, its material.
    const plain = {
      ...FACTS,
      brand: null,
      keywords: [],
      pattern: 'plaid',
      subcategory: 't_shirts',
    };
    expect(repairListingHashtags([], plain)).toEqual(['tshirts', 'plaid', 'cotton']);
  });

  it('drops a generic one for one about the item', () => {
    for (const generic of ['fashion', 'style', 'thrifted', 'ootd', 'shirt', 'menswear']) {
      expect(GENERIC_HASHTAGS.has(generic)).toBe(true);
    }
    expect(repairListingHashtags(['wrangler', 'shirt', 'fashion', 'style'], FACTS)).toEqual([
      'wrangler',
      'corduroyshirt',
      'western',
    ]);
  });

  it('keeps a generic one only when the item gives nothing else to tag it with', () => {
    const unknown: ListingFacts = {
      ...FACTS,
      brand: null,
      subcategory: null,
      colors: [],
      pattern: null,
      materials: [],
      keywords: [],
    };
    expect(repairListingHashtags(['fashion', 'style', 'cute', 'ootd'], unknown)).toEqual([
      'fashion',
      'style',
      'cute',
    ]);
  });

  it('checks the count, the spelling, and that none is generic or typed into the copy', () => {
    expect(failed({ ...WRITTEN, hashtags: [...HASHTAGS, 'western'] })).toEqual(['hashtags']);
    expect(failed({ ...WRITTEN, hashtags: HASHTAGS.slice(0, 2) })).toEqual(['hashtags']);
    expect(problems({ ...WRITTEN, hashtags: ['wrangler', 'corduroyshirt', 'fashion'] })).toEqual([
      '#fashion is generic',
    ]);
    expect(problems({ ...WRITTEN, hashtags: ['wrangler', '#Corduroy', '70swestern'] })).toEqual([
      '"#Corduroy" is not a hashtag',
    ]);
    const typed = listing([TITLE, `${LEAD} #western`, STYLING, DETAILS.join('\n'), CONDITION]);
    expect(problems(typed)).toEqual(['a hashtag is typed into the copy; they end the listing']);
    // Whatever the answer's hashtags, the repair leaves exactly three.
    for (const hashtags of [[], ['a'], ['fashion', 'style'], ['a', 'b', 'c', 'd', 'e']]) {
      const repaired = repairListing({ ...WRITTEN, hashtags }, FACTS, DEPOP_FORM);
      expect(repaired.hashtags).toHaveLength(LISTING_HASHTAGS);
      expect(failed(repaired)).toEqual([]);
    }
  });
});

describe('at most 1,000 characters, with the hashtags and the code line', () => {
  /** Chat far past the limit: a lead and a styling paragraph of many sentences. */
  const chatty = listing([
    TITLE,
    `${LEAD} ${'It hangs just right and feels soft from the first wear. '.repeat(6).trim()}`,
    `${STYLING} ${'It also goes with wide trousers and a belt for dinner out. '.repeat(6).trim()}`,
    DETAILS.join('\n'),
    CONDITION,
  ]);

  it("holds the copy and its hashtags to Depop's 1,000 less the code line and the measurements", () => {
    expect(DEPOP_COPY_LENGTH).toBe(
      MARKETPLACE_COPY_LIMITS.depop.description - CODE_LINE_RESERVE - MEASUREMENT_LINES_RESERVE,
    );
    expect(listingText(chatty).length).toBeGreaterThan(MARKETPLACE_COPY_LIMITS.depop.description);
    expect(failed(chatty)).toEqual(['length']);
    const repaired = repairListing(chatty, FACTS, DEPOP_FORM);
    expect(listingText(repaired).length).toBeLessThanOrEqual(DEPOP_COPY_LENGTH);
    expect(failed(repaired)).toEqual([]);
  });

  it('fits Depop as posted: five measurements, the longest code line, and the hashtags', () => {
    const repaired = repairListing(chatty, FACTS, DEPOP_FORM);
    const measured = {
      ...repaired,
      description: withMeasurements(
        repaired.description,
        Array.from({ length: 5 }, () => '• Pit to pit: 999.99 cm'),
      ),
    };
    // The scripts' code line holds at most 64 characters; a client's code is far shorter.
    for (const code of ['JR067', 'X'.repeat(64)]) {
      expect(asPosted(measured, code).length).toBeLessThanOrEqual(
        MARKETPLACE_COPY_LIMITS.depop.description,
      );
    }
  });

  it("counts as a form's counter does: an emoji is two", () => {
    const filler = 'a'.repeat(DEPOP_COPY_LENGTH - listingText(WRITTEN).length);
    const atLimit = listing([
      TITLE,
      LEAD,
      STYLING,
      [...DETAILS, `• ${filler.slice(2)}`].join('\n'),
      CONDITION,
    ]);
    expect(listingText(atLimit).length).toBe(DEPOP_COPY_LENGTH + 1);
    const exact = { ...atLimit, description: atLimit.description.replace('aa\n', 'a\n') };
    expect(listingText(exact).length).toBe(DEPOP_COPY_LENGTH);
    expect(failed(exact)).toEqual([]);
    // One letter swapped for an emoji is the same number of characters to a reader, one more
    // to the counter.
    const emoji = { ...exact, description: exact.description.replace('a\n', '💙\n') };
    const characters = (text: string) => [...new Intl.Segmenter().segment(text)].length;
    expect(characters(listingText(emoji))).toBe(characters(listingText(exact)));
    expect(listingText(emoji).length).toBe(DEPOP_COPY_LENGTH + 1);
    expect(failed(emoji)).toEqual(['length']);
  });

  it("holds Poshmark's description, its line of hashtags included, to its own length", () => {
    const long = listing([
      `${LEAD} ${'It hangs just right and feels soft from the first wear. '.repeat(12).trim()}`,
      `${STYLING} ${'It also goes with wide trousers and a belt for dinner out. '.repeat(12).trim()}`,
      DETAILS.join('\n'),
      CONDITION,
    ]);
    expect(listingText(long).length).toBeGreaterThan(POSHMARK_DRAFT_LENGTH);
    const repaired = repairListing(long, FACTS, POSHMARK_FORM);
    expect(listingText(repaired).length).toBeLessThanOrEqual(POSHMARK_DRAFT_LENGTH);
    expect(listingText(repaired).length + MEASUREMENT_LINES_RESERVE).toBeLessThanOrEqual(
      MARKETPLACE_COPY_LIMITS.poshmark.description,
    );
  });
});

describe('shortening drops chat, never a detail or a flaw', () => {
  const extra = 'It hangs just right and feels soft from the first wear.';
  /** `count` more sentences of lead and of styling. */
  const chatty = (count: number) =>
    listing([
      TITLE,
      [LEAD, ...Array.from({ length: count }, () => extra)].join(' '),
      [STYLING, ...Array.from({ length: count }, () => 'It also goes with wide trousers.')].join(
        ' ',
      ),
      DETAILS.join('\n'),
      CONDITION,
    ]);

  it('keeps the title line, every line of the details, the condition, and every flaw', () => {
    for (const count of [3, 6, 12, 40]) {
      const repaired = repairListing(chatty(count), FACTS, DEPOP_FORM);
      const parts = repaired.description.split('\n\n');
      expect(parts[0]).toBe(TITLE);
      expect(parts.at(-2)).toBe(DETAILS.join('\n'));
      expect(parts.at(-1)).toBe(CONDITION);
      expect(repaired.hashtags).toEqual(HASHTAGS);
      expect(listingText(repaired).length).toBeLessThanOrEqual(DEPOP_COPY_LENGTH);
    }
  });

  it('drops whole sentences from the end of the chat: the styling shrinks before the lead', () => {
    const more = 'It also goes with wide trousers.';
    // A little over: only the styling's last sentences go.
    const little = repairListing(chatty(4), FACTS, DEPOP_FORM).description.split('\n\n');
    expect(little[1]).toBe([LEAD, extra, extra, extra, extra].join(' '));
    expect(little[2]?.replaceAll(more, '').trim()).toBe(STYLING);
    expect(little[2]?.length).toBeLessThan(chatty(4).description.split('\n\n')[2]?.length ?? 0);
    // Far over: the styling is down to its first suggestion, and the lead keeps its opening.
    const far = repairListing(chatty(40), FACTS, DEPOP_FORM).description.split('\n\n');
    expect(far).toHaveLength(5);
    expect(far[2]).toBe(STYLING);
    expect(far[1]?.startsWith(LEAD)).toBe(true);
    // Never part of a sentence.
    expect(far[1]?.replaceAll(extra, '').trim()).toBe(LEAD);
    // So what is left still reads as a listing: an opening and a styling suggestion.
    expect(failed(listing(far))).toEqual([]);
  });

  it('never cuts a sentence at an abbreviation: a brand keeps its name', () => {
    const lead =
      'Made for long days out. These Dr. Martens have the chunky sole and the stitched welt you know.';
    const boots = listing([
      'Dr. Martens Black Leather Boots – Size 8 🖤',
      [lead, ...Array.from({ length: 12 }, () => extra)].join(' '),
      STYLING,
      DETAILS.join('\n'),
      CONDITION,
    ]);
    const repaired = repairListing(boots, FACTS, DEPOP_FORM).description.split('\n\n');
    expect(listingText(listing(repaired)).length).toBeLessThanOrEqual(DEPOP_COPY_LENGTH);
    expect(repaired[1]?.startsWith(lead)).toBe(true);
    expect(repaired[1]?.replaceAll(extra, '').trim()).toBe(lead);
  });

  it('gives up the styling, then the lead, only when the facts leave no room for them', () => {
    const flaws = Array.from(
      { length: 8 },
      (_, index) => `Small mark number ${String(index + 1)} on the back panel near the lower seam`,
    );
    const facts = { ...FACTS, flaws };
    const condition = `Good preowned condition. ${flaws.join('. ')}.`;
    const tight = repairListing(
      listing([TITLE, LEAD, STYLING, DETAILS.join('\n'), condition]),
      facts,
      DEPOP_FORM,
    );
    // The lead's opening sentence is the last chat standing.
    expect(tight.description).toBe(
      [TITLE, 'Okay, the pearl snaps on this one.', DETAILS.join('\n'), condition].join('\n\n'),
    );
    expect(listingText(tight).length).toBeLessThanOrEqual(DEPOP_COPY_LENGTH);
  });

  it('leaves a listing over its length when its facts alone are: nothing is cut from them', () => {
    const flaws = Array.from(
      { length: 14 },
      (_, index) => `Small mark number ${String(index + 1)} on the back panel near the lower seam`,
    );
    const facts = { ...FACTS, flaws };
    const heavy = listing([
      TITLE,
      LEAD,
      STYLING,
      DETAILS.join('\n'),
      `Good preowned condition. ${flaws.join('. ')}.`,
    ]);
    const repaired = repairListing(heavy, facts, DEPOP_FORM);
    // All chat is gone, and every detail and flaw is still there.
    expect(repaired.description).toBe(
      [TITLE, DETAILS.join('\n'), `Good preowned condition. ${flaws.join('. ')}.`].join('\n\n'),
    );
    expect(failed(repaired, facts)).toEqual(['alive', 'length']);
    expect(problems(repaired, facts).filter((problem) => problem.includes('flaw'))).toEqual([]);
  });
});

describe('every flaw is stated', () => {
  it('writes in a flaw the copy left out, in the words of the answer, before the pointer', () => {
    const oneFlaw = listing([
      TITLE,
      LEAD,
      STYLING,
      DETAILS.join('\n'),
      'Good preowned condition. Small bleach spot on the left sleeve. Please review the photos.',
    ]);
    expect(problems(oneFlaw)).toEqual(['a flaw is missing: Light fraying at the right cuff']);
    const repaired = repairListing(oneFlaw, FACTS, DEPOP_FORM);
    expect(repaired.description.split('\n\n').at(-1)).toBe(
      'Good preowned condition. Small bleach spot on the left sleeve. Flaws: light fraying at the right cuff. Please review the photos.',
    );
    expect(failed(repaired)).toEqual([]);
  });

  it('states the condition and every flaw when the copy says nothing of either', () => {
    const silent = listing([TITLE, LEAD, STYLING, DETAILS.join('\n')]);
    expect(problems(silent)).toEqual([
      'the condition is missing',
      'a flaw is missing: Small bleach spot on the left sleeve',
      'a flaw is missing: Light fraying at the right cuff',
    ]);
    const repaired = repairListing(silent, FACTS, DEPOP_FORM);
    expect(repaired.description.split('\n\n').at(-1)).toBe(
      'Good preowned condition. Flaws: small bleach spot on the left sleeve; light fraying at the right cuff.',
    );
    // Under the details list, so the app's measurement lines still end the list.
    expect(repaired.description.split('\n\n').at(-2)).toBe(DETAILS.join('\n'));
    expect(failed(repaired)).toEqual([]);
  });

  it('adds a line to a list that holds the condition', () => {
    const { description, hashtags, facts } = DETAILS_LIST_EXAMPLE_FOR_TESTS;
    const more = { ...facts, flaws: [...facts.flaws, 'Loose thread at the left cuff'] };
    const repaired = repairListing({ description, hashtags }, more, DEPOP_FORM);
    expect(repaired.description).toBe(`${description}\n• Flaws: loose thread at the left cuff`);
    expect(failed(repaired, more)).toEqual([]);
  });

  it('takes a flaw told in the copy’s own sentence as told, and ignores a note in brackets', () => {
    const facts = {
      ...FACTS,
      flaws: [
        'Small oval-shaped bleach spot on the left sleeve, near the elbow seam (see the close-up photo)',
      ],
    };
    const told = listing([
      TITLE,
      LEAD,
      STYLING,
      DETAILS.join('\n'),
      'Good preowned condition. There is a small oval bleach spot on the left sleeve near the elbow seam. Please review the photos.',
    ]);
    expect(failed(told, facts)).toEqual([]);
    expect(repairListing(told, facts, DEPOP_FORM)).toEqual(told);
    // A flaw on the other sleeve is another flaw.
    const other = { ...told, description: told.description.replace('left sleeve', 'collar') };
    expect(failed(other, facts)).toEqual(['complete']);
    expect(repairListing(other, facts, DEPOP_FORM).description).toContain(
      'Flaws: small oval-shaped bleach spot on the left sleeve, near the elbow seam.',
    );
  });

  it('adds nothing for an item with no flaw, and invents none', () => {
    const facts = { ...FACTS, flaws: [] };
    const clean = listing([
      TITLE,
      LEAD,
      STYLING,
      DETAILS.join('\n'),
      'Good preowned condition. No flaws visible in the photos. Please review the photos.',
    ]);
    expect(failed(clean, facts)).toEqual([]);
    expect(repairListing(clean, facts, DEPOP_FORM)).toEqual(clean);
    // A flaw the analysis did not find is the checker's to report.
    const guessed = {
      ...clean,
      description: clean.description.replace(
        'No flaws visible in the photos.',
        'Small stain on the hem.',
      ),
    };
    expect(problems(guessed, facts)).toEqual(['it names a flaw the analysis did not find: stain']);
  });

  it('drops a sentence that only says the condition is unknown', () => {
    const facts = { ...FACTS, flaws: [], condition: null };
    const unsure = listing([
      TITLE,
      LEAD,
      STYLING,
      DETAILS.join('\n'),
      'No flaws visible in the photos. Condition could not be confirmed from the images, so please check before purchase.',
    ]);
    expect(problems(unsure, facts)).toEqual(['it tells the buyer the condition is not known']);
    const repaired = repairListing(unsure, facts, DEPOP_FORM);
    expect(repaired.description.split('\n\n').at(-1)).toBe('No flaws visible in the photos.');
    expect(failed(repaired, facts)).toEqual([]);
  });
});

describe('the code line is Listora’s', () => {
  it('takes out a code line the model wrote, however it is labeled', () => {
    for (const line of ['SKU: JR067', 'Item code: JR067', 'Code JR-067', 'sku: AJ-000184']) {
      const coded = listing([TITLE, LEAD, STYLING, DETAILS.join('\n'), CONDITION, line]);
      expect(failed(coded)).toEqual(['code_line']);
      expect(repairListing(coded, FACTS, DEPOP_FORM)).toEqual(WRITTEN);
    }
  });

  it("puts a client's code just above the hashtags when the scripts post the listing", () => {
    const posted = asPosted(repairListing(WRITTEN, FACTS, DEPOP_FORM), 'JR067').split('\n\n');
    expect(posted.at(-1)).toBe('#wrangler #corduroyshirt #70swestern');
    expect(posted.at(-2)).toBe('SKU: JR067');
    expect(posted.at(-3)).toBe(CONDITION);
    // With the app's measurements too, under the size: the list, the condition, the code, the
    // hashtags.
    const measured = withMeasurements(WRITTEN.description, ['• Pit to pit: 23"', '• Length: 29"']);
    const parts = asPosted({ ...WRITTEN, description: measured }, 'JR067').split('\n\n');
    expect(parts.at(-4)).toBe(
      [...DETAILS.slice(0, 2), '• Pit to pit: 23"', '• Length: 29"', ...DETAILS.slice(2)].join(
        '\n',
      ),
    );
    expect(parts.slice(-3)).toEqual([
      CONDITION,
      'SKU: JR067',
      '#wrangler #corduroyshirt #70swestern',
    ]);
  });

  it("writes no code into the copy itself, so the seller's own stock shows none in its draft", () => {
    const repaired = repairListing(WRITTEN, FACTS, DEPOP_FORM);
    expect(listingText(repaired)).not.toMatch(/\bSKU\b|\bcode\b/i);
    expect(listingText(repaired).split('\n\n').at(-1)).toBe('#wrangler #corduroyshirt #70swestern');
  });

  it('takes hashtags out of the Depop copy, where they are a field of their own', () => {
    const typed = listing([
      TITLE,
      LEAD,
      STYLING,
      DETAILS.join('\n'),
      CONDITION,
      '#wrangler #western',
    ]);
    expect(repairListing(typed, FACTS, DEPOP_FORM)).toEqual(WRITTEN);
  });
});

describe('every detail the item has, and nothing guessed', () => {
  it('writes in the details the copy left out, in the order of the list', () => {
    const bare = listing([
      'Brown Corduroy Western Shirt 🤎',
      'Okay, the pearl snaps on this one. A soft corduroy western shirt from the 70s with snap chest pockets.',
      STYLING,
      '• Pearl snap front',
      CONDITION,
    ]);
    expect(problems(bare)).toEqual([
      'the brand is missing',
      'the size is missing',
      'the material is missing',
    ]);
    const repaired = repairListing(bare, FACTS, DEPOP_FORM);
    expect(repaired.description.split('\n\n')[3]).toBe(
      ['• Brand: Wrangler', '• Size: L', '• Material: Cotton', '• Pearl snap front'].join('\n'),
    );
    expect(failed(repaired)).toEqual([]);
  });

  it('puts a missing detail after the one before it in the list', () => {
    const noMaterial = listing([
      TITLE,
      LEAD,
      STYLING,
      DETAILS.filter((line) => !line.startsWith('• Material')).join('\n'),
      CONDITION,
    ]);
    const repaired = repairListing(noMaterial, FACTS, DEPOP_FORM);
    expect(repaired.description.split('\n\n')[3]).toBe(
      [
        '• Brand: Wrangler',
        '• Size: Large',
        '• Material: Cotton',
        '• Color: Chocolate brown',
        '• Pearl snap front',
      ].join('\n'),
    );
  });

  it('makes a list for a copy that has none, under the chat and above the condition', () => {
    const prose = listing(
      [
        'A soft western shirt with pearl snaps for a 70s look. Wear it with flared jeans. Small bleach spot on the left sleeve and light fraying at the right cuff.',
      ],
      HASHTAGS,
    );
    const repaired = repairListing(prose, FACTS, POSHMARK_FORM);
    expect(repaired.description).toBe(
      [
        'A soft western shirt with pearl snaps for a 70s look. Wear it with flared jeans.',
        ['• Brand: Wrangler', '• Size: L', '• Material: Cotton', '• Color: Brown'].join('\n'),
        'Small bleach spot on the left sleeve and light fraying at the right cuff. Good preowned condition.',
      ].join('\n\n'),
    );
    expect(failed(repaired, FACTS, POSHMARK_FORM)).toEqual([]);
  });

  it('takes a detail said in the title line or a sentence as said, spelled out or not', () => {
    const facts = { ...FACTS, materials: ['spandex', 'viscose'], colors: ['green'] };
    const said = listing([
      'Wrangler Olive Western Shirt – Size Large 🤎',
      `${LEAD} A rayon and elastane blend with some stretch.`,
      STYLING,
      CONDITION,
    ]);
    expect(failed(said, facts)).toEqual([]);
  });

  it('takes out a measurement line, which is the seller’s to give, and reports one in a sentence', () => {
    const measured = listing([
      TITLE,
      LEAD,
      STYLING,
      [...DETAILS, '• Pit to pit: 23"', '• Length: 29 in'].join('\n'),
      CONDITION,
    ]);
    expect(problems(measured)).toEqual(['it gives a measurement, which only the seller knows']);
    expect(repairListing(measured, FACTS, DEPOP_FORM)).toEqual(WRITTEN);
    const inProse = listing([
      TITLE,
      `${LEAD} It measures about 23 inches across the chest.`,
      STYLING,
      DETAILS.join('\n'),
      CONDITION,
    ]);
    expect(failed(inProse)).toEqual(['nothing_guessed']);
    // A size is no measurement.
    expect(
      failed(
        { ...WRITTEN, description: WRITTEN.description.replace('Large', '32x30') },
        { ...FACTS, sizeLabel: '32x30' },
      ),
    ).toEqual([]);
  });
});

describe('searchable', () => {
  it("wants two of the item's keywords in the copy, or all of fewer", () => {
    const plain = listing([
      'Wrangler Brown Shirt – Size L 🤎',
      'Okay, this color. A soft brown button front with long sleeves.',
      'Wear it with jeans and boots.',
      DETAILS.slice(0, 4).join('\n'),
      CONDITION,
    ]);
    expect(problems(plain)).toEqual(["0 of the item's keywords are in the text; 2 are asked for"]);
    expect(failed(plain, { ...FACTS, keywords: [] })).toEqual([]);
    expect(failed(plain, { ...FACTS, keywords: ['brown shirt'] })).toEqual([]);
  });

  it('works them in as one line of the list when the copy has too few', () => {
    const plain = listing([
      'Wrangler Brown Shirt – Size L 🤎',
      'Okay, this color. A soft brown button front with long sleeves.',
      'Wear it with jeans and boots.',
      DETAILS.slice(0, 4).join('\n'),
      CONDITION,
    ]);
    const repaired = repairListing(plain, FACTS, DEPOP_FORM);
    expect(repaired.description.split('\n\n')[3]).toBe(
      [...DETAILS.slice(0, 4), '• Style: corduroy shirt / western / 70s'].join('\n'),
    );
    expect(failed(repaired)).toEqual([]);
  });
});

describe('alive', () => {
  const withLead = (lead: string, styling = STYLING) =>
    listing([TITLE, lead, styling, DETAILS.join('\n'), CONDITION]);

  it('reports a stock opener, filler, and a listing with no styling suggestion', () => {
    for (const opener of [
      'This is a brown corduroy western shirt with pearl snaps.',
      'Introducing a brown corduroy western shirt with pearl snaps.',
      'Elevate your look with this corduroy western shirt and its pearl snaps.',
      'Such a cute corduroy western shirt with pearl snaps.',
    ]) {
      expect(failed(withLead(opener))).toEqual(['alive']);
    }
    expect(problems(withLead(`${LEAD} A must-have for fall and a true wardrobe staple.`))).toEqual([
      'it uses filler: "must-have"',
    ]);
    expect(problems(withLead(LEAD, 'It is brown and has snaps.'))).toEqual([
      'it has no styling suggestion',
    ]);
    expect(problems(listing([TITLE, DETAILS.join('\n'), CONDITION]))).toEqual([
      'it has no lead: only details',
    ]);
  });

  it('takes no pair of jeans for a styling suggestion', () => {
    expect(problems(withLead(LEAD, 'A true pair of western classics.'))).toEqual([
      'it has no styling suggestion',
    ]);
    expect(failed(withLead(LEAD, 'Pair it with flared jeans.'))).toEqual([]);
  });

  it('tells listings that open alike', () => {
    expect(leadOpening(WRITTEN.description, DEPOP_FORM)).toBe('okay the');
    const descriptions = [
      WRITTEN.description,
      withLead('Soft as it looks. Brown corduroy with pearl snaps and a western yoke.').description,
      withLead('Made for a road trip. Corduroy, pearl snaps, and a western yoke.').description,
    ];
    expect(repeatedOpenings(descriptions, DEPOP_FORM)).toEqual([]);
    expect(
      repeatedOpenings(
        [...descriptions, withLead('Okay, the yoke on this western corduroy shirt.').description],
        DEPOP_FORM,
      ),
    ).toEqual(['okay the']);
  });
});

describe("the title line of Listora's default layout", () => {
  const title = 'Wrangler Brown Corduroy Pearl Snap Western Shirt Size L';

  it('opens a Depop copy that left it out, and leaves one that has it alone', () => {
    const untitled = listing([LEAD, STYLING, DETAILS.join('\n'), CONDITION]);
    const repaired = repairListing(untitled, FACTS, DEPOP_FORM, title);
    expect(repaired.description).toBe(`${title}\n\n${untitled.description}`);
    expect(repairListing(WRITTEN, FACTS, DEPOP_FORM, title)).toEqual(WRITTEN);
    // Nor is it said twice when the copy opens with it and runs straight on.
    const runOn = listing([`${title}!\n${LEAD}`, STYLING, DETAILS.join('\n'), CONDITION]);
    expect(repairListing(runOn, FACTS, DEPOP_FORM, title).description.split(title)).toHaveLength(2);
  });

  it("is not added under a seller's own layout, which may have none, nor on Poshmark", () => {
    const untitled = listing([LEAD, STYLING, DETAILS.join('\n'), CONDITION]);
    expect(repairListing(untitled, FACTS, DEPOP_FORM)).toEqual(untitled);
    expect(repairListing(untitled, FACTS, POSHMARK_FORM, title)).toEqual(untitled);
  });
});

describe('through the analysis', () => {
  /** An answer as a model in a hurry writes it: thin copy, five hashtags, a code line. */
  const hurried = answer({
    variants: {
      ...answer().variants,
      depop: {
        title: "Levi's 501s – Size M 💙",
        description: 'This is a classic pair of blue 501s.\n\nSKU: AN-000001',
        hashtags: ['levis', 'jeans', 'fashion', 'denim', 'vintage'],
      },
      poshmark: {
        title: "Levi's 501 Original Jeans Size M",
        description: 'A classic pair.\n\n#levis #jeans #fashion #denim #vintage',
      },
    },
  });
  const decode = (output: typeof hurried, ownStyle = false) =>
    decodeAnalysisAnswer(itemAnalysisSchema.parse(encodeAnalysisAnswer(output)), { ownStyle });

  it('leaves an answer that follows the rules exactly as the model wrote it', () => {
    expect(decode(answer()).variants).toEqual(answer().variants);
    expect(decode(answer(), true).variants.depop).toEqual(answer().variants.depop);
    expect(answer().variants.depop.description.endsWith(LISTING.body)).toBe(true);
  });

  it('holds the Depop draft to the rules, and makes the same listing for Poshmark, under the default', () => {
    const { depop, poshmark, ebay, mercari } = decode(hurried).variants;
    expect(depop.hashtags).toEqual(['levis', 'denim', 'vintage']);
    expect(depop.description).toBe(
      [
        // The title line, which the model wrote into the draft's title and left out here.
        "Levi's 501s – Size M 💙",
        'This is a classic pair of blue 501s.',
        ['• Material: Cotton / polyester', '• Style: straight leg / denim'].join('\n'),
        'Good preowned condition. Flaws: light fading at the knees.',
      ].join('\n\n'),
    );
    // Poshmark's is made from Depop's, whatever the model wrote there: its title is a field, so
    // there is no title line, and the details it gave are in the list; the hashtags end it.
    expect(poshmark).toEqual({
      title: hurried.variants.poshmark.title,
      description: [
        'This is a classic pair of blue 501s.',
        [
          "• Brand: Levi's",
          '• Size: M',
          '• Material: Cotton / polyester',
          '• Style: straight leg / denim',
        ].join('\n'),
        'Good preowned condition. Flaws: light fading at the knees.',
        '#levis #denim #vintage',
      ].join('\n\n'),
    });
    // The other marketplaces' copy is the model's.
    expect({ ebay, mercari }).toEqual({
      ebay: answer().variants.ebay,
      mercari: answer().variants.mercari,
    });
  });

  it("holds the Poshmark draft to them too under a seller's own layout, with the same three hashtags", () => {
    const { depop, poshmark, ebay, mercari } = decode(hurried, true).variants;
    // A seller's own layout may have no title line, so none is added.
    expect(depop.description.startsWith('This is a classic pair of blue 501s.')).toBe(true);
    expect(depop.hashtags).toEqual(['levis', 'denim', 'vintage']);
    expect(poshmark.description).toBe(
      [
        'A classic pair.',
        [
          "• Brand: Levi's",
          '• Size: M',
          '• Material: Cotton / polyester',
          '• Color: Blue',
          '• Style: straight leg / denim',
        ].join('\n'),
        'Good preowned condition. Flaws: light fading at the knees.',
        '#levis #denim #vintage',
      ].join('\n\n'),
    );
    expect(poshmarkListing(poshmark.description).hashtags).toEqual(depop.hashtags);
    expect(poshmark.title).toBe(hurried.variants.poshmark.title);
    expect({ ebay, mercari }).toEqual({
      ebay: answer().variants.ebay,
      mercari: answer().variants.mercari,
    });
  });

  it("gives Poshmark the room Depop has not: chat Depop's limit takes out stays there", () => {
    const extra = 'They hang just right and feel soft from the first wear. '.repeat(9).trim();
    const chatty = answer();
    const [title = '', lead = '', ...rest] = chatty.variants.depop.description.split('\n\n');
    chatty.variants.depop.description = [title, `${lead} ${extra}`, ...rest].join('\n\n');
    chatty.variants.poshmark.description = '';
    const { depop, poshmark } = decode(chatty).variants;
    expect(depop.description).not.toContain(extra);
    expect(listingText(depop).length).toBeLessThanOrEqual(DEPOP_COPY_LENGTH);
    expect(poshmark.description).toBe(
      listingText({
        description: [`${lead} ${extra}`, ...rest].join('\n\n'),
        hashtags: depop.hashtags,
      }),
    );
    expect(poshmark.description.length).toBeLessThanOrEqual(POSHMARK_DRAFT_LENGTH);
  });

  it('takes only a title line out of Poshmark’s, never a lead that ends without a full stop', () => {
    const titles = ["Levi's 501s", "Levi's 501 Straight Leg Jeans"];
    expect(withoutTitleLine(answer().variants.depop.description, titles)).toBe(LISTING.body);
    expect(withoutTitleLine(`Levi's Straight Leg 501 💙\n\n${LISTING.body}`, titles)).toBe(
      LISTING.body,
    );
    const lead = `Soft, slouchy, and so easy 💙\n\n${LISTING.body}`;
    expect(withoutTitleLine(lead, titles)).toBe(lead);
    expect(withoutTitleLine(LISTING.body, titles)).toBe(LISTING.body);
  });

  it('makes Poshmark’s from Depop’s when an answer in a seller’s own layout has none', () => {
    const none = answer();
    none.variants.poshmark.description = '';
    expect(decode(none, true).variants.poshmark).toEqual(answer().variants.poshmark);
  });

  it('leaves the item’s own title and description, which no rule here is about', () => {
    expect(decode(hurried).description.value).toBe(answer().description.value);
    expect(decode(hurried).title.value).toBe(answer().title.value);
    // An item with no flaw gets none written in.
    const clean = decode(answer({ ...attributes({ flaws: null }), variants: hurried.variants }));
    expect(clean.variants.depop.description).not.toContain('Flaws');
  });
});
