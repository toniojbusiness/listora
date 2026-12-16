/**
 * The Poshmark automation scripts: how each operation is done on Poshmark's pages (adapter.ts
 * describes it). They are the one definition both hosts run: the browser runner, and the
 * iPhone app for a seller whose Poshmark runs on their phone (docs/features/phone-execution.md).
 */
import type {
  LabelReadRequest,
  ListedListing,
  ListingRef,
  OperationRequest,
  RemoteOrder,
  RemoteOrderLabel,
} from '@listora/marketplaces';

import {
  mayHaveAppliedBefore,
  sellerIdentity,
  type AutomationScripts,
  type WriteResult,
} from '../adapter/script-call.ts';
import type { PhotoSource } from '../adapter/photos.ts';
import { PageChangedError } from '../runner/errors.ts';
import type { StepRunner } from '../runner/types.ts';
import { loggedInSeller } from './pages/account.ts';
import { readClosetPage } from './pages/closet-page.ts';
import {
  addPhotos,
  chooseCatalog,
  chooseColors,
  chooseSizeAndCondition,
  fillSku,
  fillBrand,
  fillPrices,
  fillText,
  newListingId,
  openForm,
  privateSku,
  setAvailability,
  setPrice,
  shownAvailability,
  submit,
  type Availability,
} from './pages/listing-form.ts';
import {
  openListing,
  openListingPage,
  readListing,
  sellersListing,
  shareToFollowers,
  type ListingPage,
} from './pages/listing-page.ts';
import { readSale, readSales, type PoshmarkSale } from './pages/sales-page.ts';
import { poshmarkOfferPages, readOffers } from './pages/offers-page.ts';
import { answerOnOfferPage, readOfferPage } from '../adapter/offer-page.ts';
import { listingDetails, showsOnlyCover } from './pages/listing-details.ts';
import { cents, remoteListing, revision, type ListingRecord } from './pages/state.ts';
import { type PoshmarkListingPayload } from './payload.ts';
import type { PoshmarkSite } from './site.ts';
import { listingIdFromPath, type ClosetQuery } from './site.ts';

/** How far Listora looks for a listing it may have posted already (see `findBySku`). */
export const SKU_LOOKUP = {
  /** Closet pages (48 listings each, newest first) searched. */
  closetPages: 3,
  /** Listings whose private SKU is checked, newest first. */
  candidates: 12,
  /** Without a title to search for, only listings created this recently are candidates. */
  recentMs: 72 * 3_600_000,
} as const;

/** How often, and how far apart, a listing page that shows no listing is read again. */
const SETTLE_LOOKS = 4;
const SETTLE_WAIT_MS = 30_000;
/** How often, and how far apart, a new listing's own page is read right after List. */
const NEW_LOOKS = 3;
const NEW_WAIT_MS = 5_000;

/** Sold-item pages read per sale check (48 each, the newest sales among them). */
const SOLD_PAGES = 5;
/** Sold-item pages the sales history (a check with no `since`) reads at most: 1,200 sales. */
const HISTORY_SOLD_PAGES = 25;
/** Order pages one label read opens at most, for labels the sales list does not show. */
export const MAX_SALE_PAGES = 5;

/**
 * Listings whose own pages one call reads at most (an import's page, or a read of named
 * listings). A page is a load of a few seconds and a call has five minutes, so 20 stay well
 * inside it on a slow connection; an import's call that stops there hands the rest of its
 * closet page to the next call.
 */
export const MAX_OWN_PAGES_PER_CALL = 20;

/**
 * Between a closet page's `max_id` and the place in it a `listings` call goes on from
 * (`<max_id>#<index>`, the first page's as `#<index>`). Poshmark's cursors are numbers.
 */
const CURSOR_FROM = '#';

/** Where a `listings` call reads: the closet page (`null` for the first) and from which record. */
function closetCursor(cursor: string | null): { maxId: string | null; from: number } {
  if (cursor === null) return { maxId: null, from: 0 };
  const split = cursor.lastIndexOf(CURSOR_FROM);
  if (split === -1) return { maxId: cursor, from: 0 };
  const from = Number(cursor.slice(split + 1));
  if (!Number.isSafeInteger(from) || from < 0) {
    throw new Error(`a Poshmark listings cursor ends with a place in its page, not ${cursor}`);
  }
  return { maxId: split === 0 ? null : cursor.slice(0, split), from };
}

/**
 * Fills in the details of a new or changed listing, one step per part of the form (a create, a
 * revise, and the recordings of the form's shapes, docs/features/recorded-pages.md).
 */
export async function fillListing(
  step: StepRunner,
  payload: PoshmarkListingPayload,
): Promise<void> {
  const { catalog, size, condition } = payload;
  if (catalog === null || size === null || condition === null) {
    // Validation refuses such a payload before any attempt; this guards the form all the same.
    throw new Error('the listing has no Poshmark catalog, size, or condition');
  }
  await step('fill in the title and description', { mutates: false, timeScale: 2 }, (page) =>
    fillText(page, payload),
  );
  await step('fill in the prices', { mutates: false, timeScale: 2 }, (page) =>
    fillPrices(page, payload),
  );
  await step('fill in the brand', { mutates: false, timeScale: 2 }, (page) =>
    fillBrand(page, payload.brand),
  );
  await step('choose the category', { mutates: false, timeScale: 2 }, (page) =>
    chooseCatalog(page, catalog),
  );
  await step('choose the size and condition', { mutates: false, timeScale: 2 }, (page) =>
    chooseSizeAndCondition(page, size, condition),
  );
  await step('choose the colors', { mutates: false, timeScale: 2 }, (page) =>
    chooseColors(page, payload.colors),
  );
}

export interface PoshmarkScriptOptions {
  /** The site the scripts drive: Poshmark, or its stand-in in development and tests. */
  site: PoshmarkSite;
  photos: PhotoSource;
  /**
   * How long between looks at a listing page that shows no listing without saying it is gone
   * (default 30 seconds, as Poshmark takes); tests shorten it.
   */
  settleWaitMs?: number;
  /**
   * How long between looks at a listing just listed whose page shows none yet (default 5
   * seconds); tests shorten it.
   */
  newWaitMs?: number;
}

export function createPoshmarkScripts(
  options: PoshmarkScriptOptions,
): AutomationScripts<PoshmarkListingPayload> {
  const { site } = options;
  const settleWaitMs = options.settleWaitMs ?? SETTLE_WAIT_MS;
  const newWaitMs = options.newWaitMs ?? NEW_WAIT_MS;
  const skuOf = (listing: ListingRef): string => listing.externalSku ?? listing.listingId;

  const notListed = (): WriteResult => ({
    type: 'rejected',
    code: 'not_listed',
    message: 'This listing is not on Poshmark yet.',
  });
  // Poshmark hides a listing it removed under its rules: nothing changes it until Poshmark
  // shows it again.
  const hiddenListing = (): WriteResult => ({
    type: 'rejected',
    code: 'hidden',
    message:
      'Poshmark is hiding this listing, as it does with a listing it removed under its rules.',
    fixHint: 'Check the listing in Poshmark.',
  });

  /**
   * The id of the seller's listing with this private SKU, or `null`. Poshmark can't search by
   * SKU, so the closet is searched for the title (or, without one, its recent listings are
   * taken), and each candidate's edit form shows its SKU. Newest first, within `SKU_LOOKUP`.
   */
  async function findBySku(
    step: StepRunner,
    sku: string,
    title?: string,
    { search = true }: { search?: boolean } = {},
  ): Promise<string | null> {
    const username = await seller(step);
    const since = Date.now() - SKU_LOOKUP.recentMs;
    const matches = (listing: ListingRecord): boolean =>
      title === undefined ? Date.parse(listing.created_at) >= since : listing.title === title;
    // Poshmark's closet search lags behind a listing just made: right after List, its newest
    // listings are read instead (`search: false`), where the new one already is.
    const query = title === undefined || !search ? {} : { query: title };
    const { listings } = await closet(
      step,
      username,
      { availability: 'all', newestFirst: true, ...query },
      {
        maxPages: SKU_LOOKUP.closetPages,
        enough: (found) => found.filter(matches).length >= SKU_LOOKUP.candidates,
      },
    );
    const candidates = listings
      .filter(matches)
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
      .slice(0, SKU_LOOKUP.candidates);
    for (const [index, candidate] of candidates.entries()) {
      if (
        await hasSku(step, candidate.id, sku, `check the SKU of candidate ${String(index + 1)}`)
      ) {
        return candidate.id;
      }
    }
    return null;
  }

  /** Whether the listing's edit form, as heavy a page as the listing form, shows this SKU. */
  function hasSku(step: StepRunner, id: string, sku: string, name: string): Promise<boolean> {
    return step(
      name,
      { mutates: false, timeScale: 2 },
      async (page) =>
        (await openForm(page, site.editListing(id))) && (await privateSku(page)) === sku,
    );
  }

  /**
   * What a listing's own page shows of it, or `null` when the page has no data Listora reads
   * (a `PageChangedError`): the read of one listing's page never ends the read of the others.
   * A check, a sign-in page, or an answer the marketplace refuses still ends the visit, as for
   * any step.
   */
  function ownPage(step: StepRunner, id: string): Promise<ListingPage | null> {
    return step('read a listing', { mutates: false }, async (page) => {
      try {
        return await openListingPage(page, site, id);
      } catch (error) {
        if (error instanceof PageChangedError) return null;
        throw error;
      }
    });
  }

  /**
   * The listing as its own page's record shows it, with every photo it has; `null` when the
   * record doesn't read as one (a status or a price Listora doesn't know).
   */
  function pageListing(record: ListingRecord): ListedListing | null {
    try {
      return { ...remoteListing(record, site, 'listing page'), details: listingDetails(record) };
    } catch (error) {
      if (error instanceof PageChangedError) return null;
      throw error;
    }
  }

  /** The logged-in seller's username (closets are addressed by it). */
  function seller(step: StepRunner): Promise<string> {
    return step('find the seller', { mutates: false }, (page) => loggedInSeller(page, site));
  }

  /**
   * The seller's closet for `query`, one page per step, until it ends, `maxPages` pages were
   * read, or `enough` says the listings so far suffice.
   */
  async function closet(
    step: StepRunner,
    username: string,
    query: Omit<ClosetQuery, 'maxId'>,
    limits: { maxPages: number; enough?: (listings: readonly ListingRecord[]) => boolean },
  ): Promise<{ listings: ListingRecord[]; complete: boolean }> {
    const listings: ListingRecord[] = [];
    let maxId: string | undefined;
    for (let number = 1; number <= limits.maxPages; number += 1) {
      const shown = await step(`read closet page ${String(number)}`, { mutates: false }, (page) =>
        readClosetPage(page, site, username, {
          ...query,
          ...(maxId === undefined ? {} : { maxId }),
        }),
      );
      listings.push(...shown.listings);
      if (shown.next === null) return { listings, complete: true };
      if (limits.enough?.(listings) === true) return { listings, complete: false };
      maxId = shown.next;
    }
    return { listings, complete: false };
  }

  /** The listing page a saved form led to, as an applied write with its id and revision. */
  async function applied(step: StepRunner, path: string): Promise<WriteResult> {
    const id = listingIdFromPath(path);
    // After List, Poshmark shows the closet, which doesn't name the new listing: the
    // operation's check finds it by its SKU.
    if (id === null) return { type: 'applied' };
    return step('read the saved listing', { mutates: false }, async (page) => {
      const record = await openListing(page, site, id);
      return record === null
        ? { type: 'applied', externalListingId: id }
        : { type: 'applied', externalListingId: id, revision: revision(record, 'listing page') };
    });
  }

  /**
   * Saves the open form; Poshmark's validation messages are a rejection in its own words. An
   * update lands on the listing's page and is applied as it is: the operation's read-back reads
   * the listing next, so reading it here too would only load the same page twice.
   */
  async function save(step: StepRunner, button: 'list' | 'update'): Promise<WriteResult> {
    // Next uploads the photos and creates the listing before the share step's List shows.
    const result = await step(
      button === 'list' ? 'list' : 'update',
      { mutates: true, timeScale: 4 },
      (page) => submit(page, button),
    );
    if (result.type === 'refused') {
      return { type: 'rejected', code: 'validation_failed', message: result.message };
    }
    if (button === 'update') {
      const id = listingIdFromPath(result.path);
      return id === null ? { type: 'applied' } : { type: 'applied', externalListingId: id };
    }
    return applied(step, result.path);
  }

  /**
   * The listing as its page shows it, read again a few times while the page shows no listing
   * without saying it is gone: right after a change, Poshmark's page showed none for about two
   * minutes (read on the seller's own listing, 2026-10-27).
   */
  async function settledListing(step: StepRunner, id: string): Promise<ListingPage> {
    for (let look = 1; ; look += 1) {
      const shown = await step('open the listing', { mutates: false }, (page) =>
        openListingPage(page, site, id),
      );
      if (
        shown.type === 'listing' ||
        shown.type === 'reviewing' ||
        shown.type === 'deleted' ||
        look === SETTLE_LOOKS
      ) {
        return shown;
      }
      await new Promise((resolve) => setTimeout(resolve, settleWaitMs));
    }
  }

  /**
   * A listing just listed, as its own page shows it, read again for a moment while the page
   * shows none yet; `null` when it never shows the listing. A listing Poshmark hides is there
   * all the same (its page names it), so its id is known; the operation's check reads it again.
   */
  async function newListing(step: StepRunner, id: string): Promise<WriteResult | null> {
    for (let look = 1; look <= NEW_LOOKS; look += 1) {
      const shown = await step('read the new listing', { mutates: false }, (page) =>
        openListingPage(page, site, id),
      );
      if (shown.type === 'listing' || shown.type === 'reviewing') {
        return {
          type: 'applied',
          externalListingId: id,
          revision: revision(shown.record, 'listing page'),
        };
      }
      if (shown.type === 'hidden') return { type: 'applied', externalListingId: id };
      if (look < NEW_LOOKS) await new Promise((resolve) => setTimeout(resolve, newWaitMs));
    }
    return null;
  }

  /** Opens the listing's edit form; `false` when the listing is not there to edit. */
  async function openEditor(step: StepRunner, id: string): Promise<boolean> {
    return step('open the edit form', { mutates: false }, (page) =>
      openForm(page, site.editListing(id)),
    );
  }

  /**
   * Sets the listing's availability (ending or relisting it), unless it already has it. The
   * edit form shows the availability, so a listing it shows in the other one is changed there at
   * once, with no read of the listing's page first (that took a page load, and up to two minutes
   * of looks right after an earlier change, when Poshmark's page shows no listing). The
   * listing's page decides everything else: a listing without a form (one Poshmark removed, or
   * sold), one already as asked, and one Poshmark hides.
   */
  async function changeAvailability(
    op: OperationRequest<PoshmarkListingPayload>,
    step: StepRunner,
    availability: Availability,
  ): Promise<WriteResult> {
    const id = op.listing.externalListingId;
    if (id === null) return notListed();
    const onForm = await step('open the edit form', { mutates: false }, async (page) =>
      (await openForm(page, site.editListing(id))) ? shownAvailability(page) : null,
    );
    if (onForm !== null && onForm !== availability) {
      await step('set the availability', { mutates: false }, (page) =>
        setAvailability(page, availability),
      );
      return save(step, 'update');
    }
    // Not for sale already: nothing to end. The read-back decides.
    if (onForm === 'not_for_sale' && availability === 'not_for_sale') {
      return { type: 'applied', externalListingId: id };
    }
    const page = await settledListing(step, id);
    if (page.type === 'hidden') return hiddenListing();
    // A listing Poshmark is reviewing after a change is there to end or relist all the same.
    const shown = sellersListing(page, site);
    if (!shown.found) {
      if (!shown.authoritative) return notListed();
      // A listing Poshmark says is gone is ended already (the read-back confirms it), and
      // relisting it lists it again, as a new listing with its own id, from the item's details.
      return availability === 'not_for_sale'
        ? { type: 'applied', externalListingId: id }
        : createListing(op, step);
    }
    if (availability === 'not_for_sale' && shown.status !== 'active') {
      // Already not for sale, or sold: nothing to end. The read-back decides.
      return { type: 'applied', externalListingId: id };
    }
    if (availability === 'for_sale') {
      if (shown.status === 'active') return { type: 'applied', externalListingId: id };
      if (shown.status === 'sold') {
        return {
          type: 'rejected',
          code: 'sold',
          message: 'This listing sold on Poshmark, and a sold listing cannot be relisted.',
          fixHint: 'List the item on Poshmark again as a new listing.',
        };
      }
    }
    if (!(await openEditor(step, id))) return notListed();
    await step('set the availability', { mutates: false }, (page) =>
      setAvailability(page, availability),
    );
    return save(step, 'update');
  }

  /** Lists a new listing from the payload (List, or a relist of a listing Poshmark removed). */
  async function createListing(
    op: OperationRequest<PoshmarkListingPayload>,
    step: StepRunner,
  ): Promise<WriteResult> {
    const payload = op.payload;
    if (payload === null) throw new Error('a create has a payload');
    const sku = skuOf(op.listing);
    if (mayHaveAppliedBefore(op)) {
      // An earlier attempt may have gone through; Poshmark would take a second copy.
      const existing = await findBySku(step, sku, payload.title);
      if (existing !== null) return { type: 'applied', externalListingId: existing };
    }
    const files = await step('get the photos', { mutates: false }, (_page, signal) =>
      Promise.all(payload.photos.map((photo) => options.photos.fetch(photo.url, signal))),
    );
    // Poshmark's listing editor is a heavy page: it gets more time than a step's default.
    const opened = await step(
      'open the listing form',
      { mutates: false, timeScale: 2 },
      async (page) =>
        (await openForm(page, site.createListing())) ? { id: await newListingId(page) } : null,
    );
    // Poshmark sends a seller to the form, never to a 404, so a missing one is a changed page.
    if (opened === null) throw new PageChangedError("Poshmark's listing form isn't there");
    await step('add the photos', { mutates: false, timeScale: 2 }, (page) =>
      addPhotos(page, files),
    );
    await fillListing(step, payload);
    await step('set the SKU and availability', { mutates: false }, async (page) => {
      await fillSku(page, sku);
      await setAvailability(page, 'for_sale');
    });
    const result = await save(step, 'list');
    if (result.type !== 'applied' || result.externalListingId !== undefined) return result;
    // After List, Poshmark shows the closet, which doesn't name the new listing: its own page,
    // by the id its form named, confirms it at once. While that page shows none yet, the same
    // id's edit form shows the SKU it was listed with, which names it as surely as a lookup by
    // SKU, without the seller's closet. Without either, it is looked for by its SKU in the same
    // run. Not finding it yet leaves it to the operation's check, which then reads it by SKU.
    try {
      if (opened.id !== null) {
        const listed = await newListing(step, opened.id);
        if (listed !== null) return listed;
        if (await hasSku(step, opened.id, sku, 'check the SKU of the new listing')) {
          return { ...result, externalListingId: opened.id };
        }
      }
      const id = await findBySku(step, sku, payload.title, { search: false });
      if (id !== null) return { ...result, externalListingId: id };
    } catch {
      // The check reads it back later.
    }
    return result;
  }

  /**
   * A sold listing as its closet record shows it, with its photos and details, for a sale of a
   * listing Listora doesn't have; none when the record doesn't read as one (the sale itself still
   * does).
   */
  function soldListing(record: ListingRecord): { listing?: ListedListing } {
    try {
      return {
        listing: { ...remoteListing(record, site, 'closet page'), details: listingDetails(record) },
      };
    } catch (error) {
      if (error instanceof PageChangedError) return {};
      throw error;
    }
  }

  return {
    create: (op, step) => createListing(op, step),
    revise: async (op, step) => {
      const payload = op.payload;
      if (payload === null) throw new Error('a revise has a payload');
      const id = op.listing.externalListingId;
      if (id === null || !(await openEditor(step, id))) return notListed();
      await fillListing(step, payload);
      return save(step, 'update');
    },
    price: async (op, step) => {
      const priceCents = op.desired.priceCents;
      if (priceCents === undefined) {
        return { type: 'rejected', code: 'missing_price', message: 'There is no price to set.' };
      }
      if (priceCents < 300 || priceCents % 100 !== 0) {
        return {
          type: 'rejected',
          code: 'out_of_range',
          message: 'Poshmark prices are whole dollars from $3.',
        };
      }
      const id = op.listing.externalListingId;
      if (id === null || !(await openEditor(step, id))) return notListed();
      await step('set the price', { mutates: false }, (page) => setPrice(page, priceCents));
      return save(step, 'update');
    },
    end: (op, step) => changeAvailability(op, step, 'not_for_sale'),
    relist: (op, step) => changeAvailability(op, step, 'for_sale'),
    // A refresh is a share to the seller's followers, Poshmark's own way to bring a listing back
    // to the top of their feeds; it changes nothing on the listing (listing-refresh.md).
    refresh: async (op, step) => {
      const id = op.listing.externalListingId;
      if (id === null) return notListed();
      const shown = await step('open the listing', { mutates: false }, (page) =>
        openListingPage(page, site, id),
      );
      if (shown.type === 'hidden') return hiddenListing();
      if (shown.type !== 'listing' || shown.record.inventory.status !== 'available') {
        return {
          type: 'rejected',
          code: 'not_live',
          message: 'Only a listing for sale on Poshmark can be shared.',
        };
      }
      await step('share to followers', { mutates: true }, (page) => shareToFollowers(page));
      return { type: 'applied', externalListingId: id };
    },
    read: async (ref, step) => {
      if (ref.externalListingId !== null) {
        const id = ref.externalListingId;
        return step('read the listing', { mutates: false }, (page) => readListing(page, site, id));
      }
      const id = await findBySku(step, skuOf(ref));
      if (id === null) return { found: false, authoritative: false };
      const remote = await step('read the listing', { mutates: false }, (page) =>
        readListing(page, site, id),
      );
      // Found by SKU: a missing page is no proof the listing is gone.
      return remote.found ? remote : { found: false, authoritative: false };
    },
    health: async (step) => sellerIdentity(await seller(step)),
    orders: async (since, step) => {
      const username = await seller(step);
      const soldAt = (listing: ListingRecord): Date =>
        new Date(listing.inventory.status_changed_at ?? listing.updated_at);
      const { listings } = await closet(
        step,
        username,
        { availability: 'sold_out' },
        // Listora has not seen the order of sold items, so every page up to the cap is read.
        { maxPages: since === null ? HISTORY_SOLD_PAGES : SOLD_PAGES },
      );
      return listings.flatMap((listing): RemoteOrder[] => {
        const at = soldAt(listing);
        if (Number.isNaN(at.getTime()) || (since !== null && at < since)) return [];
        return [
          {
            // Poshmark's closet shows no order number; each listing sells once.
            externalOrderId: `listing:${listing.id}`,
            soldAt: at,
            items: [
              {
                externalListingId: listing.id,
                title: listing.title,
                priceCents: cents(listing.price_amount.val, 'closet page'),
                currency: 'USD',
                ...soldListing(listing),
              },
            ],
          },
        ];
      });
    },
    labels: async (orders, step) => {
      const sales = await step('read your sales', { mutates: false }, (page) =>
        readSales(page, site),
      );
      const saleOf = (order: LabelReadRequest): PoshmarkSale | undefined =>
        sales.find(
          (sale) =>
            sale.orderId === order.externalOrderId ||
            order.externalListingIds.some((id) => sale.listingIds.includes(id)) ||
            sale.listingIds.some((id) => order.externalOrderId === `listing:${id}`),
        );
      const labels: RemoteOrderLabel[] = [];
      let opened = 0;
      for (const order of orders) {
        const sale = saleOf(order);
        if (sale === undefined) {
          labels.push({ externalOrderId: order.externalOrderId, found: false });
          continue;
        }
        let { trackingNumber, buyerFirstName } = sale;
        if (trackingNumber === null && opened < MAX_SALE_PAGES) {
          // The list may not show the label: the order's own page does.
          opened += 1;
          const shown = await step('read the order', { mutates: false }, (page) =>
            readSale(page, site, sale.orderId),
          );
          trackingNumber = shown.trackingNumber;
          buyerFirstName ??= shown.buyerFirstName;
        }
        labels.push({
          externalOrderId: order.externalOrderId,
          found: true,
          trackingNumber,
          buyerFirstName,
        });
      }
      return labels;
    },
    listings: async (cursor, step, held) => {
      // One closet page of the listings for sale (48), newest first. The closet's list showed
      // only each listing's cover photo (listing-details.ts), so a listing Listora doesn't have
      // yet is read on its own page, which shows every photo, in the same visit. One Listora
      // has settles by its id, so the list's record is all it needs: no read of its page.
      const at = closetCursor(cursor);
      const username = await seller(step);
      const shown = await step('read your listings for sale', { mutates: false }, (page) =>
        readClosetPage(page, site, username, {
          availability: 'available',
          newestFirst: true,
          ...(at.maxId === null ? {} : { maxId: at.maxId }),
        }),
      );
      const listings: ListedListing[] = [];
      // The listings this call read on their own pages: each shows every photo it has.
      const ownPages: string[] = [];
      let opened = 0;
      let index = at.from;
      for (; index < shown.listings.length; index += 1) {
        const record = shown.listings[index];
        if (record?.status !== 'published') continue;
        const listed = remoteListing(record, site, 'closet page');
        if (listed.status !== 'active') continue;
        const fromList = { ...listed, details: listingDetails(record) };
        if (held.has(record.id) || !showsOnlyCover(record)) {
          listings.push(fromList);
          continue;
        }
        // The rest of this closet page is the next call's: a call stays well inside its time.
        if (opened === MAX_OWN_PAGES_PER_CALL) break;
        opened += 1;
        const own = await ownPage(step, record.id);
        if (own === null || own.type === 'none' || own.type === 'hidden') {
          // Its page can't be read, or doesn't show it yet: it imports as the list shows it.
          listings.push(fromList);
        } else if (own.type === 'listing') {
          const read = pageListing(own.record);
          if (read === null) {
            listings.push(fromList);
          } else if (read.status === 'active') {
            listings.push(read);
            ownPages.push(record.id);
          }
          // Sold or ended since the list was read: nothing to import.
        }
        // Deleted, or under Poshmark's review since the list was read: not for sale now.
      }
      return {
        listings,
        next:
          index < shown.listings.length
            ? `${at.maxId ?? ''}${CURSOR_FROM}${String(index)}`
            : shown.next,
        ...(ownPages.length === 0 ? {} : { ownPages }),
      };
    },
    listingPages: async (ids, step) => {
      const listings: ListedListing[] = [];
      const ownPages: string[] = [];
      for (const id of ids.slice(0, MAX_OWN_PAGES_PER_CALL)) {
        const own = await ownPage(step, id);
        // A page Listora can't read, and one that shows no listing without saying what became
        // of it (Poshmark's did for minutes after a change), says nothing of the listing: it
        // is not among the pages read.
        if (own === null || own.type === 'none' || own.type === 'hidden') continue;
        // Deleted: its page was read, and shows no listing any more.
        const read = own.type === 'deleted' ? undefined : pageListing(own.record);
        if (read === null) continue;
        ownPages.push(id);
        if (read !== undefined) listings.push(read);
      }
      return { listings, next: null, ownPages };
    },
    offers: (step) =>
      step('read your offers', { mutates: false }, (page) => readOffers(page, site)),
    offer: (ref, step) =>
      step('read the offer', { mutates: false }, (page) =>
        readOfferPage(page, poshmarkOfferPages(site), ref),
      ),
    answerOffer: (request, step) => answerOnOfferPage(step, poshmarkOfferPages(site), request),
  };
}
