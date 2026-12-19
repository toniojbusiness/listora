/**
 * A listing's edit page (`/products/edit/<slug>/`): the listing form filled with the listing,
 * plus Delete, which asks to confirm in the browser's own dialog and then opens the product's
 * page, now showing it deleted. Depop has no way to take a listing off sale and keep it for
 * sale later, so Listora ends a Depop listing by deleting it, and a relist is a new listing
 * (as with Depop's API, where a relist is a new product). Depop shows no edit page for a sold or
 * deleted listing: it shows the product's page instead.
 */
import type { PageDriver } from '../../runner/types.ts';
import { DEPOP_PATHS } from '../site.ts';
import { absolute, awaitElement, changed, lookAgain, type DepopSite } from './common.ts';
import { LISTING_FORM } from './listing-form.ts';

/**
 * Read on the owner's session (2026-10-26, and again on 2026-12-19): the seller's own product
 * page (now at `/products/<slug>/manage/`) has "Delete listing", which opens a dialog (a Close
 * button, the heading "Delete listing", "Are you sure you want to delete this listing? You will
 * lose all the likes.") with Cancel and its own "Delete listing".
 */
export const EDIT_PAGE = {
  delete: 'button:text-is("Delete listing")',
  confirm: 'aside[role="dialog"] button:text-is("Delete listing")',
} as const;

/**
 * How long Depop gets to show its dialog, and to be done with it once its Delete listing is
 * clicked (2026-12-19: busy for half a second, and gone a second later).
 */
const DIALOG_MS = 20_000;

export type EditorOpened = 'editing' | 'not_editable';

/** How long the edit page may take to draw its form (Depop's forms are drawn after load). */
const FORM_MS = 20_000;

/**
 * Opens the editor; `not_editable` when Depop showed something else (a sold listing's product
 * page), or no form in time.
 */
export async function openEditor(
  page: PageDriver,
  site: DepopSite,
  slug: string,
): Promise<EditorOpened> {
  await page.goto(absolute(site, DEPOP_PATHS.edit(slug)));
  const end = Date.now() + FORM_MS;
  for (;;) {
    if (await page.exists(LISTING_FORM.form)) return 'editing';
    if (!new URL(page.url()).pathname.startsWith('/products/edit/') || Date.now() >= end) {
      return 'not_editable';
    }
    await lookAgain(page, 500);
  }
}

/** Checks the product page has its Delete listing button, before the step that deletes. */
export async function expectDelete(page: PageDriver): Promise<void> {
  // Drawn by the page's scripts for its seller, a moment after the page loads.
  await awaitElement(page, EDIT_PAGE.delete, 'product page', 'Delete listing button');
}

/**
 * Asks Depop to delete the listing the product page shows: Delete listing, then the dialog's
 * own Delete listing, once. It then waits until that button is gone (the dialog closed, or
 * Depop left the listing), `DIALOG_MS` at most, and clicks nothing else.
 *
 * Whether the listing is deleted is not known from the dialog, either way; the script reads the
 * listing next (`end`, `removeListing` in scripts.ts). On Depop's own form on 2026-12-19:
 *
 * - a delete Depop made left the listing for the seller's shop page, which showed a dialog of
 *   its own ("Protect your account", the seller's to answer). The wait was for no dialog at all
 *   on the page, so it never ended, and a listing that was deleted was reported as "kept its
 *   Delete listing dialog open";
 * - a click 31 seconds after the listing was posted deleted nothing: the dialog stayed, and the
 *   listing was still for sale 19 hours later.
 */
export async function deleteListing(page: PageDriver): Promise<void> {
  await page.click(EDIT_PAGE.delete);
  if (!(await within(page, () => page.exists(EDIT_PAGE.confirm)))) {
    throw changed('product page', 'shows no Delete listing dialog');
  }
  await page.click(EDIT_PAGE.confirm);
  await within(page, async () => !(await page.exists(EDIT_PAGE.confirm)));
}

async function within(page: PageDriver, done: () => Promise<boolean>): Promise<boolean> {
  const end = Date.now() + DIALOG_MS;
  for (;;) {
    if (await done()) return true;
    if (Date.now() >= end) return false;
    await lookAgain(page, 500);
  }
}
