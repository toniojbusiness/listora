/**
 * What a shop did with each field of a listing that did not go through
 * (docs/features/failed-posts.md), read from what the failed change already keeps, never a
 * second record:
 *
 * 1. Listora's own check before anything is sent (`validation_failed`): the change's last step
 *    names each field and says why (`issues`, executor.ts). Nothing reached the shop, so the
 *    other fields are not known.
 * 2. A form the shop kept changing (`form_not_kept`): the run's last step keeps what the script
 *    saw (`seen`, depop/pages/listing-form.ts); its last look names the fields the form did not
 *    keep, and showed the others as Listora filled them.
 * 3. A form the shop marked or emptied at Post, with or without its own words (`form_refused`,
 *    and the shop's own `validation_failed`): only the sentence names the fields, in the words
 *    the scripts write ("the brand", "Brand: This field is required"). The form had passed
 *    Listora's own read of every field before the Post, so the others were kept.
 *
 * Anything else (a page that never answered, a run that ran out of tries) says nothing of any
 * field: every field is not known.
 */
import type { JsonValue } from '@listora/db';
import type { ValidationIssue } from '@listora/marketplaces';

import type { ListingFormField, ListingFormFieldKey } from './fields.ts';

/** What the record says of one field. */
export type ListingFormFieldState = 'kept' | 'refused' | 'unknown';

export interface ListingFormFieldVerdict {
  state: ListingFormFieldState;
  /** Why the shop, or Listora's own check, refused it: one plain sentence. */
  reason: string | null;
}

/** What a failed change keeps about its form. */
export interface FormRecord {
  /** The shop's name, for the sentences ("Depop"). */
  name: string;
  errorCode: string | null;
  /** The failure's sentence, as the seller reads it. */
  errorMessage: string | null;
  /** What Listora's own check refused, from the change's last step; empty when it passed. */
  issues: readonly Pick<ValidationIssue, 'field' | 'message'>[];
  /** What the failed run's script saw of the form (`ScriptSeen`), when it kept that. */
  seen: JsonValue | null;
}

/** The codes of a form the shop itself refused after Listora filled it. */
const SHOP_REFUSALS: readonly string[] = ['form_refused', 'form_not_kept', 'validation_failed'];

/** The form's fields as the scripts name them (`FilledField`), by the fields shown for them. */
const SCRIPT_FIELDS: Readonly<Record<string, readonly ListingFormFieldKey[]>> = {
  description: ['description'],
  category: ['category'],
  size: ['size'],
  brand: ['brand'],
  condition: ['condition'],
  details: ['colors', 'material', 'detail'],
  price: ['price'],
};

/** The words the scripts' sentences name a field by, and the labels of the shops' own forms. */
const FIELD_WORDS: readonly (readonly [RegExp, readonly ListingFormFieldKey[]])[] = [
  [/^(?:the )?item details$/, ['colors', 'material', 'detail']],
  [/^(?:the )?description$/, ['description']],
  [/^(?:the )?title$/, ['title']],
  [/^(?:the )?category$/, ['category']],
  [/^(?:the )?size$/, ['size']],
  [/^(?:the )?brand$/, ['brand']],
  [/^(?:the )?condition$/, ['condition']],
  [/^(?:the )?(?:listing )?price$/, ['price']],
  [/^(?:the )?(?:photos?|add a photo|add photos)$/, ['photos']],
  [/^(?:the )?colou?rs?$/, ['colors']],
  [/^(?:the )?materials?$/, ['material']],
];

function keysOf(words: string): readonly ListingFormFieldKey[] {
  const plain = words.trim().toLowerCase();
  return FIELD_WORDS.find(([pattern]) => pattern.test(plain))?.[1] ?? [];
}

/** "the brand", "the brand and the photos", "the size, the brand and the price". */
function namedIn(list: string): ListingFormFieldKey[] {
  return list.split(/,\s*|\s+and\s+/).flatMap((words) => [...keysOf(words)]);
}

/**
 * The sentences the scripts end a refused form with, and what each says of the fields named.
 * `hers` is a field the seller is asked to check; one the shop emptied or kept changing is the
 * shop's own doing, and trying again is all there is to do.
 */
const SENTENCES: readonly { pattern: RegExp; hers: boolean; reason: (name: string) => string }[] = [
  {
    pattern: /\bit marked (.+?) as needing a fix\b/,
    hers: true,
    reason: (name) => `${name} marked it as needing a fix, without saying why.`,
  },
  {
    pattern: /\bemptied (.+?) Listora filled in\b/,
    hers: false,
    reason: (name) => `${name} emptied it after Listora filled it in.`,
  },
  {
    pattern: /\bkept changing (.+?) after Listora filled\b/,
    hers: false,
    reason: (name) => `${name} kept changing it after Listora filled it in.`,
  },
];

/** "<shop> didn't take the listing: Brand: This field is required; Size: Pick a size". */
const EXPLAINED = /didn't take the listing: (.+)$/s;
/** The hint the scripts give with it (depop/scripts.ts). */
const EXPLAINED_HINT = /\s*Fix it, then publish again\.$/;

interface SentenceRefusals {
  /** The fields the sentence names, each with why. */
  refused: Map<ListingFormFieldKey, string>;
  /** Whether they are the seller's to check. */
  hers: boolean;
}

function refusedBySentence(record: Pick<FormRecord, 'name' | 'errorMessage'>): SentenceRefusals {
  const refused = new Map<ListingFormFieldKey, string>();
  const message = record.errorMessage ?? '';
  for (const { pattern, hers, reason } of SENTENCES) {
    const list = pattern.exec(message)?.[1];
    if (list === undefined) continue;
    for (const key of namedIn(list)) refused.set(key, reason(record.name));
    return { refused, hers };
  }
  // Without the hint the engine joins on after the shop's words, which end in no full stop.
  const explained = EXPLAINED.exec(message)?.[1]?.replace(EXPLAINED_HINT, '');
  if (explained === undefined) return { refused, hers: false };
  for (const part of explained.split(/;\s*/)) {
    const colon = part.indexOf(':');
    if (colon < 0) continue;
    // The shop's own words for the field, up to the end of their first sentence.
    const words = /^[^.!?]*[.!?]?/.exec(part.slice(colon + 1).trim())?.[0].trim() ?? '';
    for (const key of keysOf(part.slice(0, colon))) {
      refused.set(
        key,
        words === '' ? `${record.name} did not take it.` : `${record.name} says: ${words}`,
      );
    }
  }
  return { refused, hers: true };
}

/**
 * The fields a failure's sentence asks the seller to check, in the order it names them: the
 * ones the shop marked at Post, with or without its own words. Read from the sentence alone, so
 * a listing's row can say where to check them without reading the change's history.
 */
export function fieldsToCheck(
  record: Pick<FormRecord, 'name' | 'errorCode' | 'errorMessage'>,
): ListingFormFieldKey[] {
  if (record.errorCode === null || !SHOP_REFUSALS.includes(record.errorCode)) return [];
  const { refused, hers } = refusedBySentence(record);
  return hers ? [...refused.keys()] : [];
}

/** The fields the script's last look found changed (`FormSeen.looks`), in the script's names. */
function changedAtLastLook(seen: JsonValue | null): string[] | null {
  if (typeof seen !== 'object' || seen === null || Array.isArray(seen)) return null;
  const { looks } = seen;
  if (!Array.isArray(looks)) return null;
  const last = looks.at(-1);
  if (typeof last !== 'object' || last === null || Array.isArray(last)) return null;
  const { changed } = last;
  if (!Array.isArray(changed)) return null;
  return changed.filter((field): field is string => typeof field === 'string');
}

/**
 * What the record says the shop did with each of `fields`, in their order. A field no source
 * names is `kept` only when the record shows the form held it, and `unknown` otherwise.
 */
export function formVerdicts(
  fields: readonly ListingFormField[],
  record: FormRecord,
): ListingFormFieldVerdict[] {
  const unknown: ListingFormFieldVerdict = { state: 'unknown', reason: null };
  const kept: ListingFormFieldVerdict = { state: 'kept', reason: null };

  // 1. Listora's own check: nothing was sent.
  if (record.issues.length > 0) {
    return fields.map((field) => {
      const issue = record.issues.find((entry) => field.issuePaths.includes(entry.field));
      return issue === undefined ? unknown : { state: 'refused', reason: issue.message };
    });
  }

  // 2. What the script saw at its last look.
  const changed = changedAtLastLook(record.seen);
  if (changed !== null) {
    const keys = new Set(changed.flatMap((field) => [...(SCRIPT_FIELDS[field] ?? [])]));
    return fields.map((field) =>
      keys.has(field.key)
        ? {
            state: 'refused',
            reason: `${record.name} kept changing it after Listora filled it in.`,
          }
        : kept,
    );
  }

  // 3. The sentence of a form the shop refused.
  if (record.errorCode === null || !SHOP_REFUSALS.includes(record.errorCode)) {
    return fields.map(() => unknown);
  }
  const { refused } = refusedBySentence(record);
  if (refused.size === 0) return fields.map(() => unknown);
  return fields.map((field) => {
    const reason = refused.get(field.key);
    return reason === undefined ? kept : { state: 'refused', reason };
  });
}
