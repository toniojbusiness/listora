/**
 * The one rewrite of a listing that does not read alive (docs/features/description-style.md,
 * "Alive, or written once more"). The listing rules score the writing (`writingProblems`); a
 * listing that fails is given back to the model once, before anyone sees it, and the better of
 * the two is kept.
 *
 * It is held small on purpose:
 * - one call per analysis at most, on the standard (cheap) tier, with text only, no photos, no
 *   thinking, and no retry, and it uses no plan unit;
 * - it waits `REWRITE_TIMEOUT_MS` at most;
 * - the model writes only the chat (the lead and the styling). Every detail, the condition, and
 *   every flaw stay as the analysis wrote them, by construction;
 * - it never fails an analysis: when a guard refuses the call, or it fails, takes too long, or
 *   writes nothing better, the first listing stands.
 */
import type { AiClient, OutputSchema } from '@listora/ai';
import { z } from 'zod';

import {
  checkListing,
  DEPOP_FORM,
  listingText,
  POSHMARK_FORM,
  poshmarkListing,
  repairListing,
  rewritableChat,
  statesCondition,
  withoutKeywordsLine,
  withRewrittenChat,
  writingProblems,
  type Listing,
  type ListingFacts,
  type ListingForm,
} from './listing-rules.ts';
import {
  BULLETED_LINE,
  EMAIL_ADDRESS,
  fitDescription,
  VINTED_DRAFT_LENGTH,
} from './marketplace-copy.ts';
import { listingFactsOf, repairPoshmark, type ItemAnalysisOutput } from './output-schema.ts';
import { pickByHash } from './prompt.ts';

/** `ai_usage_event.purpose` of a listing's rewrite. */
export const LISTING_REWRITE_PURPOSE = 'listing_rewrite';

/** The output schema's name; the fake provider's fixtures key their answer by it. */
export const LISTING_REWRITE_OUTPUT_NAME = 'listing_rewrite';

/** Longest an analysis waits for a rewrite; past it the first listing stands. */
export const REWRITE_TIMEOUT_MS = 8_000;

/** Characters the rewritten chat may have in all: the default layout's length aim leaves them. */
export const REWRITE_LENGTH = 420;

/** A listing whose facts leave less room than this has none for a lead and a styling idea. */
export const REWRITE_MIN_ROOM = 120;

/**
 * The model's answer. It is kept loose on purpose (no lengths or counts): an answer the listing
 * cannot use is not kept, rather than a failed call.
 */
const listingRewriteSchema = z
  .object({ paragraphs: z.array(z.string()).describe('One text for each paragraph asked for') })
  .strict();
export type ListingRewriteAnswer = z.infer<typeof listingRewriteSchema>;

export const LISTING_REWRITE_OUTPUT: OutputSchema<ListingRewriteAnswer> = {
  name: LISTING_REWRITE_OUTPUT_NAME,
  schema: listingRewriteSchema,
};

/**
 * The stable instructions of every rewrite, settled on ten invented listings with the real
 * provider (2026-12-31). The first wording had it answer the opening's words back ("Start with
 * the fit: ..."), recite the item's fields, and make up how a clasp sounds: hence the rules that
 * name those, and the item is sent without its size or a plain pattern (`itemOf`).
 */
export const LISTING_REWRITE_SYSTEM = `You rewrite the chatty part of a secondhand clothing listing so that it reads as the seller
talking about this one item. The request is JSON:
- "item": what is known about the item. "paragraphs": the paragraphs to rewrite, each with its
  "part" and its "text" as it stands (empty when the listing has none). "problems": what is
  wrong with them.
- "opening": what the lead's first sentence is about. Never write its words.
- "maxCharacters": the most all your paragraphs may have together.
- "layout", when present: the seller's own instructions for the listing. Follow its tone, and
  keep any set phrase it asks for word for word.

Answer with "paragraphs": one text for each paragraph asked for, in the same order, each on one
line, and nothing else.
- The lead: two or three sentences. An opening with some life in it, then the fabric, the cut,
  and the details the current text names, in the words a buyer would search for ("keywords").
- The styling: one or two sentences. What to wear this item with, naming the garments, and one
  real place or moment that suits this item and not just any item.
- Any other paragraph: the same things said, without its problems.

True to the item
- Say only what "item" and the current text already say. You have not seen or touched the item.
  Never add a detail, a fabric, a size, a number, an era, or a brand.
- Never say how it sounds, feels, wears in, ages, or how strong, soft, smooth, warm, or well made
  it is, unless the current text says so. A detail is only named, never what it does: "so it
  stays put", "keeps the chill out", and "catches the light" are made up too.
- Keep a color or a print in the current text's own words: a "black polka dot skirt" is a black
  skirt with dots, not black dots.
- Everything else is written elsewhere in the listing: never mention its size, its condition, a
  flaw, a measurement, a price, shipping, bundles, or offers. No hashtags, codes, links, or
  contact details, and never "inspired by".

How it sounds
- Everyday words, contractions, a short sentence next to a long one, one small human touch.
  Warm, never pushy. Full sentences, never a run of fields ("Tan, solid.").
- No stock opener ("This is a", "Introducing", "Elevate your", "Add a touch of", "Such a
  cute"), no filler ("a must-have", "wardrobe staple", "timeless piece", "go-to", "never goes
  out of style", "perfect for any occasion"), no brochure words ("boasts", "exudes",
  "showcases").

Example (an invented item; never reuse its sentences)
Text: "This is a lovely yellow gingham sundress with a square neckline, smocked back, and side
pockets. Perfect for any occasion."
Lead: "Yellow gingham, and yes, it has pockets. It's a sundress with a square neckline and a
smocked back."
Styling: "Wear it with white sneakers and a straw tote to the farmers market."`;

/**
 * What a rewritten lead can open with, so a shop's rewrites do not all start alike. They are the
 * openings of `LISTING_OPENINGS` that words alone can answer: asked how a fabric feels or what
 * shows across a room, a model that sees no photo makes it up.
 */
export const REWRITE_OPENINGS = [
  'a short reaction to the piece, said out loud, in six words or fewer',
  'the color or the print, before anything else',
  'the day or the place the piece is made for',
  'the one named detail that sets the piece apart',
] as const;

/** The opening of one photo set's rewrite: the same one whenever that set is analyzed. */
export function rewriteOpening(photoSetHash: string): string {
  return pickByHash(REWRITE_OPENINGS, photoSetHash);
}

/**
 * What came of the rewrite:
 * - `not_needed`: the listing reads alive, and nothing was asked;
 * - `no_room`: its facts alone fill the site's limit, so nothing was asked;
 * - `kept`: the rewrite is better, and is the listing;
 * - `not_better`: the first listing stands, as the better or as good;
 * - `failed`: the call was refused, failed, or took too long; the first listing stands.
 */
export type RewriteOutcome = 'not_needed' | 'no_room' | 'kept' | 'not_better' | 'failed';

export interface ListingRewriteInput {
  readonly accountId: string;
  readonly userId: string | null;
  readonly itemId: string | null;
  readonly photoSetHash: string;
  /** The seller's own layout, when the listing is written in one. */
  readonly ownLayout?: string;
  readonly signal?: AbortSignal;
}

export interface ListingRewriteResult {
  readonly output: ItemAnalysisOutput;
  readonly rewrite: RewriteOutcome;
  readonly costMicros: number;
}

/** One text of the answer that is the listing, and how a rewritten one is held to its site. */
interface Draft {
  readonly listing: Listing;
  readonly form: ListingForm;
  readonly fit: (listing: Listing) => Listing;
}

interface Drafts {
  readonly depop: Draft;
  readonly poshmark: Draft;
  /** The item's own description, which a Vinted listing starts from: the listing in the seller's own layout only. */
  readonly own?: Draft;
}

function draftsOf(output: ItemAnalysisOutput, facts: ListingFacts, ownLayout: boolean): Drafts {
  const { depop, poshmark } = output.variants;
  const vinted: ListingForm = { limit: VINTED_DRAFT_LENGTH, titleLine: false };
  return {
    depop: {
      listing: { description: depop.description, hashtags: depop.hashtags },
      form: DEPOP_FORM,
      fit: (listing) => repairListing(listing, facts, DEPOP_FORM),
    },
    poshmark: {
      listing: poshmarkListing(poshmark.description),
      form: POSHMARK_FORM,
      fit: (listing) => repairPoshmark(listing, facts),
    },
    ...(ownLayout
      ? {
          own: {
            listing: poshmarkListing(output.description.value),
            form: vinted,
            fit: (listing) =>
              poshmarkListing(fitDescription(listingText(listing), VINTED_DRAFT_LENGTH)),
          },
        }
      : {}),
  };
}

/**
 * `output` with its listing written once more when it does not read alive, and the better of
 * the two kept, on every site that shows the listing. Never throws.
 */
export async function rewriteWeakListing(
  client: AiClient,
  output: ItemAnalysisOutput,
  input: ListingRewriteInput,
): Promise<ListingRewriteResult> {
  const { ownLayout } = input;
  const facts = listingFactsOf(output.attributes);
  const drafts = draftsOf(output, facts, ownLayout !== undefined);
  const all = [drafts.depop, drafts.poshmark, ...(drafts.own === undefined ? [] : [drafts.own])];
  const problemsOf = (draft: Draft) =>
    writingProblems(draft.listing.description, draft.form, ownLayout);
  const weak = all.find((draft) => problemsOf(draft).length > 0);
  if (weak === undefined) return { output, rewrite: 'not_needed', costMicros: 0 };

  const maxCharacters = Math.min(REWRITE_LENGTH, chatRoom(weak, ownLayout));
  if (maxCharacters < REWRITE_MIN_ROOM) return { output, rewrite: 'no_room', costMicros: 0 };
  const current = rewritableChat(weak.listing.description, weak.form, ownLayout);
  const asked = paragraphsAsked(current, weak, ownLayout);
  if (asked.length === 0) return { output, rewrite: 'not_needed', costMicros: 0 };

  let answer: ListingRewriteAnswer;
  let costMicros: number;
  try {
    const timeout = AbortSignal.timeout(REWRITE_TIMEOUT_MS);
    const called = await client.generate({
      context: {
        accountId: input.accountId,
        userId: input.userId,
        itemId: input.itemId,
        purpose: LISTING_REWRITE_PURPOSE,
      },
      tier: 'standard',
      system: LISTING_REWRITE_SYSTEM,
      prompt: JSON.stringify({
        item: itemOf(facts),
        paragraphs: asked,
        problems: problemsOf(weak).map(({ text }) => text),
        opening: rewriteOpening(input.photoSetHash),
        maxCharacters,
        ...(ownLayout === undefined ? {} : { layout: ownLayout }),
      }),
      photoSetHash: input.photoSetHash,
      images: [],
      output: LISTING_REWRITE_OUTPUT,
      thinking: 'off',
      signal: input.signal === undefined ? timeout : AbortSignal.any([input.signal, timeout]),
    });
    answer = called.output;
    costMicros = called.costMicros;
  } catch (error) {
    // The analysis has its listing: whatever went wrong here must not cost the seller that.
    return { output, rewrite: 'failed', costMicros: spentOn(error) };
  }

  const paragraphs = usableParagraphs(answer, asked.length, [
    ...all.map(({ listing }) => listing.description),
    JSON.stringify(itemOf(facts)),
  ]);
  if (paragraphs === undefined) return { output, rewrite: 'not_better', costMicros };

  const better = (draft: Draft): Listing => {
    // A seller's own layout is written for each site apart, so a rewrite of one site's paragraph
    // only takes the place of the same paragraph on another.
    if (
      ownLayout !== undefined &&
      rewritableChat(draft.listing.description, draft.form, ownLayout).length !== paragraphs.length
    ) {
      return draft.listing;
    }
    const rewritten = withRewrittenChat(
      draft.listing.description,
      draft.form,
      paragraphs,
      ownLayout,
    );
    const candidate = draft.fit({
      // In a seller's own layout a line like the repair's may be the layout's own.
      description: ownLayout === undefined ? withoutKeywordsLine(rewritten, facts) : rewritten,
      hashtags: draft.listing.hashtags,
    });
    return isBetter(candidate, draft, facts, ownLayout) ? candidate : draft.listing;
  };
  const depop = better(drafts.depop);
  const poshmark = better(drafts.poshmark);
  const own = drafts.own === undefined ? undefined : better(drafts.own);
  if (
    depop === drafts.depop.listing &&
    poshmark === drafts.poshmark.listing &&
    own === drafts.own?.listing
  ) {
    return { output, rewrite: 'not_better', costMicros };
  }
  return {
    output: {
      ...output,
      ...(own === undefined || own === drafts.own?.listing
        ? {}
        : { description: { ...output.description, value: listingText(own) } }),
      variants: {
        ...output.variants,
        depop: { ...output.variants.depop, description: depop.description },
        ...(poshmark === drafts.poshmark.listing
          ? {}
          : {
              poshmark: { ...output.variants.poshmark, description: listingText(poshmark) },
            }),
      },
    },
    rewrite: 'kept',
    costMicros,
  };
}

/** Characters the site's limit leaves for the paragraphs a rewrite replaces. */
function chatRoom({ listing, form }: Draft, ownLayout: string | undefined): number {
  const without = withRewrittenChat(listing.description, form, [], ownLayout);
  return form.limit - listingText({ ...listing, description: without }).length;
}

/**
 * The paragraphs to write: in Listora's default layout always its two, the lead and the
 * styling, whatever the copy had; in a seller's own, each one that has a problem.
 */
function paragraphsAsked(
  current: readonly string[],
  { listing, form }: Draft,
  ownLayout: string | undefined,
): { part: 'lead' | 'styling' | 'paragraph'; text: string }[] {
  if (ownLayout === undefined) {
    return [
      { part: 'lead', text: current[0] ?? '' },
      { part: 'styling', text: current.slice(1).join(' ') },
    ];
  }
  const [lead] = rewritableChat(listing.description, form);
  return current.map((text) => ({ part: text === lead ? 'lead' : 'paragraph', text }));
}

/**
 * The item as the rewrite is told of it: nothing of its condition or its size, which are not the
 * chat's, and no pattern that is none ("solid"), which it would only recite.
 */
function itemOf(facts: ListingFacts) {
  const words = (id: string | null) => id?.replace(/_/g, ' ') ?? null;
  return {
    brand: facts.brand,
    name: facts.productName,
    type: words(facts.subcategory),
    colors: facts.colors.map((color) => words(color)),
    pattern: facts.pattern === 'solid' || facts.pattern === 'other' ? null : words(facts.pattern),
    materials: facts.materials.map((material) => words(material)),
    keywords: facts.keywords,
  };
}

/** What no chat may carry: hashtags, links, and a claim Poshmark refuses a listing for. */
const NOT_CHAT = /#|https?:|www\.|\binspired by\b|\breplicas?\b/i;
const NUMBERED_WORD = /[a-z]*\d[a-z\d]*/gi;

/**
 * The answer's paragraphs, each on one line, or undefined when the listing cannot take them: not
 * as many as asked for, an empty one, a list, a hashtag, a link, an email address, a sentence
 * about the condition, or a number that neither the listing nor the item has, which the model,
 * having seen no photo, can only have made up.
 */
function usableParagraphs(
  answer: ListingRewriteAnswer,
  count: number,
  known: readonly string[],
): string[] | undefined {
  const paragraphs = answer.paragraphs.map((text) => {
    const line = text.trim().replace(/\s+/g, ' ');
    return /[\p{L}\p{N}]$/u.test(line) ? `${line}.` : line;
  });
  if (paragraphs.length !== count) return undefined;
  // "550s" is the "550" it is made of.
  const numbers = (text: string) =>
    [...text.matchAll(NUMBERED_WORD)].map(([word]) => word.toLowerCase().replace(/(?<=\d)s$/, ''));
  const seen = new Set(known.flatMap(numbers));
  const usable = paragraphs.every(
    (text) =>
      text !== '' &&
      !BULLETED_LINE.test(text) &&
      !NOT_CHAT.test(text) &&
      !EMAIL_ADDRESS.test(text) &&
      !statesCondition(text) &&
      numbers(text).every((word) => seen.has(word)),
  );
  return usable ? paragraphs : undefined;
}

/** Whether `candidate` reads better than the draft's listing and breaks no rule that it keeps. */
function isBetter(
  candidate: Listing,
  { listing, form }: Draft,
  facts: ListingFacts,
  ownLayout: string | undefined,
): boolean {
  const broken = (of: Listing) =>
    checkListing(of, facts, form)
      .filter(({ rule, pass }) => rule !== 'alive' && !pass)
      .map(({ rule }) => rule);
  const before = new Set(broken(listing));
  return (
    broken(candidate).every((rule) => before.has(rule)) &&
    writingProblems(candidate.description, form, ownLayout).length <
      writingProblems(listing.description, form, ownLayout).length
  );
}

/** What a failed call was billed (`AiCallError.costMicros`); a refused one costs nothing. */
function spentOn(error: unknown): number {
  const cost = error instanceof Error && 'costMicros' in error ? error.costMicros : 0;
  return typeof cost === 'number' ? cost : 0;
}
