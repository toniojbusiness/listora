/**
 * What every marketplace's import read shares (docs/features/imports.md): the most photos one
 * listing brings into its item.
 */

/** At most this many photos are taken from one listing (Poshmark allows 16 plus the cover). */
export const MAX_IMPORTED_PHOTOS = 16;

/**
 * The name of the run that reads one page of the seller's list of listings for sale
 * (`automation_run.script`): what the pages of a list read are counted by.
 */
export const LIST_PAGE_SCRIPT = 'list listings';
