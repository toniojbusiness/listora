/**
 * What the app says about an import (docs/features/imports.md), in the seller's words, from its
 * counts: where it is ("Reading your Depop listings on your iPhone... 48 so far", "Importing 12
 * of 42") and what it did, each kind by its count, so nothing arrives unseen: "From Depop: 12 new
 * items, 4 matched to items you already have, 3 need your answer, 180 already in Listora".
 */
import { MARKETPLACE_NAMES } from '@listora/marketplaces';

import type { ListingImportRow } from './start.ts';

export interface ImportWords {
  /** Where the import is now. */
  progress: string;
  /** What it did; `null` while it reads. */
  summary: string | null;
}

export function importWords(row: ListingImportRow): ImportWords {
  const name = MARKETPLACE_NAMES[row.marketplace];
  const settled = row.imported + row.merged + row.already_listed + row.needs_you + row.failed;
  switch (row.status) {
    case 'reading': {
      const where = row.host === 'phone' ? ' in the Listora app' : '';
      const sofar = row.listings_read === 0 ? '' : `... ${String(row.listings_read)} so far`;
      return { progress: `Reading your ${name} listings${where}${sofar}`, summary: null };
    }
    case 'importing':
      return {
        progress: `Importing ${String(Math.min(settled, row.listings_read))} of ${String(row.listings_read)} listings`,
        summary: summary(row, name),
      };
    case 'finished':
      return { progress: 'Done', summary: summary(row, name) };
  }
}

function summary(row: ListingImportRow, name: string): string {
  const parts = [...importFindings(row)];
  if (row.already_listed > 0) parts.push(`${String(row.already_listed)} already in Listora`);
  if (row.failed > 0) parts.push(`${String(row.failed)} couldn't be imported`);
  if (parts.length > 0) return `From ${name}: ${parts.join(', ')}`;
  if (row.listings_read > 0) return `Nothing new from ${name}`;
  return row.error_message === null
    ? `No listings for sale on ${name}`
    : `Nothing imported from ${name}`;
}

/**
 * What an import brought, each kind by its count and none left out: the items it made new, the
 * listings it joined to items the seller has, and the ones it asks about. The import's summary
 * and the sync line (docs/features/sync.md) both say it this way.
 */
export function importFindings(
  row: Pick<ListingImportRow, 'imported' | 'merged' | 'needs_you'>,
): string[] {
  const parts: string[] = [];
  if (row.imported > 0) {
    parts.push(`${String(row.imported)} new item${row.imported === 1 ? '' : 's'}`);
  }
  if (row.merged > 0) parts.push(`${String(row.merged)} matched to items you already have`);
  if (row.needs_you > 0) {
    parts.push(`${String(row.needs_you)} need${row.needs_you === 1 ? 's' : ''} your answer`);
  }
  return parts;
}
