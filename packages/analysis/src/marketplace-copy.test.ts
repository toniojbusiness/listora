import { describe, expect, it } from 'vitest';

import { analyzeItem } from './analyze.ts';
import {
  CODE_LINE_RESERVE,
  fitDescription,
  fitTitle,
  fitVintedCopy,
  MARKETPLACE_COPY_LIMITS,
  MEASUREMENT_LINES_RESERVE,
  POSHMARK_DRAFT_LENGTH,
  VINTED_COPY_LIMITS,
  VINTED_DRAFT_LENGTH,
} from './marketplace-copy.ts';
import { decodeAnalysisAnswer, encodeAnalysisAnswer, itemAnalysisSchema } from './output-schema.ts';
import { analysisFixture, answer, client, tagInput } from './test-support.ts';

/** Invented items only: none of this is a real listing's text. */
const HASHTAGS = '#northfield #shirtjacket #workwear';
const DETAILS = [
  '• Brand: Northfield',
  '• Size: Large',
  '• Material: 100% cotton',
  '• Condition: Preowned, with a small mark on the left cuff',
].join('\n');
const OPENING = 'A heavy cotton shirt jacket in a faded rust red.';

/** Whole words, `length` characters of them. */
function words(length: number): string {
  const text = 'soft brushed cotton twill with a relaxed boxy fit '.repeat(
    Math.ceil(length / 50) + 1,
  );
  const cut = text.slice(0, length);
  // End on a letter, so the last word is whole and the length exact.
  return cut.endsWith(' ') ? `${cut.slice(0, -1)}y` : cut;
}

/**
 * A description in the details-list layout as Vinted takes it, exactly `length` characters: a
 * paragraph of sentences, the details list, and the three hashtags.
 */
function layoutDescription(length: number): string {
  const rest = `\n\n${DETAILS}\n\n${HASHTAGS}`;
  let paragraph = OPENING;
  const sentence = ' It has a point collar and two chest pockets with snaps.';
  while (paragraph.length + sentence.length + rest.length + 40 < length) paragraph += sentence;
  // The last sentence takes whatever is left, to the character.
  const left = length - paragraph.length - rest.length - ' '.length - '.'.length;
  return `${paragraph} ${words(left)}.${rest}`;
}

/** The description as the scripts send it to Vinted, with the longest code line. */
function withCodeLine(description: string): string {
  return `${description}\n\nSKU: ${'J'.repeat(64)}`;
}

/**
 * Five measurements of the longest kind, written where the app writes them: right under the
 * list's size line, or after its last bulleted line when it has none.
 */
function withMeasurements(description: string): string {
  const lines = description.split('\n');
  const size = lines.findIndex((line) => line.startsWith('• Size: '));
  const after = size === -1 ? lines.findLastIndex((line) => line.startsWith('• ')) : size;
  lines.splice(after + 1, 0, ...Array.from({ length: 5 }, () => '• Pit to pit: 999.99 cm'));
  return lines.join('\n');
}

describe("the room Listora's own lines take", () => {
  it('keeps the code line and five measurement lines inside each limit', () => {
    expect(CODE_LINE_RESERVE).toBe('\n\nSKU: '.length + 64);
    expect(MEASUREMENT_LINES_RESERVE).toBe(5 * '\n• Pit to pit: 999.99 cm'.length);
    expect(VINTED_DRAFT_LENGTH).toBe(
      VINTED_COPY_LIMITS.description - CODE_LINE_RESERVE - MEASUREMENT_LINES_RESERVE,
    );
    // Poshmark keeps the code in its private SKU field, so only the measurements come off.
    expect(POSHMARK_DRAFT_LENGTH).toBe(
      MARKETPLACE_COPY_LIMITS.poshmark.description - MEASUREMENT_LINES_RESERVE,
    );
  });
});

describe('fitTitle', () => {
  const limit = VINTED_COPY_LIMITS.title;

  it('leaves a title at the limit exactly as written', () => {
    const title = `${words(limit - ' Size XL'.length)} Size XL`;
    expect(title).toHaveLength(limit);
    expect(fitTitle(title, limit)).toBe(title);
  });

  it('shortens a title one over the limit between words, and keeps the brand, type, and size', () => {
    const middle = words(limit + 1 - 'Northfield '.length - ' Chore Jacket Size XL'.length);
    const title = `Northfield ${middle} Chore Jacket Size XL`;
    expect(title).toHaveLength(limit + 1);
    const fitted = fitTitle(title, limit);
    expect(fitted.length).toBeLessThanOrEqual(limit);
    expect(fitted.startsWith('Northfield ')).toBe(true);
    expect(fitted.endsWith(' Chore Jacket Size XL')).toBe(true);
    // Only whole words went: every word left is a word of the title, in its order.
    const original = title.split(' ');
    const kept = fitted.split(' ');
    expect(kept.every((word) => original.includes(word))).toBe(true);
    expect(original.slice(0, kept.length - 4)).toEqual(kept.slice(0, -4));
  });

  it('drops the words before the item type, the last first, and leaves no loose dash', () => {
    const title =
      'Northfield Rust Red Heavy Cotton Twill Snap Front Double Pocket Relaxed Fit - Chore Jacket Size XL';
    expect(fitTitle(title, 60)).toBe('Northfield Rust Red Heavy Cotton Twill Chore Jacket Size XL');
    expect(fitTitle('Northfield Rust Red Chore Jacket – Size XL', 34)).toBe(
      'Northfield Chore Jacket – Size XL',
    );
  });

  it('cuts a title without a size ending at its last whole word', () => {
    expect(fitTitle('Northfield rust red chore jacket, heavy cotton twill', 34)).toBe(
      'Northfield rust red chore jacket',
    );
    expect(fitTitle('Northfield rust red chore jacket / heavy', 35)).toBe(
      'Northfield rust red chore jacket',
    );
  });

  it('never goes over the limit, even for one long word', () => {
    expect(fitTitle('x'.repeat(120), limit)).toHaveLength(limit);
    expect(fitTitle(`${'x'.repeat(120)} Size M`, limit).length).toBeLessThanOrEqual(limit);
  });
});

describe('fitDescription', () => {
  const limit = VINTED_DRAFT_LENGTH;

  it('leaves a description at the limit exactly as written', () => {
    const description = layoutDescription(limit);
    expect(description).toHaveLength(limit);
    expect(fitDescription(description, limit)).toBe(description);
  });

  it('re-fits a description one over the limit: whole sentences go, the list and hashtags stay', () => {
    const description = layoutDescription(limit + 1);
    expect(description).toHaveLength(limit + 1);
    const fitted = fitDescription(description, limit);
    expect(fitted.length).toBeLessThanOrEqual(limit);
    // The three hashtags still end it, and the details list is whole, flaw and all.
    expect(fitted.endsWith(`\n\n${DETAILS}\n\n${HASHTAGS}`)).toBe(true);
    // What is left of the paragraph is its own sentences, from the first on: nothing cut short.
    const paragraph = fitted.split('\n\n')[0] ?? '';
    expect(description.startsWith(paragraph)).toBe(true);
    expect(paragraph.startsWith(OPENING)).toBe(true);
    expect(paragraph.endsWith('.')).toBe(true);
  });

  it('leaves room for the measurements and the code line after a re-fit', () => {
    for (const over of [0, 1, 500]) {
      const fitted = fitDescription(layoutDescription(limit + over), limit);
      const sent = withCodeLine(withMeasurements(fitted));
      expect(sent.length).toBeLessThanOrEqual(VINTED_COPY_LIMITS.description);
      expect(sent).toContain(HASHTAGS);
      expect(sent.endsWith(`SKU: ${'J'.repeat(64)}`)).toBe(true);
    }
  });

  it('drops a sentence about the condition only after the others', () => {
    const description = [
      'A heavy cotton shirt jacket. There is light wear at the cuffs. Great for layering. Easy to wear open over a tee.',
      HASHTAGS,
    ].join('\n\n');
    expect(fitDescription(description, 100)).toBe(
      `A heavy cotton shirt jacket. There is light wear at the cuffs.\n\n${HASHTAGS}`,
    );
    expect(fitDescription(description, 70)).toBe(`A heavy cotton shirt jacket.\n\n${HASHTAGS}`);
  });

  it('cuts the first sentence between words once it is all that is left of the prose', () => {
    const description = `A heavy cotton shirt jacket in a faded rust red, with snaps.\n\n${DETAILS}\n\n${HASHTAGS}`;
    const rest = `\n\n${DETAILS}\n\n${HASHTAGS}`;
    const fitted = fitDescription(description, rest.length + 30);
    expect(fitted).toBe(`A heavy cotton shirt jacket in${rest}`);
    // A comma the cut would leave at the end goes too.
    expect(fitDescription(description, rest.length + 48)).toBe(
      `A heavy cotton shirt jacket in a faded rust red${rest}`,
    );
  });

  it('keeps a code line a description carries, and the hashtags, before anything else', () => {
    const description = `${OPENING} It has snaps.\n\n${DETAILS}\n\n${HASHTAGS}\n\nSKU: NF001`;
    const fitted = fitDescription(description, 80);
    expect(fitted.length).toBeLessThanOrEqual(80);
    expect(fitted.endsWith(`${HASHTAGS}\n\nSKU: NF001`)).toBe(true);
    // The list gives way only now, its last lines first.
    expect(fitted).toBe(`A\n\n• Brand: Northfield\n\n${HASHTAGS}\n\nSKU: NF001`);
  });

  it('never goes over the limit, whatever the text', () => {
    for (const text of [
      'x'.repeat(3_000),
      `${words(2_500)}\n\n${HASHTAGS}`,
      layoutDescription(4_000),
    ]) {
      for (const max of [1, 40, 200, limit]) {
        expect(fitDescription(text, max).length).toBeLessThanOrEqual(max);
      }
    }
  });
});

describe("the item's own copy after the AI answers", () => {
  // Over Vinted's 100, within the 120 the answer's schema allows the item's own title.
  const title = `Northfield ${words(80)} Chore Jacket Size XL`;
  const description = layoutDescription(VINTED_DRAFT_LENGTH + 300);

  it("holds the answer's title and description to Vinted's form when it is decoded", () => {
    const wire = encodeAnalysisAnswer(
      answer({
        title: { value: title, confidence: 0.9 },
        description: { value: description, confidence: 0.8 },
      }),
    );
    // The schema takes the answer: copy over Vinted's lengths is never a failed analysis.
    const decoded = decodeAnalysisAnswer(itemAnalysisSchema.parse(wire));
    expect(decoded.title).toEqual({ value: fitTitle(title, 100), confidence: 0.9 });
    expect(decoded.title.value.length).toBeLessThanOrEqual(VINTED_COPY_LIMITS.title);
    expect(decoded.description.confidence).toBe(0.8);
    expect(decoded.description.value.length).toBeLessThanOrEqual(VINTED_DRAFT_LENGTH);
    expect(decoded.description.value.endsWith(`\n\n${DETAILS}\n\n${HASHTAGS}`)).toBe(true);
    // The marketplaces' own drafts are not touched.
    expect(decoded.variants).toEqual(answer().variants);
  });

  it('leaves copy within the lengths as the model wrote it', () => {
    const own = { title: answer().title.value, description: answer().description.value };
    expect(fitVintedCopy(own)).toEqual(own);
  });

  it('reaches the item through the analysis, with the fake AI', async () => {
    const input = tagInput();
    const fixture = analysisFixture(
      answer({
        title: { value: title, confidence: 0.9 },
        description: { value: description, confidence: 0.8 },
      }),
    );
    const { ai } = client({ fixture });
    const { result, attempts } = await analyzeItem(ai, input, { tier: 'standard' });
    expect(attempts).toBe(1);
    const own = result.details;
    expect(own.title?.value.length).toBeLessThanOrEqual(VINTED_COPY_LIMITS.title);
    expect(own.title?.value.endsWith(' Chore Jacket Size XL')).toBe(true);
    expect(own.description?.value.length).toBeLessThanOrEqual(VINTED_DRAFT_LENGTH);
    expect(own.description?.value.endsWith(HASHTAGS)).toBe(true);
    expect(own.description?.value).toContain(DETAILS);
  });
});
