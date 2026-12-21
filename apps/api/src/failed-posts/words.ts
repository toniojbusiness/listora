/**
 * The sentences of a listing that did not go through (docs/features/failed-posts.md), held to
 * the seller's words (docs/features/wording.md). A sentence the failed change already keeps is
 * never rewritten: these stand beside it.
 */
import { fieldsToCheck, type ListingFormFieldKey } from '@listora/automation';
import type { Marketplace, OperationKind } from '@listora/db';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';

/** "Couldn't list it on Depop": what happened, as the listing's own badge says it. */
export function failedPostTitle(kind: OperationKind, marketplace: Marketplace): string {
  const name = MARKETPLACE_NAMES[marketplace];
  return kind === 'relist'
    ? `Couldn't put it back for sale on ${name}`
    : `Couldn't list it on ${name}`;
}

/**
 * Why the fields cannot be changed now: an earlier try may have reached the shop, so the next
 * one reads the shop first and sends the listing as it was.
 */
export function cannotChangeNote(marketplace: Marketplace): string {
  const name = MARKETPLACE_NAMES[marketplace];
  return `Listora isn't sure whether an earlier try reached ${name}. Try again checks ${name} first and sends the listing as it was, so it can't be changed here yet.`;
}

/** An item's listing on another shop, for what a change to the item means there. */
export interface OtherListing {
  marketplace: Marketplace;
  /** For sale there now; otherwise it has not been sent, or did not go through. */
  forSale: boolean;
}

/**
 * Said before she changes a field that is the item's own while the item has a listing on
 * another shop: the item changes for every shop, a listing already for sale keeps what it has
 * there, and one not sent yet goes with the change. Absent when the item is on no other shop.
 */
export function alsoChangesNote(others: readonly OtherListing[]): string | undefined {
  const names = (forSale: boolean) =>
    joined(
      others
        .filter((other) => other.forSale === forSale)
        .map((other) => MARKETPLACE_NAMES[other.marketplace]),
    );
  const forSale = names(true);
  const waiting = names(false);
  if (forSale === null && waiting === null) return undefined;
  const sentences = ['This changes the item itself, for every shop.'];
  if (forSale !== null) {
    sentences.push(`Its listing on ${forSale} is already for sale and stays as it is there.`);
  }
  if (waiting !== null) {
    sentences.push(`Its listing on ${waiting} is sent with the change.`);
  }
  return sentences.join(' ');
}

/** The item's own fields, as a sentence names them. */
const ITEM_FIELD_WORDS: Partial<Record<ListingFormFieldKey, string>> = {
  size: 'the size',
  brand: 'the brand',
  condition: 'the condition',
  colors: 'the colours',
  material: 'the material',
  photos: 'the photos',
};

/**
 * Where to check the fields a failure's sentence names, for a listing's row: one more sentence
 * after the failure's own, only for a field that is the item's own, which the item's Edit
 * screen changes in every build of the app. The listing's own text has no such screen after a
 * listing that did not go through, so nothing is said of it. `null` when there is nothing to add.
 */
export function whereToCheck(failure: {
  marketplace: Marketplace;
  kind: OperationKind;
  status: string;
  errorCode: string | null;
  errorMessage: string | null;
}): string | null {
  if (failure.status !== 'failed' || (failure.kind !== 'create' && failure.kind !== 'relist')) {
    return null;
  }
  const named = fieldsToCheck({
    name: MARKETPLACE_NAMES[failure.marketplace],
    errorCode: failure.errorCode,
    errorMessage: failure.errorMessage,
  });
  const words = joined([...new Set(named.flatMap((key) => ITEM_FIELD_WORDS[key] ?? []))]);
  return words === null ? null : `To change ${words}, tap Edit on the item's screen.`;
}

/** The failure's sentence as a listing's row shows it: its own, then where to check, if anywhere. */
export function failureSentence(failure: Parameters<typeof whereToCheck>[0]): string | null {
  const where = whereToCheck(failure);
  if (failure.errorMessage === null || where === null) return failure.errorMessage;
  return `${failure.errorMessage} ${where}`;
}

/** "Depop", "Depop and Poshmark", "Depop, eBay and Poshmark"; `null` for none. */
function joined(words: readonly string[]): string | null {
  if (words.length === 0) return null;
  if (words.length === 1) return words[0] ?? null;
  return `${words.slice(0, -1).join(', ')} and ${words.at(-1) ?? ''}`;
}
