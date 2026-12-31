import { describe, expect, it } from 'vitest';

import {
  DEFAULT_DEPOP_DESCRIPTION_STYLE,
  DESCRIPTION_STYLE_LAYOUTS,
  DETAILS_LIST_DEPOP_DESCRIPTION_STYLE,
  MAX_DESCRIPTION_STYLE_LENGTH,
} from './description-style.ts';
import {
  checkListing,
  DEPOP_FORM,
  listingText,
  repairListing,
  type ListingFacts,
} from './listing-rules.ts';
import {
  CODE_LINE_RESERVE,
  DEPOP_COPY_LENGTH,
  DEPOP_DRAFT_LENGTH,
  depopDescription,
  EMAIL_ADDRESS,
  fitVintedCopy,
  HASHTAG,
  LISTING_HASHTAGS,
  MARKETPLACE_COPY_LIMITS,
  POSHMARK_DRAFT_LENGTH,
  VINTED_COPY_LIMITS,
  VINTED_DRAFT_LENGTH,
} from './marketplace-copy.ts';

/** The invented example a layout ends with: its description and its hashtags. */
function exampleOf(style: string): { description: string; lines: string[]; hashtags: string[] } {
  const [, example = ''] = style.split('Example (an invented item):\n');
  const [description = '', tags = ''] = example.split('\n\nHashtags for it: ');
  return {
    description,
    lines: description.split('\n'),
    hashtags: tags.split(', ').map((tag) => tag.trim()),
  };
}

describe('description style layouts', () => {
  it("offers Listora's default first, then the details list, each with its own id", () => {
    expect(DESCRIPTION_STYLE_LAYOUTS.map((layout) => layout.id)).toEqual([
      'default',
      'details_list',
    ]);
    expect(DESCRIPTION_STYLE_LAYOUTS[0]?.depop).toBe(DEFAULT_DEPOP_DESCRIPTION_STYLE);
    expect(DESCRIPTION_STYLE_LAYOUTS[1]?.depop).toBe(DETAILS_LIST_DEPOP_DESCRIPTION_STYLE);
    expect(new Set(DESCRIPTION_STYLE_LAYOUTS.map((layout) => layout.depop)).size).toBe(2);
  });

  it('says where each layout is used: the default on Depop and Poshmark, the details list on all three', () => {
    const [byDefault, detailsList] = DESCRIPTION_STYLE_LAYOUTS;
    // Listora's default shapes the listing on Depop and Poshmark; a layout saved as the
    // seller's own is used on every site that takes one.
    expect(byDefault?.summary).toMatch(/and 3 hashtags\. Used on Depop and Poshmark\.$/);
    expect(detailsList?.summary).toMatch(/Used on Depop, Poshmark, and Vinted\.$/);
  });

  it('keeps every layout a style a seller can save: trimmed, and within the limit', () => {
    for (const layout of DESCRIPTION_STYLE_LAYOUTS) {
      expect(layout.depop).toBe(layout.depop.trim());
      // UTF-16 units, never fewer than the code points the server and the column count.
      expect(layout.depop.length).toBeLessThanOrEqual(MAX_DESCRIPTION_STYLE_LENGTH);
      expect(layout.name).not.toBe('');
      expect(layout.summary).not.toBe('');
    }
  });
});

describe('the details-list layout', () => {
  const example = exampleOf(DETAILS_LIST_DEPOP_DESCRIPTION_STYLE);

  it('asks for a title line, a short paragraph, the details list, and three hashtags', () => {
    const style = DETAILS_LIST_DEPOP_DESCRIPTION_STYLE;
    for (const part of [
      'A title line',
      '2 or 3 sentences',
      '"• Brand: …"',
      '"• Size: …"',
      '"• Material: …"',
      '"• Condition: …"',
      'Hashtags: exactly 3',
    ]) {
      expect(style).toContain(part);
    }
    // The details come in the order a buyer checks them.
    const order = ['• Brand', '• Size', '• Material', '• Condition'].map((line) =>
      style.indexOf(`"${line}`),
    );
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('leaves the measurements and the code line to Listora', () => {
    expect(DETAILS_LIST_DEPOP_DESCRIPTION_STYLE).toContain(
      "Listora adds the seller's measurements to the end of this list itself",
    );
    expect(DETAILS_LIST_DEPOP_DESCRIPTION_STYLE).toContain('Never write an item code or a SKU');
    expect(example.description).not.toMatch(/\bSKU\b|\d+(\.\d+)?\s*(?:"|in\b|inches|cm\b)/i);
  });

  it('shows an example that follows its own rules', () => {
    const [title, blank, paragraph, gap, ...details] = example.lines;
    expect(title).toMatch(/ Size [A-Z0-9]+$/);
    expect(title).not.toMatch(/[#\p{Extended_Pictographic}]/u);
    expect([blank, gap]).toEqual(['', '']);
    // Two or three sentences.
    const sentences = (paragraph ?? '').split(/(?<=\.)\s+/).filter((text) => text !== '');
    expect(sentences.length).toBeGreaterThanOrEqual(2);
    expect(sentences.length).toBeLessThanOrEqual(3);
    // The list ends the description, so the measurements Listora adds land at its end.
    expect(details.map((line) => line.split(':')[0])).toEqual([
      '• Brand',
      '• Size',
      '• Material',
      '• Condition',
    ]);
    expect(example.hashtags).toHaveLength(3);
    expect(example.hashtags.length).toBeLessThanOrEqual(MARKETPLACE_COPY_LIMITS.depop.hashtags);
    for (const tag of example.hashtags) expect(tag).toMatch(HASHTAG);
  });

  it('leaves room in a draft for the measurements and the code line', () => {
    const hashtags = example.hashtags.map((tag) => `#${tag}`).join(' ');
    const draft = `${example.description}\n\n${hashtags}`;
    // Five measurement lines of the longest kind ("• Pit to pit: 21.25\"").
    const measurements = 5 * '\n• Pit to pit: 21.25"'.length;
    expect(draft.length + measurements).toBeLessThanOrEqual(DEPOP_DRAFT_LENGTH);
    expect(example.description.length).toBeGreaterThanOrEqual(350);
    expect(example.description.length).toBeLessThanOrEqual(600);
  });
});

/**
 * A description in a seller's style as each site takes it (`ITEM_ANALYSIS_SYSTEM`, "Description
 * style"): Depop keeps the title line in the description and the hashtags apart; Poshmark and
 * the item's own copy (Vinted's) take the title line as the title and end the description with
 * the hashtags.
 */
function onEachSite(styled: { description: string; hashtags: readonly string[] }) {
  const [titleLine = '', ...rest] = styled.description.split('\n\n');
  const withTitleField = {
    title: titleLine,
    description: depopDescription(rest.join('\n\n'), styled.hashtags),
  };
  return {
    depop: depopDescription(styled.description, styled.hashtags),
    poshmark: withTitleField,
    vinted: withTitleField,
  };
}

/** Five measurement lines of the longest kind, as Listora adds them to a details list. */
const MEASUREMENT_LINES = 5 * '\n• Pit to pit: 21.25"'.length;

/**
 * `description` with the measurement lines where the app writes them (`MeasurementCopy` in the
 * app's Core): right under the details list's size line, or after the list's last line when it
 * has no size line.
 */
function withMeasurements(description: string, measurements: readonly string[]): string {
  const lines = description.split('\n');
  const size = lines.findIndex((line) => line.startsWith('• Size: '));
  const after = size === -1 ? lines.findLastIndex((line) => line.startsWith('• ')) : size;
  lines.splice(after + 1, 0, ...measurements);
  return lines.join('\n');
}

/** Invented items written in the details-list layout, none of them a real listing's text. */
const INVENTED_ITEMS = [
  exampleOf(DETAILS_LIST_DEPOP_DESCRIPTION_STYLE),
  {
    // A long title line, a long material, and two flaws: the layout at its fullest.
    description: [
      'Eddie Bauer Forest Green Quilted Goose Down Zip Front Puffer Vest Size XL',
      'A warm quilted puffer vest in a deep forest green with a smooth nylon shell. It has a stand collar, a full zip front with a snap storm flap, two zip hand pockets, and an elastic hem that keeps the heat in. Great for layering over a flannel or a hoodie on a cold weekend outdoors.',
      [
        '• Brand: Eddie Bauer',
        '• Size: Extra Large',
        '• Material: 100% nylon shell, 80% goose down / 20% feather fill',
        '• Condition: Preowned, with a small mark on the left pocket and light wear at the hem',
      ].join('\n'),
    ].join('\n\n'),
    hashtags: ['eddiebauer', 'puffervest', 'outdoor'],
  },
  {
    // No tag to read: the lines whose value the photos do not show are left out.
    description: [
      'Cream Cable Knit Crew Neck Sweater Size M',
      'A chunky cable knit sweater in a soft cream. It has a ribbed crew neck, ribbed cuffs, and a relaxed fit through the body. Cozy with jeans for a classic fall look.',
      ['• Size: Medium', '• Condition: Preowned, with light pilling under the arms'].join('\n'),
    ].join('\n\n'),
    hashtags: ['sweater', 'cableknit', 'cozy'],
  },
];

describe('the details-list layout on Poshmark and Vinted', () => {
  it("takes the title line as the title, within each site's title limit", () => {
    for (const item of INVENTED_ITEMS) {
      const { depop, poshmark, vinted } = onEachSite(item);
      // Depop has no title field, so the title line opens its description.
      expect(depop.startsWith(`${poshmark.title}\n\n`)).toBe(true);
      expect(poshmark.title).toMatch(/ Size [A-Z0-9]+$/);
      expect(poshmark.title.length).toBeLessThanOrEqual(MARKETPLACE_COPY_LIMITS.poshmark.title);
      expect(vinted.title.length).toBeGreaterThanOrEqual(3);
      expect(vinted.title.length).toBeLessThanOrEqual(VINTED_COPY_LIMITS.title);
      // The description starts at the paragraph: the title is never said twice.
      expect(poshmark.description).not.toContain(poshmark.title);
    }
  });

  it('ends the description with the three hashtags, where neither site has a field for them', () => {
    expect(MARKETPLACE_COPY_LIMITS.poshmark.hashtags).toBe(0);
    expect(VINTED_COPY_LIMITS.hashtags).toBe(0);
    for (const item of INVENTED_ITEMS) {
      const { poshmark, vinted } = onEachSite(item);
      expect(item.hashtags).toHaveLength(3);
      for (const tag of item.hashtags) expect(tag).toMatch(HASHTAG);
      const last = poshmark.description.split('\n\n').at(-1);
      expect(last).toBe(item.hashtags.map((tag) => `#${tag}`).join(' '));
      // The details list stays the last bulleted part: the measurements land in it.
      expect(poshmark.description.split('\n\n').at(-2)).toMatch(/^• /);
      expect(vinted.description).toBe(poshmark.description);
    }
  });

  it("tags only the item's own brand, as Vinted's rules ask", () => {
    for (const item of INVENTED_ITEMS) {
      const brand = /^• Brand: (.+)$/m.exec(item.description)?.[1];
      const squashed = brand?.toLowerCase().replace(/[^a-z0-9]/g, '');
      const brands = ['madewell', 'eddiebauer', 'levis'];
      expect(item.hashtags.filter((tag) => brands.includes(tag))).toEqual(
        squashed === undefined ? [] : [squashed],
      );
    }
  });

  it("fits each site's description with the measurements, and Vinted's code line", () => {
    for (const item of INVENTED_ITEMS) {
      const { depop, poshmark, vinted } = onEachSite(item);
      expect(depop.length + MEASUREMENT_LINES).toBeLessThanOrEqual(DEPOP_DRAFT_LENGTH);
      // Poshmark keeps the item's code in its private SKU field, so only the measurements
      // come off its limit.
      expect(poshmark.description.length).toBeLessThanOrEqual(POSHMARK_DRAFT_LENGTH);
      // Vinted's description ends with the code line the scripts add.
      expect(vinted.description.length).toBeLessThanOrEqual(VINTED_DRAFT_LENGTH);
      // Within Vinted's form already, so the fit after the AI answers changes nothing.
      expect(fitVintedCopy(vinted)).toEqual(vinted);
    }
  });

  it('takes the measurements right under the size of the details list on all three sites', () => {
    const measurements = ['• Pit to pit: 21.25"', '• Length: 27.5"', '• Waist: 40 cm'];
    for (const item of INVENTED_ITEMS) {
      const { depop, poshmark, vinted } = onEachSite(item);
      const hashtags = item.hashtags.map((tag) => `#${tag}`).join(' ');
      for (const description of [depop, poshmark.description, vinted.description]) {
        const written = withMeasurements(description, measurements);
        // Inside the list, which the hashtags still follow to end the copy.
        const parts = written.split('\n\n');
        expect(parts.at(-1)).toBe(hashtags);
        const list = parts.at(-2)?.split('\n') ?? [];
        expect(list[0]).toMatch(/^• (Brand|Size): /);
        // Every invented item states its size: the measurements are the lines right under it,
        // and the condition still ends the list.
        const size = list.findIndex((line) => line.startsWith('• Size: '));
        expect(size).toBeGreaterThanOrEqual(0);
        expect(list.slice(size + 1, size + 4)).toEqual(measurements);
        expect(list.at(-1)).toMatch(/^• Condition: /);
      }
      // Each stays inside its site's limit, Vinted's with the longest code line after it.
      const most = Array.from({ length: 5 }, () => '• Pit to pit: 999.99 cm');
      expect(withMeasurements(depop, most).length).toBeLessThanOrEqual(
        MARKETPLACE_COPY_LIMITS.depop.description - CODE_LINE_RESERVE,
      );
      expect(withMeasurements(poshmark.description, most).length).toBeLessThanOrEqual(
        MARKETPLACE_COPY_LIMITS.poshmark.description,
      );
      expect(
        withMeasurements(vinted.description, most).length + CODE_LINE_RESERVE,
      ).toBeLessThanOrEqual(VINTED_COPY_LIMITS.description);
    }
  });

  it('writes nothing a site forbids: no contact details, links, codes, or measurements', () => {
    for (const item of INVENTED_ITEMS) {
      const { poshmark } = onEachSite(item);
      const copy = `${poshmark.title}\n${poshmark.description}`;
      expect(copy).not.toMatch(EMAIL_ADDRESS);
      expect(copy).not.toMatch(/https?:|www\.|\bSKU\b|\d+(\.\d+)?\s*(?:"|in\b|inches|cm\b)/i);
    }
  });
});

/** What an analysis would have found out about the default layout's invented example. */
const EXAMPLE_FACTS: ListingFacts = {
  brand: "Levi's",
  productName: null,
  subcategory: 'jackets',
  sizeLabel: 'M',
  colors: ['blue'],
  pattern: 'solid',
  materials: ['cotton'],
  condition: 'pre_owned_good',
  conditionNotes: null,
  flaws: ['Light fading at the cuffs', 'Small mark inside the collar'],
  keywords: ['trucker jacket', 'light wash', '90s'],
};

describe("Listora's default layout", () => {
  const style = DEFAULT_DEPOP_DESCRIPTION_STYLE;
  const example = exampleOf(style);
  const listing = { description: example.description, hashtags: example.hashtags };

  it('asks for every part of a listing, in order: title line, lead, styling, details, condition', () => {
    const parts = [
      '1. A title line',
      '2. The lead',
      '3. The styling',
      '4. A details list',
      '"• Brand: …"',
      '"• Size: …"',
      '"• Material: …"',
      '"• Color: …"',
      '5. The condition',
      'every flaw named plainly with where it is',
      'Hashtags: exactly 3',
    ];
    for (const part of parts) expect(style).toContain(part);
    const order = parts.map((part) => style.indexOf(part));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it('leaves the measurements to the seller, and never says the condition is unknown', () => {
    expect(style).toContain("Listora adds the seller's measurements under the size itself");
    expect(style).toContain('never write or guess a\n   measurement');
    expect(style).toContain(
      'Never write that the condition is unknown, unclear, or not confirmed.',
    );
    expect(example.description).not.toMatch(/\bSKU\b|\d+(\.\d+)?\s*(?:"|in\b|inches|cm\b)/i);
  });

  it('shows an example that passes every listing rule, with exactly three hashtags', () => {
    expect(example.hashtags).toHaveLength(LISTING_HASHTAGS);
    for (const tag of example.hashtags) expect(tag).toMatch(HASHTAG);
    expect(checkListing(listing, EXAMPLE_FACTS, DEPOP_FORM).filter((check) => !check.pass)).toEqual(
      [],
    );
    // So the repair step has nothing to do to it.
    expect(repairListing(listing, EXAMPLE_FACTS, DEPOP_FORM)).toEqual(listing);
  });

  it('shows an example that fits Depop with five measurements and the longest code line', () => {
    const text = listingText(listing);
    expect(text.length).toBeLessThanOrEqual(DEPOP_COPY_LENGTH);
    expect(text.length + MEASUREMENT_LINES + CODE_LINE_RESERVE).toBeLessThanOrEqual(
      MARKETPLACE_COPY_LIMITS.depop.description,
    );
    // Within the length it aims at.
    expect(text.length).toBeGreaterThanOrEqual(600);
    expect(text.length).toBeLessThanOrEqual(780);
  });

  it('takes the measurements right under the size of its details list, above the condition', () => {
    const measurements = ['• Pit to pit: 21.25"', '• Length: 27.5"'];
    const parts = withMeasurements(example.description, measurements).split('\n\n');
    expect(parts.at(-2)?.split('\n').slice(0, 5)).toEqual([
      "• Brand: Levi's",
      '• Size: Medium',
      ...measurements,
      '• Material: 100% cotton',
    ]);
    expect(parts.at(-1)).toMatch(/^Good preowned condition, with light fading at the cuffs/);
  });
});
