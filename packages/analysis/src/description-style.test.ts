import { describe, expect, it } from 'vitest';

import {
  DEFAULT_DEPOP_DESCRIPTION_STYLE,
  DESCRIPTION_STYLE_LAYOUTS,
  DETAILS_LIST_DEPOP_DESCRIPTION_STYLE,
  MAX_DESCRIPTION_STYLE_LENGTH,
} from './description-style.ts';
import { DEPOP_DRAFT_LENGTH, HASHTAG, MARKETPLACE_COPY_LIMITS } from './marketplace-copy.ts';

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

describe("Listora's default layout", () => {
  it('shows an example within the draft length, with 4 or 5 hashtags', () => {
    const example = exampleOf(DEFAULT_DEPOP_DESCRIPTION_STYLE);
    expect(example.hashtags.length).toBeGreaterThanOrEqual(4);
    expect(example.hashtags.length).toBeLessThanOrEqual(MARKETPLACE_COPY_LIMITS.depop.hashtags);
    expect(example.description.length).toBeLessThanOrEqual(DEPOP_DRAFT_LENGTH);
  });
});
