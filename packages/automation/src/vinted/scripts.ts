/**
 * The Vinted automation scripts (docs/features/vinted.md), which the iPhone app runs in the
 * seller's own session through the page modules in `pages/` (the browser runner runs the same
 * ones in tests). Vinted never runs in the cloud.
 *
 * - `health` (M3): opens the seller's profile settings and reads the member signed in.
 * - `listings` (M4): one page of the seller's wardrobe from Vinted's web API, then each listing
 *   for sale's own item read for its description and details, for an import (a listing Listora
 *   holds is taken from the wardrobe's record, without its text); `listingPages`:
 *   named listings' own item reads, for the photos an item made from less still lacks.
 * - `orders` (M4, M6): the seller's sold orders, in progress and completed, each with the items
 *   that sold in it (a bundle sells several), whether it shipped, for the sales history and sale
 *   checks; an order the buyer has not paid for yet is no sale. A check also reads the newest
 *   canceled ones, and those in progress Vinted says canceled, so a sale Listora recorded of one
 *   no longer stands.
 *
 * **A read call makes few page reads.** Every page read on a seller's Vinted waits at least 30
 * seconds (`VINTED_READ_PACING`), so a call reads at most `VINTED_READS_PER_CALL` pages and
 * ends well inside its time. `listings` and `orders` then hand back where they stopped (a
 * cursor), and the next call goes on from there: a wardrobe of new listings comes in three
 * listings a call, and a check with new orders four orders a call.
 * - `create` (M5): fills the upload form and uploads; only Upload changes anything. A later
 *   attempt first looks for the listing by its SKU line, so a create Vinted already took is
 *   never posted twice (Vinted bans the same item listed twice).
 * - `price` (M5): the edit form's price, then Save.
 * - `end` (M5): Hide, which keeps the listing; `relist`: Unhide. Never a delete: Vinted's terms
 *   ban deleting and relisting the same item. Vinted refuses to hide a listing it is reviewing,
 *   so an end waits for the review (`not_yet`).
 * - `read` (M5): the listing from Vinted's web API, by its id or else by its SKU line; one Vinted
 *   is reviewing reads as not live yet (`inReview`), never as listed.
 * - `labels` (M8): each order's shipment from its web API read, for Pack check: its carrier,
 *   tracking number, label or QR code, and ship-by date (`pages/shipment.ts`). Only reads.
 *
 * - `offers` (M7): the buyers' offers waiting on the seller, from their newest conversations
 *   (Vinted's offers live in the conversation about the item), a step per conversation;
 *   `offer`: one offer as it stands now, an answer's read-back.
 * - `answerOffer` (M7): accept, decline, or counter one offer on its own conversation page; only
 *   the answer's own confirmation changes anything, and Listora sends no message of its own.
 *
 * The listing scripts serve a seller only once they passed live (`LISTING_AUTOMATION_NOT_VERIFIED`
 * in `@listora/marketplaces`); until then they run only in the owner's Test mode.
 */
import type {
  ListedListing,
  ListingRef,
  RemoteOffer,
  RemoteListing,
  OperationRequest,
  RemoteListingState,
  RemoteOrder,
  RemoteOrderItem,
  RemoteOrderLabel,
} from '@listora/marketplaces';

import { answerOnOfferPage } from '../adapter/offer-page.ts';
import type { PhotoSource } from '../adapter/photos.ts';
import {
  mayHaveAppliedBefore,
  sellerIdentity,
  type AutomationScripts,
  type OrdersPage,
  type WriteResult,
} from '../adapter/script-call.ts';
import { listingSku } from '../adapter/sku-line.ts';
import type { StepRunner } from '../runner/types.ts';
import { currentMember, openAccount, signedInMember } from './pages/account-page.ts';
import {
  orderProgress,
  orderTime,
  priceCents,
  readItem,
  readSoldOrders,
  readTransaction,
  readTransactionItems,
  readWardrobePage,
  type VintedItem,
  type VintedOrderProgress,
  type VintedOrderRecord,
} from './pages/api.ts';
import { changed, type VintedSite } from './pages/common.ts';
import { offers, openItemPage, toggleHidden } from './pages/item-page.ts';
import { listingDetails } from './pages/listing-details.ts';
import { orderLabel } from './pages/shipment.ts';
import {
  readConversationIds,
  readPendingConversationOffer,
  readVintedOffer,
  vintedOfferPages,
} from './pages/offers.ts';
import {
  fillPrice,
  fillUploadForm,
  openEditForm,
  openUploadForm,
  submitUploadForm,
  type FillProblem,
  type Submitted,
} from './pages/upload-form.ts';
import { VINTED_LIMITS, type VintedListingPayload } from './payload.ts';
import { VINTED_ID, VINTED_LISTING_READS_PER_CALL, VINTED_READS_PER_CALL } from './site.ts';

/**
 * Sold-order pages (20 each) a sale check reads per list, and the orders of a list whose items
 * it reads. Each order is a page read of its own, half a minute after the one before, so a
 * check reads the newest twelve of a list at the most (three calls); a list with more new sales
 * than that since the last check leaves the older ones unread.
 */
export const ORDER_LIMITS = { pages: 2, reads: 12 } as const;
/**
 * What the sales history (a check with no `since`) reads at the most: the newest twelve sales in
 * progress and the newest twelve completed, about twenty minutes of the app being open. Older
 * sales are not brought in.
 */
export const HISTORY_ORDER_LIMITS = { pages: 2, reads: 12 } as const;

/** The lists of sold orders read, in this order, and the step that reads each. */
const ORDER_LISTS = [
  { status: 'in_progress', step: 'read your sales in progress' },
  { status: 'completed', step: 'read your completed sales' },
  { status: 'canceled', step: 'read your canceled sales' },
] as const;
/**
 * The canceled orders a check reads: the newest page, and only those paid for this long before
 * the check's `since` at the most (an order is refunded at the latest a few weeks after it was
 * paid for: 5 business days to ship it, its way to the buyer, and their 2 days). Only the list:
 * a canceled order needs no read of its own, it is matched to a sale by its id. The sales history
 * reads none: a canceled order is no sale.
 */
export const CANCELED_ORDER_LIMITS = { pages: 1, lookbackMs: 30 * 24 * 3_600_000 } as const;

/**
 * How many of the newest wardrobe listings a lookup by SKU reads. A listing whose id Listora
 * never learned is one it just posted, so it is among the newest.
 */
export const SKU_LOOKUP_DEPTH = 8;
/** How long an end waits at the soonest for Vinted to finish reviewing a listing. */
export const REVIEW_WAIT_MS = 60_000;

export interface VintedScriptOptions {
  site: VintedSite;
  photos: PhotoSource;
}

export function createVintedScripts(
  options: VintedScriptOptions,
): AutomationScripts<VintedListingPayload> {
  const { site } = options;

  /** Opens the seller's settings, a Vinted page the web API reads go from. */
  const openSettings = (step: StepRunner): Promise<void> =>
    step('open your profile settings', { mutates: false }, (page) => openAccount(page, site));

  /**
   * The listing as Vinted's web API shows it to its seller, read from an open Vinted page;
   * `null` for one it doesn't have (or a draft, which is no listing).
   */
  const readListing = (step: StepRunner, id: string): Promise<ListedItem | null> =>
    step('read the listing', { mutates: false }, async (page) => {
      await openAccount(page, site);
      return listedItem(await readItem(page, site, id));
    });

  /** The listing among the seller's newest whose description ends with this SKU, if any. */
  async function findBySku(
    step: StepRunner,
    sku: string,
    title?: string,
  ): Promise<ListedItem | null> {
    const memberId = await step('find your wardrobe', { mutates: false }, async (page) => {
      await openAccount(page, site);
      return (await currentMember(page, site)).id;
    });
    const recent = await step('look at the newest listings', { mutates: false }, (page) =>
      readWardrobePage(page, site, memberId, 1),
    );
    // Listings with the listing's title first: the seller's others needn't be read.
    const listed = recent.items.filter((one) => one.state !== null);
    const titled = title === undefined ? [] : listed.filter((one) => one.state?.title === title);
    const candidates = titled.length > 0 ? titled : listed.slice(0, SKU_LOOKUP_DEPTH);
    for (const candidate of candidates) {
      const id = candidate.state?.externalListingId;
      if (id === undefined) continue;
      const read = await step('look for the SKU', { mutates: false }, (page) =>
        readItem(page, site, id),
      );
      const found = listedItem(read);
      if (found?.sku === sku) return found;
    }
    return null;
  }

  /** Posts a new listing from the payload: the upload form, then Upload. */
  async function createListing(
    op: OperationRequest<VintedListingPayload>,
    step: StepRunner,
  ): Promise<WriteResult> {
    const payload = op.payload;
    if (payload === null) throw new Error('a create has a payload');
    const sku = listingSku(op.listing);
    if (mayHaveAppliedBefore(op)) {
      // An earlier attempt may have gone through: Vinted bans the same item listed twice.
      const earlier = await findBySku(step, sku, payload.title);
      if (earlier !== null) {
        return { type: 'applied', externalListingId: earlier.state.externalListingId };
      }
    }
    const files = await step('get the photos', { mutates: false }, (_page, signal) =>
      Promise.all(payload.photos.map((photo) => options.photos.fetch(photo.url, signal))),
    );
    await step('open the upload form', { mutates: false, timeScale: 2 }, (page) =>
      openUploadForm(page, site),
    );
    const problem = await step('fill in the listing', { mutates: false, timeScale: 3 }, (page) =>
      fillUploadForm(page, payload, sku, files),
    );
    if (problem !== null) return refusedFill(problem);
    const result = await step('upload', { mutates: true, timeScale: 3 }, async (page) =>
      submitted(await submitUploadForm(page)),
    );
    if (result.type !== 'applied' || result.externalListingId !== undefined) return result;
    // Vinted's page after Upload didn't name the listing: it is found by its SKU in the same
    // run. Not finding it yet leaves it to the operation's check.
    try {
      const found = await findBySku(step, sku, payload.title);
      if (found !== null) {
        return { ...result, externalListingId: found.state.externalListingId };
      }
    } catch {
      // The check reads it back later.
    }
    return result;
  }

  /**
   * The listing as a read-back: by its id, else found by its SKU line among the newest (not
   * finding it that way is no proof it is gone). One Vinted is reviewing is not live yet, and
   * never gone. A 404 for its id is not taken as gone either: Vinted's answer for an item its
   * seller deleted is not read yet, and a new upload may not be readable at once.
   */
  async function readBack(ref: ListingRef, step: StepRunner): Promise<RemoteListingState> {
    const id = ref.externalListingId;
    const read = id === null ? await findBySku(step, listingSku(ref)) : await readListing(step, id);
    if (read === null) return { found: false, authoritative: false };
    if (read.inReview) return { found: false, authoritative: false, inReview: true };
    return read.state;
  }

  return {
    create: (op, step) => createListing(op, step),
    price: async (op, step) => {
      const priceCents = op.desired.priceCents;
      if (priceCents === undefined) {
        return { type: 'rejected', code: 'missing_price', message: 'There is no price to set.' };
      }
      if (priceCents < VINTED_LIMITS.minPriceCents || priceCents > VINTED_LIMITS.maxPriceCents) {
        return {
          type: 'rejected',
          code: 'invalid_price',
          message: 'Vinted prices are from $1 to $5,000.',
        };
      }
      const id = op.listing.externalListingId;
      if (id === null) return notListed();
      // Vinted shows no edit form for a listing that sold, or one it is reviewing.
      const shown = await readListing(step, id);
      if (shown === null) return notListed();
      if (shown.state.status === 'sold') return sold();
      if (shown.inReview) return inReview('changed');
      const opened = await step('open the edit form', { mutates: false, timeScale: 2 }, (page) =>
        openEditForm(page, site, id),
      );
      if (opened === 'missing') return notListed();
      if (opened === 'not_editable') {
        throw changed('edit form', 'shows no price for a listing that has not sold');
      }
      await step('fill in the price', { mutates: false }, (page) => fillPrice(page, priceCents));
      return step('save', { mutates: true, timeScale: 2 }, async (page) =>
        submitted(await submitUploadForm(page)),
      );
    },
    end: async (op, step) => {
      const id = op.listing.externalListingId;
      if (id === null) return notListed();
      const shown = await readListing(step, id);
      if (shown === null) return notListed();
      // Sold or hidden already: nothing is live, and the read-back decides.
      if (shown.state.status !== 'active') return { type: 'applied' };
      // Vinted won't hide (or delete) a listing it is reviewing: wait for the review.
      if (shown.inReview) return inReview('hidden');
      return step('hide', { mutates: true }, async (page) => {
        if (!(await openItemPage(page, site, id)) || !(await offers(page, 'hide'))) {
          throw changed('listing page', 'offers no Hide for a listing for sale');
        }
        await toggleHidden(page, 'hide');
        return { type: 'applied' };
      });
    },
    relist: async (op, step) => {
      const id = op.listing.externalListingId;
      if (id === null) return notListed();
      const shown = await readListing(step, id);
      if (shown === null) return notListed();
      if (shown.state.status === 'sold') return sold();
      // For sale already, or in Vinted's review on its way there: the read-back decides.
      if (shown.state.status === 'active') return { type: 'applied', externalListingId: id };
      return step('unhide', { mutates: true }, async (page) => {
        if (!(await openItemPage(page, site, id)) || !(await offers(page, 'unhide'))) {
          throw changed('listing page', 'offers no Unhide for a hidden listing');
        }
        await toggleHidden(page, 'unhide');
        return { type: 'applied', externalListingId: id };
      });
    },
    read: async (ref, step) => readBack(ref, step),
    health: (step) =>
      step('open your profile settings', { mutates: false }, async (page) => {
        await openAccount(page, site);
        return sellerIdentity(await signedInMember(page, site));
      }),
    listings: async (cursor, step, held) => {
      // The cursor is the wardrobe's page number, and where in that page an earlier call
      // stopped (`3#12`). A listing Listora already has settles by its id alone, so the
      // wardrobe's record of it is all it needs: no read of its own.
      const at = wardrobeCursor(cursor);
      // The settings page and the member signed in, then the wardrobe's page.
      let reads = 3;
      const memberId = await step('find your wardrobe', { mutates: false }, async (page) => {
        await openAccount(page, site);
        return (await currentMember(page, site)).id;
      });
      const shown = await step('read your listings for sale', { mutates: false }, (page) =>
        readWardrobePage(page, site, memberId, at.page),
      );
      const listings: ListedListing[] = [];
      // The listings this call read on their own: each shows every photo it has.
      const ownPages: string[] = [];
      let index = at.from;
      for (; index < shown.items.length; index += 1) {
        const listed = shown.items[index];
        if (listed?.state?.status !== 'active') continue;
        const { externalListingId } = listed.state;
        if (held.has(externalListingId)) {
          listings.push(fromWardrobe(listed));
          continue;
        }
        // The rest of this wardrobe page is the next call's: a call makes few page reads.
        if (reads === VINTED_READS_PER_CALL) break;
        reads += 1;
        const read = await step('read a listing', { mutates: false }, (page) =>
          readItem(page, site, externalListingId),
        );
        // Gone, sold, or hidden since the wardrobe was read: nothing to import.
        if (read?.state?.status !== 'active') continue;
        listings.push(listedListing(read));
        ownPages.push(externalListingId);
      }
      return {
        listings,
        next:
          index < shown.items.length
            ? `${String(at.page)}${CURSOR_FROM}${String(index)}`
            : shown.hasNext
              ? String(at.page + 1)
              : null,
        ...(ownPages.length === 0 ? {} : { ownPages }),
      };
    },
    listingPages: async (ids, step) => {
      // Each named listing's own item read, for sale or sold: every photo it has. One Vinted
      // no longer has (a 404) was read, and shows no listing any more. The ones past this
      // call's reads are not among the pages read, and are asked for again.
      const listings: ListedListing[] = [];
      const ownPages: string[] = [];
      const named = ids.filter((id) => VINTED_ID.test(id)).slice(0, VINTED_LISTING_READS_PER_CALL);
      if (named.length === 0) return { listings, next: null, ownPages };
      await openSettings(step);
      for (const id of named) {
        const read = await step('read a listing', { mutates: false }, (page) =>
          readItem(page, site, id),
        );
        ownPages.push(id);
        // Deleted, or a draft: no listing to show.
        const listed = listedItem(read);
        if (listed === null) continue;
        listings.push(listedListing(listed));
      }
      return { listings, next: null, ownPages };
    },
    offers: async (step) => {
      // The member, then their newest conversations, then each one's offer, a step each, as
      // Depop's offers are read: a conversation is one read of Vinted's web API.
      const { memberId, conversations } = await step(
        'read your conversations',
        { mutates: false },
        async (page) => {
          await openAccount(page, site);
          const member = await currentMember(page, site);
          return { memberId: member.id, conversations: await readConversationIds(page, site) };
        },
      );
      const offers: RemoteOffer[] = [];
      for (const conversationId of conversations) {
        offers.push(
          ...(await step("read a conversation's offer", { mutates: false }, (page) =>
            readPendingConversationOffer(page, site, memberId, conversationId),
          )),
        );
      }
      return offers;
    },
    offer: (ref, step) =>
      step('read the offer', { mutates: false }, async (page) => {
        await openAccount(page, site);
        return readVintedOffer(page, site, ref);
      }),
    answerOffer: (request, step) => answerOnOfferPage(step, vintedOfferPages(site), request),
    orders: async (since, step, cursor) => {
      const limits = since === null ? HISTORY_ORDER_LIMITS : ORDER_LIMITS;
      const at = ordersCursor(cursor ?? null);
      // The sales history reads no canceled orders: a canceled order is no sale.
      const lists = since === null ? ORDER_LISTS.slice(0, 2) : ORDER_LISTS;
      // Canceled orders count back to this long before the check's `since`.
      const oldestCanceled =
        since === null ? null : since.getTime() - CANCELED_ORDER_LIMITS.lookbackMs;
      const orders: RemoteOrder[] = [];
      await openSettings(step);
      let reads = 1;
      /** Where the next call goes on: this call made its page reads. */
      const stopAt = (list: number, number: number, index: number, read: number): OrdersPage => ({
        orders,
        next: [list, number, index, read].join(CURSOR_PART),
      });
      for (let list = at.list; list < lists.length; list += 1) {
        const state = lists[list];
        if (state === undefined) break;
        const resumed = list === at.list;
        const pages = state.status === 'canceled' ? CANCELED_ORDER_LIMITS.pages : limits.pages;
        let index = resumed ? at.index : 0;
        // The orders of this list whose items were read so far, in this call and before it.
        let read = resumed ? at.read : 0;
        list: for (let number = resumed ? at.page : 1; number <= pages; number += 1, index = 0) {
          if (reads === VINTED_READS_PER_CALL) return stopAt(list, number, index, read);
          reads += 1;
          const shown = await step(state.step, { mutates: false }, (page) =>
            readSoldOrders(page, site, state.status, number),
          );
          for (; index < shown.orders.length; index += 1) {
            const order = shown.orders[index];
            if (order === undefined) break;
            const soldAt = orderTime(order);
            if (state.status === 'canceled') {
              // Only the list: a canceled order is matched to a sale by its id.
              if (oldestCanceled !== null && soldAt.getTime() < oldestCanceled) break list;
              orders.push(canceledOrder(order, soldAt));
              continue;
            }
            // Newest first: once one was paid for before `since`, so was every one after it.
            if (since !== null && soldAt < since) break list;
            const progress = orderProgress(order, state.status);
            // Not paid for yet (an accepted offer): no sale, and nothing to read.
            if (progress === 'unpaid') continue;
            if (progress === 'canceled') {
              orders.push(canceledOrder(order, soldAt));
              continue;
            }
            if (read === limits.reads) break list;
            if (reads === VINTED_READS_PER_CALL) return stopAt(list, number, index, read);
            reads += 1;
            read += 1;
            const items = await step('read the order', { mutates: false }, (page) =>
              readTransactionItems(page, site, order.transaction_id),
            );
            // Gone since the list was read (Vinted deleted it): nothing Listora can tell of it.
            if (items === null) continue;
            const shipped = shippedFrom(progress);
            orders.push({
              externalOrderId: order.transaction_id,
              soldAt,
              ...(shipped === undefined ? {} : { shipped }),
              items: orderItems(order, items),
            });
          }
          if (!shown.hasNext) break;
        }
      }
      return { orders, next: null };
    },
    labels: async (orders, step) => {
      // One read per order, by its transaction id (Listora names a Vinted sale by it).
      if (orders.length === 0) return [];
      await openSettings(step);
      const labels: RemoteOrderLabel[] = [];
      for (const order of orders) {
        // Not a Vinted order id: no order of Vinted's to read.
        if (!VINTED_ID.test(order.externalOrderId)) {
          labels.push({ externalOrderId: order.externalOrderId, found: false });
          continue;
        }
        const transaction = await step('read the order', { mutates: false }, (page) =>
          readTransaction(page, site, order.externalOrderId),
        );
        labels.push(
          transaction === null
            ? { externalOrderId: order.externalOrderId, found: false }
            : orderLabel(order, transaction, site),
        );
      }
      return labels;
    },
  };
}

/** Between a wardrobe page's number and the place in it a `listings` cursor goes on from. */
const CURSOR_FROM = '#';

/**
 * A `listings` cursor: the wardrobe's page number (`3`), and the index in that page an earlier
 * call stopped at (`3#12`); `null` is the first page from its start.
 */
function wardrobeCursor(cursor: string | null): { page: number; from: number } {
  if (cursor === null) return { page: 1, from: 0 };
  const [page, from = '0', ...rest] = cursor.split(CURSOR_FROM);
  const at = { page: Number(page), from: Number(from) };
  if (rest.length > 0 || !/^\d{1,6}$/.test(page ?? '') || !/^\d{1,6}$/.test(from) || at.page < 1) {
    throw new Error(`a Vinted listings cursor is a page number, not ${cursor}`);
  }
  return at;
}

/** Between the parts of an `orders` cursor. */
const CURSOR_PART = '.';

/**
 * An `orders` cursor, where an earlier call of the same check stopped: the list (its place in
 * `ORDER_LISTS`), that list's page, the index in the page, and how many of the list's orders
 * were read so far (`0.1.4.4`); `null` is the start.
 */
function ordersCursor(cursor: string | null): {
  list: number;
  page: number;
  index: number;
  read: number;
} {
  if (cursor === null) return { list: 0, page: 1, index: 0, read: 0 };
  const parts = cursor.split(CURSOR_PART);
  const [list = NaN, page = NaN, index = NaN, read = NaN] = parts.map(Number);
  if (
    parts.length !== 4 ||
    parts.some((part) => !/^\d{1,6}$/.test(part)) ||
    list >= ORDER_LISTS.length ||
    page < 1
  ) {
    throw new Error(`a Vinted orders cursor names a list, a page, and a place, not ${cursor}`);
  }
  return { list, page, index, read };
}

/** An item that is a listing: not a draft. */
type ListedItem = VintedItem & { state: RemoteListing };

function listedItem(item: VintedItem | null): ListedItem | null {
  const state = item?.state ?? null;
  return item === null || state === null ? null : { ...item, state };
}

/** A change to a listing that is not on Vinted (yet, or any more). */
function notListed(): WriteResult {
  return { type: 'rejected', code: 'not_listed', message: 'This listing is not on Vinted.' };
}

function sold(): WriteResult {
  return {
    type: 'rejected',
    code: 'listing_sold',
    message: 'This listing sold on Vinted, so it cannot be changed.',
    fixHint: 'List the item again as a new Vinted listing.',
  };
}

/** Vinted reviews the listing and won't let it be changed (`hidden`, `changed`) until it's done. */
function inReview(what: 'hidden' | 'changed'): WriteResult {
  return {
    type: 'not_yet',
    code: 'in_review',
    message: `Vinted is reviewing this listing and won't let it be ${what} until the review ends. Listora tries again.`,
    retryAfterMs: REVIEW_WAIT_MS,
  };
}

/**
 * After Upload or Save: Vinted's refusal, or the listing it opened. The listing is read back by
 * the operation's check, not here: the submit already happened.
 */
function submitted(outcome: Submitted): WriteResult {
  if (outcome.type === 'refused') {
    return { type: 'rejected', code: 'validation_failed', message: outcome.message };
  }
  return outcome.itemId === null
    ? { type: 'applied' }
    : { type: 'applied', externalListingId: outcome.itemId };
}

/** A form that can't take the listing as it is, before anything was sent. */
function refusedFill(problem: FillProblem): WriteResult {
  switch (problem.type) {
    case 'size_not_offered':
      return {
        type: 'rejected',
        code: 'size_not_offered',
        message:
          problem.size === null
            ? `Vinted needs a size for this category${examples(problem.offered)}.`
            : `Vinted doesn't offer size ${problem.size} for this category${examples(problem.offered)}.`,
        fixHint: "Set the listing's Size to one of Vinted's sizes, or list it in Vinted.",
      };
    case 'package_size_required':
      return {
        type: 'rejected',
        code: 'package_size_required',
        message: 'Vinted needs a package size for this listing, and it recommends none.',
        fixHint: "Add a Package size (small, medium, or large) to the listing's details.",
      };
  }
}

function examples(offered: readonly string[]): string {
  return offered.length === 0 ? '' : ` (its sizes include ${offered.join(', ')})`;
}

/**
 * A listing Listora holds, as the wardrobe's list shows it: its state, title, and price now.
 * Its text is left unsaid, whatever the list's record carries: only a listing's own record
 * shows its whole text, and an import follows the words a read shows (a held listing's stored
 * text and code line follow the shop, docs/features/imports.md). A list that showed a part of
 * the text would otherwise replace the text Listora stores, and with it the code line the
 * seller wrote under it.
 */
function fromWardrobe(item: VintedItem): ListedListing {
  const listed = listedListing(item);
  return {
    ...listed,
    description: null,
    details: { ...listed.details, sku: null },
    fromList: true,
  };
}

/** An item for sale as an import takes it, with its details. */
function listedListing(item: VintedItem): ListedListing {
  if (item.state === null) throw new Error('a draft is not a listing');
  return { ...item.state, details: listingDetails(item.record, item.sku) };
}

/**
 * Whether an order shipped: sent, on its way, delivered, or completed (delivered, and the buyer
 * confirmed it or two days passed), or still waiting to be sent; unknown words say nothing.
 */
function shippedFrom(progress: VintedOrderProgress): boolean | undefined {
  if (progress === 'shipped' || progress === 'completed') return true;
  if (progress === 'to_ship') return false;
  return undefined;
}

/**
 * A canceled order as its list shows it: no sale, so no items; it is matched to a sale Listora
 * recorded by its id alone.
 */
function canceledOrder(order: VintedOrderRecord, soldAt: Date): RemoteOrder {
  return { externalOrderId: order.transaction_id, soldAt, canceled: true, items: [] };
}

/**
 * The order's items: each that sold in it, at its own price (a bundle's), or the order's price
 * when it sold one; the order's own title and price when its read showed no item.
 */
function orderItems(order: VintedOrderRecord, items: readonly VintedItem[]): RemoteOrderItem[] {
  if (items.length === 0) {
    return [
      {
        externalListingId: null,
        title: order.title ?? null,
        priceCents: priceCents(order.price, undefined),
        currency: 'USD',
      },
    ];
  }
  return items.flatMap((item): RemoteOrderItem[] => {
    if (item.state === null) return [];
    const listing: ListedListing = {
      ...item.state,
      status: 'sold',
      details: listingDetails(item.record, item.sku),
    };
    return [
      {
        externalListingId: item.state.externalListingId,
        title: item.state.title ?? order.title ?? null,
        priceCents:
          items.length === 1 && order.price !== undefined
            ? priceCents(order.price, undefined)
            : (item.state.priceCents ?? 0),
        currency: 'USD',
        listing,
      },
    ];
  });
}
