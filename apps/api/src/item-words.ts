/**
 * Where an item stands, in the seller's words (docs/features/wording.md): what follows "This
 * item is" in a sentence that says why something can't be done with it. Never the stored status.
 */
import type { ItemStatus } from '@listora/db';

export const ITEM_STANDS = {
  draft: 'still a draft',
  ready: 'not listed yet',
  listed: 'for sale',
  sold_pending_delist: 'sold',
  sold: 'sold',
  shipped: 'sold and shipped',
  archived: 'hidden in Listora',
} as const satisfies Record<ItemStatus, string>;
