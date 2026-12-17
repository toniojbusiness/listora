/**
 * "Are you sure?" on the server (docs/features/shop-removal.md, "Before anything is removed").
 * A tap that takes a listing off a shop, or removes an item, a shop, a client, or the account
 * from Listora, is done only once the seller has read what it does:
 *
 * - **The repeated tap** (the app installed before this, which cannot show a new box): the
 *   first tap changes nothing and is answered `409 confirmation_required` with one plain
 *   sentence that says exactly what would happen on her shop and in Listora, and that the same
 *   button, tapped again within two minutes, goes ahead. Only that repeated tap does it. A
 *   second tap within two seconds of the first is a slip of the finger, not an answer: it gets
 *   the sentence again.
 * - **The typed word** (the next app build and the website): the client shows what the tap does
 *   in its own box, the seller types `remove`, and the request carries it in `Listora-Confirm`.
 *   The refusal carries those words on their own for that box, without the line about tapping
 *   again: `fieldErrors[0]`, whose `field` is the header's name.
 *
 * The first tap is noted outside the request's transaction (which the refusal rolls back), per
 * member, action, and target, so another member's tap, or a tap on another listing, never
 * confirms it.
 */
import type { FastifyRequest } from 'fastify';
import { sql } from 'kysely';

import { inTransaction, type ConfirmedRemoval, type Db } from '@listora/db';

import { ApiError } from './errors.ts';
import type { Tenant } from './tenancy.ts';

/** How long after the first tap the repeated tap still counts. */
export const CONFIRM_WINDOW_SECONDS = 120;
/** A second tap sooner than this after the first is a double tap, not an answer. */
export const CONFIRM_MIN_GAP_SECONDS = 2;
/** The header a newer client sends with the word the seller typed. */
export const CONFIRM_HEADER = 'listora-confirm';
/** The word she types there. */
export const CONFIRM_WORD = 'remove';

export interface RemovalAsked {
  action: ConfirmedRemoval;
  /** The id of what would be removed, or the shop's name for an unlink. */
  target: string;
  /** What the tap does to her shop and to Listora, and what it leaves alone. */
  says: string;
}

/**
 * The sentence a first tap is answered with. It names no button: the same words are shown on
 * the item's screen, in a bulk action's results (where the button reads Try again), on a task,
 * and in Link accounts.
 */
export function confirmationSentence(asked: Pick<RemovalAsked, 'says'>): string {
  return `${asked.says} Nothing has changed yet. To go ahead, tap the same button again within 2 minutes.`;
}

/** What ending a listing does, for the sentence: on which shop, and what stays. */
export function endListingSays(shop: string): string {
  return `This ends the listing on ${shop}: buyers can no longer buy it there. The item stays in Listora, and you can put it back for sale later.`;
}

/** "Poshmark", "Poshmark and Depop", "Poshmark, Depop, and Mercari". */
export function shopList(names: readonly string[]): string {
  const unique = [...new Set(names)];
  if (unique.length <= 2) return unique.join(' and ');
  return `${unique.slice(0, -1).join(', ')}, and ${unique.at(-1) ?? ''}`;
}

/**
 * Passes when the request carries the typed word, or repeats a first tap in time; otherwise
 * notes the tap and throws `409 confirmation_required` with the sentence. Call it once every
 * other check of the request has passed and before anything is changed.
 */
export async function confirmRemoval(
  deps: { db: Db },
  tenant: Tenant,
  request: Pick<FastifyRequest, 'headers'>,
  asked: RemovalAsked,
): Promise<void> {
  const typed = request.headers[CONFIRM_HEADER];
  const key = {
    account_id: tenant.accountId,
    user_id: tenant.userId,
    action: asked.action,
    target: asked.target,
  };
  const confirmed = await inTransaction(deps.db, async (trx) => {
    if (typeof typed === 'string' && typed.trim().toLowerCase() === CONFIRM_WORD) {
      await trx
        .deleteFrom('removal_confirmation')
        .where((eb) => eb.and(key))
        .execute();
      return true;
    }
    const first = await trx
      .selectFrom('removal_confirmation')
      .select(sql<number>`extract(epoch from (now() - asked_at))::float8`.as('seconds'))
      .where((eb) => eb.and(key))
      .forUpdate()
      .executeTakeFirst();
    const seconds = first?.seconds ?? null;
    if (
      seconds !== null &&
      seconds >= CONFIRM_MIN_GAP_SECONDS &&
      seconds <= CONFIRM_WINDOW_SECONDS
    ) {
      await trx
        .deleteFrom('removal_confirmation')
        .where((eb) => eb.and(key))
        .execute();
      return true;
    }
    // A double tap keeps the first tap's time; a tap after the window starts over.
    if (seconds === null || seconds > CONFIRM_WINDOW_SECONDS) {
      await trx
        .insertInto('removal_confirmation')
        .values(key)
        .onConflict((conflict) =>
          conflict
            .columns(['account_id', 'user_id', 'action', 'target'])
            .doUpdateSet({ asked_at: sql<Date>`now()` }),
        )
        .execute();
    }
    return false;
  });
  if (!confirmed) {
    throw new ApiError('confirmation_required', confirmationSentence(asked), {
      fieldErrors: [{ field: CONFIRM_HEADER, message: asked.says }],
    });
  }
}
