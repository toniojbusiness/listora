import { AiProviderError, type AiProvider, type ProviderRequest } from '@listora/ai';
import { describe, expect, it, vi } from 'vitest';

import { analyzeItem } from './analyze.ts';
import {
  LISTING_REWRITE_OUTPUT_NAME,
  LISTING_REWRITE_SYSTEM,
  REWRITE_LENGTH,
  REWRITE_TIMEOUT_MS,
  rewriteOpening,
} from './listing-rewrite.ts';
import {
  checkListing,
  DEPOP_FORM,
  listingText,
  POSHMARK_FORM,
  poshmarkListing,
  writingProblems,
} from './listing-rules.ts';
import { DEPOP_COPY_LENGTH } from './marketplace-copy.ts';
import {
  decodeAnalysisAnswer,
  encodeAnalysisAnswer,
  ITEM_ANALYSIS_OUTPUT_NAME,
  itemAnalysisSchema,
  listingFactsOf,
  type ItemAnalysisOutput,
} from './output-schema.ts';
import { answer, attributes, client, LISTING, tagInput } from './test-support.ts';

// Invented copy throughout; no real listing's text.
const TITLE_LINE = "Levi's 501 Original Straight Leg Jeans – Size M 💙";
const [LEAD, STYLING, DETAILS, CONDITION] = LISTING.body.split('\n\n') as [
  string,
  string,
  string,
  string,
];
const TAGS = '#levis #501jeans #straightleg';
/** Problems: a stock opener, filler, and nothing about how to wear it. */
const WEAK_LEAD = 'This is a classic pair of denim 501s with a straight leg. A must-have.';
const NEW_LEAD =
  "Okay, these fit like you've owned them for years. Blue denim with a straight leg.";
const NEW_STYLING = 'Wear them with a white tee and beat-up sneakers for a slow Sunday.';

/** The answer with this Depop copy: `chat` between the title line and the facts. */
function written(...chat: string[]): ItemAnalysisOutput {
  const base = answer();
  return {
    ...base,
    variants: {
      ...base.variants,
      depop: {
        ...base.variants.depop,
        description: [TITLE_LINE, ...chat, DETAILS, CONDITION].join('\n\n'),
      },
      // As the prompt asks for it under Listora's default.
      poshmark: { ...base.variants.poshmark, description: '' },
    },
  };
}

const input = tagInput();

/** An analysis whose first answer is `first` and whose rewrite, when asked for, is `rewrite`. */
async function analyzed(
  first: ItemAnalysisOutput,
  rewrite?: unknown,
  options: { ownLayout?: string; tier?: 'standard' | 'premium' } = {},
) {
  const { ai, usageStore } = client({
    fixture: {
      outputs: {
        [ITEM_ANALYSIS_OUTPUT_NAME]: encodeAnalysisAnswer(first),
        ...(rewrite === undefined ? {} : { [LISTING_REWRITE_OUTPUT_NAME]: rewrite }),
      },
    },
  });
  const outcome = await analyzeItem(
    ai,
    options.ownLayout === undefined ? input : { ...input, depopStyle: options.ownLayout },
    { tier: options.tier ?? 'standard' },
  );
  const variant = (marketplace: string) =>
    outcome.result.variants.find((entry) => entry.marketplace === marketplace)?.description ?? '';
  return {
    outcome,
    events: usageStore.events,
    depop: variant('depop'),
    poshmark: variant('poshmark'),
    own: outcome.result.details.description?.value,
  };
}

const paragraphs = (...texts: string[]) => ({ paragraphs: texts });
const listing = (...chat: string[]) => [TITLE_LINE, ...chat, DETAILS, CONDITION].join('\n\n');
const onPoshmark = (...chat: string[]) => [...chat, DETAILS, CONDITION, TAGS].join('\n\n');

describe('a listing that reads alive', () => {
  it('is shown as written, with no second call', async () => {
    const { outcome, events, depop, poshmark } = await analyzed(written(LEAD, STYLING));
    expect(outcome).toMatchObject({ attempts: 1, rewrite: 'not_needed' });
    expect(events.map((event) => event.purpose)).toEqual(['item_analysis']);
    expect(depop).toBe(listing(LEAD, STYLING));
    expect(poshmark).toBe(onPoshmark(LEAD, STYLING));
  });
});

describe('a weak listing is written once more before it is shown', () => {
  it('replaces the lead and the styling on Depop and Poshmark, and nothing else', async () => {
    const { outcome, depop, poshmark } = await analyzed(
      written(WEAK_LEAD),
      paragraphs(NEW_LEAD, NEW_STYLING),
    );
    expect(outcome.rewrite).toBe('kept');
    // The title line, every detail, the condition, the flaw, and the hashtags are word for word.
    expect(depop).toBe(listing(NEW_LEAD, NEW_STYLING));
    expect(poshmark).toBe(onPoshmark(NEW_LEAD, NEW_STYLING));
    const first = decodeAnalysisAnswer(
      itemAnalysisSchema.parse(encodeAnalysisAnswer(written(WEAK_LEAD))),
    );
    const facts = listingFactsOf(first.attributes);
    const hashtags = first.variants.depop.hashtags;
    expect(
      checkListing({ description: depop, hashtags }, facts, DEPOP_FORM).filter(({ pass }) => !pass),
    ).toEqual([]);
    expect(
      checkListing(poshmarkListing(poshmark), facts, POSHMARK_FORM).filter(({ pass }) => !pass),
    ).toEqual([]);
    // eBay's and Mercari's copy and every detail are the first answer's.
    const plain = await analyzed(written(WEAK_LEAD));
    const others = ({ outcome: { result } }: typeof plain) =>
      result.variants.filter(({ marketplace }) => ['ebay', 'mercari'].includes(marketplace));
    expect(others({ outcome } as typeof plain)).toEqual(others(plain));
    expect(outcome.result.details).toEqual(plain.outcome.result.details);
  });

  it('writes a lead and a styling idea for a copy that had only details', async () => {
    const { outcome, depop } = await analyzed(written(), paragraphs(NEW_LEAD, NEW_STYLING));
    expect(outcome.rewrite).toBe('kept');
    expect(depop).toBe(listing(NEW_LEAD, NEW_STYLING));
  });

  it('asks with the text and the known facts only: no photos, no condition, no flaw', async () => {
    const requests: ProviderRequest<unknown>[] = [];
    const { ai } = client({
      provider: answering(requests, () => paragraphs(NEW_LEAD, NEW_STYLING)),
    });
    await analyzeItem(ai, input, { tier: 'standard' });
    expect(requests).toHaveLength(2);
    const rewrite = requests[1];
    expect(rewrite).toMatchObject({
      model: 'claude-haiku-5-5',
      images: [],
      thinking: 'off',
      system: LISTING_REWRITE_SYSTEM,
      output: { name: 'listing_rewrite' },
    });
    const prompt = JSON.parse(rewrite?.prompt ?? '{}') as Record<string, unknown>;
    expect(prompt).toEqual({
      item: {
        brand: "Levi's",
        name: '501 Original',
        type: 'jeans',
        colors: ['blue'],
        pattern: null,
        materials: ['cotton', 'polyester'],
        keywords: ['straight leg', 'denim'],
      },
      paragraphs: [
        { part: 'lead', text: WEAK_LEAD },
        { part: 'styling', text: '' },
      ],
      problems: [
        'it has no styling suggestion',
        'it opens with a stock line: "This is"',
        'it uses filler: "must-have"',
      ],
      opening: rewriteOpening(input.photoSetHash),
      maxCharacters: REWRITE_LENGTH,
    });
    expect(rewrite?.prompt).not.toMatch(/fading|condition/i);
  });
});

/** A provider whose analysis is weak and whose rewrite is `rewrite`'s; it records each request. */
function answering(
  requests: ProviderRequest<unknown>[],
  rewrite: (request: ProviderRequest<unknown>) => unknown,
): AiProvider {
  return {
    id: 'fake',
    async generate(request) {
      requests.push(request);
      const output =
        request.output.name === ITEM_ANALYSIS_OUTPUT_NAME
          ? encodeAnalysisAnswer(written(WEAK_LEAD))
          : await rewrite(request);
      return {
        output: request.output.schema.parse(output),
        usage: {
          inputTokens: 100,
          outputTokens: 100,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          webSearches: 0,
        },
      };
    },
  };
}

describe('the better of the two is shown', () => {
  it('takes a rewrite that is still weak when it is less so', async () => {
    // Still no styling suggestion, but no stock opener and no filler either.
    const { outcome, depop } = await analyzed(
      written(WEAK_LEAD),
      paragraphs(NEW_LEAD, 'They go wherever the day does.'),
    );
    expect(outcome.rewrite).toBe('kept');
    expect(depop).toBe(listing(NEW_LEAD, 'They go wherever the day does.'));
  });

  it('keeps the first listing when the rewrite is as weak, or weaker', async () => {
    const first = await analyzed(written(NEW_LEAD));
    for (const again of [
      paragraphs('Blue denim with a straight leg.', 'They go wherever the day does.'),
      paragraphs('This is a pair of jeans.', 'A must-have.'),
    ]) {
      const { outcome, depop, poshmark } = await analyzed(written(NEW_LEAD), again);
      expect(outcome.rewrite).toBe('not_better');
      expect({ depop, poshmark }).toEqual({ depop: first.depop, poshmark: first.poshmark });
    }
  });

  it('takes a number the item has, said in the plural', async () => {
    const lead = "Yes, these are the 501s you've been looking for. Blue denim, straight leg.";
    const { outcome, depop } = await analyzed(
      written('This is blue denim.'),
      paragraphs(lead, NEW_STYLING),
    );
    expect(outcome.rewrite).toBe('kept');
    expect(depop).toBe(listing(lead, NEW_STYLING));
  });

  it('keeps the first when the rewrite only says its instruction back', async () => {
    const first = await analyzed(written('This is blue denim. Wear it with a tee.'));
    const echoed = 'Start with the fit: blue denim with a straight leg.';
    const { outcome, depop } = await analyzed(
      written('This is blue denim. Wear it with a tee.'),
      paragraphs(echoed, NEW_STYLING),
    );
    expect(outcome.rewrite).toBe('not_better');
    expect(depop).toBe(first.depop);
  });

  it('keeps the first when the rewrite says what the analysis never found', async () => {
    const first = await analyzed(written(WEAK_LEAD));
    for (const [lead, styling] of [
      // A number, a flaw, a measurement, and a condition of its own.
      ['Straight out of 1994. Blue denim with a straight leg.', NEW_STYLING],
      ['Blue denim with a straight leg and a tiny stain.', NEW_STYLING],
      ['Blue denim, 30 inches at the waist, with a straight leg.', NEW_STYLING],
      ['Never worn blue denim with a straight leg.', NEW_STYLING],
      // What no chat may carry.
      [`${NEW_LEAD} #denim`, NEW_STYLING],
      [`${NEW_LEAD} More at www.example.com.`, NEW_STYLING],
      [`${NEW_LEAD} Write to seller@example.com.`, NEW_STYLING],
      ['Jeans inspired by the ranch.', NEW_STYLING],
      ['• Blue denim', NEW_STYLING],
      ['', NEW_STYLING],
    ] as const) {
      const { outcome, depop } = await analyzed(written(WEAK_LEAD), paragraphs(lead, styling));
      expect(outcome.rewrite, lead).toBe('not_better');
      expect(depop).toBe(first.depop);
    }
    // Nor one that is not the two paragraphs asked for.
    for (const again of [paragraphs(NEW_LEAD), paragraphs(NEW_LEAD, NEW_STYLING, NEW_LEAD)]) {
      expect((await analyzed(written(WEAK_LEAD), again)).depop).toBe(first.depop);
    }
  });

  it("holds a rewrite that runs long to Depop's length, dropping none of the facts", async () => {
    const long = `${NEW_LEAD} ${'They hang just right all day long. '.repeat(20).trim()}`;
    const { outcome, depop } = await analyzed(written(WEAK_LEAD), paragraphs(long, NEW_STYLING));
    expect(outcome.rewrite).toBe('kept');
    expect(
      listingText({ description: depop, hashtags: LISTING.hashtags }).length,
    ).toBeLessThanOrEqual(DEPOP_COPY_LENGTH);
    expect(depop.endsWith(`${DETAILS}\n\n${CONDITION}`)).toBe(true);
    expect(depop).toContain(NEW_STYLING);
  });
});

describe('the rewrite can never loop, cost much, hold an item up, or fail it', () => {
  it('asks once, whatever comes back, and adds well under a tenth of a cent', async () => {
    const { outcome, events } = await analyzed(
      written(WEAK_LEAD),
      paragraphs('This is a pair of jeans.', 'A must-have.'),
    );
    expect(events.map(({ purpose, tier, images }) => ({ purpose, tier, images }))).toEqual([
      { purpose: 'item_analysis', tier: 'standard', images: 3 },
      { purpose: 'listing_rewrite', tier: 'standard', images: 0 },
    ]);
    const rewrite = events[1]?.costMicros ?? 0;
    expect(rewrite).toBeGreaterThan(0);
    // Micro-dollars, at the real prices: under $0.0003 with the longest chat it may write.
    const full = await analyzed(
      written(WEAK_LEAD),
      paragraphs('a'.repeat(REWRITE_LENGTH / 2), 'b'.repeat(REWRITE_LENGTH / 2)),
    );
    expect(full.events[1]?.costMicros).toBeLessThan(300);
    // The analysis counts it in its cost, not in its own attempts.
    expect(outcome.attempts).toBe(1);
    expect(outcome.costMicros).toBe((events[0]?.costMicros ?? 0) + rewrite);
  });

  it('stays on the cheap tier for a premium analysis, and uses no plan unit', async () => {
    const consume = vi.fn(() => Promise.resolve());
    const { ai, usageStore } = client({
      fixture: {
        outputs: {
          [ITEM_ANALYSIS_OUTPUT_NAME]: encodeAnalysisAnswer(written(WEAK_LEAD)),
          [LISTING_REWRITE_OUTPUT_NAME]: paragraphs(NEW_LEAD, NEW_STYLING),
        },
      },
      quota: { check: () => Promise.resolve({ allowed: true }), consume },
    });
    await analyzeItem(ai, input, { tier: 'premium' });
    expect(usageStore.events.map(({ tier }) => tier)).toEqual(['premium', 'standard']);
    expect(consume).toHaveBeenCalledTimes(1);
  });

  it('shows the first listing when the call fails, answers nonsense, or the budget is spent', async () => {
    const first = listing(WEAK_LEAD);
    // No answer for it at all, as on a development stack whose fixtures have none.
    const missing = await analyzed(written(WEAK_LEAD));
    expect(missing.outcome.rewrite).toBe('failed');
    expect(missing.depop).toBe(first);
    const nonsense = await analyzed(written(WEAK_LEAD), 'nonsense');
    expect(nonsense.outcome.rewrite).toBe('failed');
    expect(nonsense.depop).toBe(first);
    // What a failed call was billed is still counted.
    expect(nonsense.outcome.costMicros).toBe(
      nonsense.events.reduce((sum, event) => sum + event.costMicros, 0),
    );

    // The first call spends the day's allowance, so a guard refuses the second.
    const requests: ProviderRequest<unknown>[] = [];
    const { ai } = client({
      provider: answering(requests, () => paragraphs(NEW_LEAD, NEW_STYLING)),
      dailyBudgetMicros: 1,
    });
    const refused = await analyzeItem(ai, input, { tier: 'standard' });
    expect(refused.rewrite).toBe('failed');
    expect(requests).toHaveLength(1);
  });

  it('stops waiting after its time limit', async () => {
    expect(REWRITE_TIMEOUT_MS).toBeLessThanOrEqual(8_000);
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockImplementation(() => AbortSignal.abort(new Error('time is up')));
    try {
      const requests: ProviderRequest<unknown>[] = [];
      const { ai } = client({
        provider: answering(requests, (request) =>
          request.signal?.aborted === true
            ? Promise.reject(new AiProviderError('aborted', 'stopped'))
            : paragraphs(NEW_LEAD, NEW_STYLING),
        ),
      });
      const outcome = await analyzeItem(ai, input, { tier: 'standard' });
      expect(timeout).toHaveBeenCalledWith(REWRITE_TIMEOUT_MS);
      expect(outcome.rewrite).toBe('failed');
      expect(outcome.result.variants[1]?.description).toBe(listing(WEAK_LEAD));
    } finally {
      timeout.mockRestore();
    }
  });

  it('asks nothing when the facts alone leave no room for a lead', async () => {
    const flaws = Array.from(
      { length: 8 },
      (_, index) => `Small mark number ${String(index + 1)} on the back panel near the lower seam`,
    );
    const base = written(WEAK_LEAD);
    const crowded: ItemAnalysisOutput = {
      ...base,
      ...attributes({ flaws: { values: flaws, confidence: 0.7, source: 'photo' } }),
    };
    const { outcome, events } = await analyzed(crowded, paragraphs(NEW_LEAD, NEW_STYLING));
    expect(outcome.rewrite).toBe('no_room');
    expect(events).toHaveLength(1);
  });
});

describe("in a seller's own layout", () => {
  const layout =
    'One short plain paragraph, then the list. End with "Thanks for looking at my shop!"';
  const THANKS = 'Thanks for looking at my shop!';
  const PLAIN = 'Blue denim with a straight leg and a button fly.';
  /** The same listing in all three texts that follow a layout of the seller's own. */
  const own = (...chat: string[]): ItemAnalysisOutput => {
    const base = answer();
    const poshmark = [...chat, DETAILS, CONDITION, THANKS, TAGS].join('\n\n');
    return {
      ...base,
      description: { value: poshmark, confidence: 0.8 },
      variants: {
        ...base.variants,
        depop: {
          ...base.variants.depop,
          description: [TITLE_LINE, ...chat, DETAILS, CONDITION, THANKS].join('\n\n'),
        },
        poshmark: { ...base.variants.poshmark, description: poshmark },
      },
    };
  };

  it('leaves a plain listing alone: the layout may want no styling and no lead', async () => {
    const again = paragraphs(NEW_LEAD);
    const plain = await analyzed(own(PLAIN), again, { ownLayout: layout });
    expect(plain.outcome.rewrite).toBe('not_needed');
    expect(plain.events).toHaveLength(1);
    expect(plain.depop).toBe(own(PLAIN).variants.depop.description);
    const onlyFacts = await analyzed(own(), again, { ownLayout: layout });
    expect(onlyFacts.outcome.rewrite).toBe('not_needed');
    expect(onlyFacts.events).toHaveLength(1);
  });

  it('rewrites only the paragraph with the problem, on every site the layout is used on', async () => {
    const { outcome, depop, poshmark, ...rest } = await analyzed(
      own(WEAK_LEAD),
      paragraphs(NEW_LEAD),
      { ownLayout: layout },
    );
    expect(outcome.rewrite).toBe('kept');
    const expected = own(NEW_LEAD);
    expect(depop).toBe(expected.variants.depop.description);
    expect(poshmark).toBe(expected.variants.poshmark.description);
    expect(rest.own).toBe(expected.description.value);
    expect(depop.endsWith(THANKS)).toBe(true);
  });

  it('takes a set phrase the layout asks for as the seller’s, not as filler', () => {
    const copy = own('This is a pair I love. A must-have.').variants.depop.description;
    expect(writingProblems(copy, DEPOP_FORM, layout)).toHaveLength(2);
    expect(
      writingProblems(copy, DEPOP_FORM, `${layout} Start with "This is a". Say "A must-have."`),
    ).toEqual([]);
  });
});
