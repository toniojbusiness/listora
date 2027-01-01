import {
  isListingImportJobPayload,
  isListingPhotoFillJobPayload,
  LISTING_IMPORT_APPLY_TASK,
  LISTING_PHOTO_FILL_TASK,
} from '@listora/automation';
import {
  addSeparatedPhotos,
  applyListingImport,
  fillListingPhotos,
  findImportDoubles,
  IMPORT_DOUBLES_TASK,
  IMPORTED_ITEM_SORT_TASK,
  isSeparatedPhotosPayload,
  queueImportDoublesPass,
  queueImportedItemSort,
  SEPARATED_PHOTOS_TASK,
  sortImportedItems,
} from '@listora/imports';

import type { WorkerFeature } from '../features.ts';
import { importPhotoFetcher } from '../import-photos.ts';

/**
 * Listing imports (`listing_import_apply`, docs/features/imports.md): after every page an
 * import reads, turns the listings read into items already listed there, adds them to the items
 * they are, or asks the seller, and finishes the import once every listing is settled. Photos
 * come from the marketplaces' own image CDNs; plain http only from a local fake marketplace,
 * which development configures (`FAKE_*_URL`).
 *
 * The photos a marketplace's list did not show (`listing_photo_fill`): once the seller's device
 * has read a listing's own page, the photos it showed are added to the item an import made
 * from that listing with only its cover, and to no other item.
 *
 * The photos of an item made when the seller undid a "same item" answer
 * (`separated_item_photos`, docs/features/shop-removal.md, "Undoing an answer").
 *
 * And the one sort of the items imported before client codes were read from listings
 * (`imported_item_sort`, queued at every start): it sorts the accounts the migration left owed
 * and does nothing once none is.
 *
 * And the one look for second copies among the items imports made before the match asked about
 * near listings (`import_doubles_pass`, queued at every start, docs/features/imports.md,
 * "Second copies"): it only records the pairs the seller is then asked about, and does nothing
 * once no account is owed it.
 */
export const feature: WorkerFeature = {
  jobs: ({ config, db, storage, logger }) => ({
    tasks: {
      [LISTING_IMPORT_APPLY_TASK]: async (payload) => {
        if (!isListingImportJobPayload(payload)) {
          logger.error(
            { task: LISTING_IMPORT_APPLY_TASK },
            'job with an invalid payload; dropping it',
          );
          return;
        }
        await applyListingImport(
          { db, storage, photos: importPhotoFetcher(config), logger },
          payload,
        );
      },
      [LISTING_PHOTO_FILL_TASK]: async (payload) => {
        if (!isListingPhotoFillJobPayload(payload)) {
          logger.error(
            { task: LISTING_PHOTO_FILL_TASK },
            'job with an invalid payload; dropping it',
          );
          return;
        }
        await fillListingPhotos(
          { db, storage, photos: importPhotoFetcher(config), logger },
          payload,
        );
      },
      [SEPARATED_PHOTOS_TASK]: async (payload) => {
        if (!isSeparatedPhotosPayload(payload)) {
          logger.error({ task: SEPARATED_PHOTOS_TASK }, 'job with an invalid payload; dropping it');
          return;
        }
        await addSeparatedPhotos(
          { db, storage, photos: importPhotoFetcher(config), logger },
          payload,
        );
      },
      [IMPORTED_ITEM_SORT_TASK]: async () => {
        await sortImportedItems({ db, logger });
      },
      [IMPORT_DOUBLES_TASK]: async () => {
        await findImportDoubles({ db, logger });
      },
    },
    start: async () => {
      await queueImportedItemSort(db);
      await queueImportDoublesPass(db);
    },
  }),
};
