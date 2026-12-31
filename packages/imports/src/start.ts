/**
 * Starting an import of the seller's listings on one marketplace (docs/features/imports.md): on
 * a marketplace Listora reads through a linked session, one import at a time per marketplace.
 * The first page is asked for where the connection runs (the phone, or the cloud runner).
 */
import { queueImportPage } from '@listora/automation';
import {
  inTransaction,
  type DbExecutor,
  type ListingImportTable,
  type Marketplace,
} from '@listora/db';
import {
  isFeatureOn,
  loadFeatureGate,
  MARKETPLACE_NAMES,
  type FeatureGate,
} from '@listora/marketplaces';
import type { Selectable } from 'kysely';

import { askJoinReviews, askSoldDoubles } from './doubles.ts';
import { askAnswerReviews } from './same-item.ts';
import { adoptSaleQuestions } from './sold.ts';
import { pairSoldItems } from './sold-pairs.ts';

/**
 * The marketplaces whose listings Listora imports: their reads carry each listing's photos and
 * details. eBay's Seller Hub rows carry neither yet.
 */
export const IMPORT_MARKETPLACES = [
  'depop',
  'poshmark',
  'mercari',
  'vinted',
] as const satisfies readonly Marketplace[];

/**
 * Whether Listora imports the marketplace's listings for the account: one it can import from
 * whose imports passed live (docs/features/verified-features.md), or any in the account's Test
 * mode (docs/features/test-mode.md).
 */
export function importsFrom(marketplace: Marketplace, gate: FeatureGate): boolean {
  return (
    (IMPORT_MARKETPLACES as readonly string[]).includes(marketplace) &&
    isFeatureOn(marketplace, 'listing_import', gate)
  );
}

/** The marketplaces whose listings Listora imports for the account, in `IMPORT_MARKETPLACES` order. */
export function importableMarketplaces(gate: FeatureGate): Marketplace[] {
  return IMPORT_MARKETPLACES.filter((marketplace) => importsFrom(marketplace, gate));
}

export type ListingImportRow = Selectable<ListingImportTable>;

export type ImportRefusal = 'unsupported' | 'not_linked' | 'running';

/** Why an import can't start now, in the seller's words. */
export class ImportRefusedError extends Error {
  readonly code: ImportRefusal;
  /** The import under way, for `running`. */
  readonly importId: string | null;

  constructor(code: ImportRefusal, message: string, importId: string | null = null) {
    super(message);
    this.name = 'ImportRefusedError';
    this.code = code;
    this.importId = importId;
  }
}

/** Starts an import of the seller's listings for sale on `marketplace`. */
export async function startListingImport(
  executor: DbExecutor,
  request: { accountId: string; marketplace: Marketplace },
): Promise<ListingImportRow> {
  const name = MARKETPLACE_NAMES[request.marketplace];
  if (!importsFrom(request.marketplace, await loadFeatureGate(executor, request.accountId))) {
    throw new ImportRefusedError(
      'unsupported',
      `Listora can't import ${name} listings yet. Add those items in Listora by hand for now.`,
    );
  }
  return inTransaction(executor, async (trx) => {
    // Two starts wait for each other here, but work on the connection (a phone's claim, which
    // holds `lockConnections`'s key-share lock) never does: `for update` would, and a sync
    // starting imports of two connections deadlocked with a claim holding them in another order.
    const connection = await trx
      .selectFrom('marketplace_connection')
      .select(['id', 'mode', 'status', 'runs_on'])
      .where('account_id', '=', request.accountId)
      .where('marketplace', '=', request.marketplace)
      .where('mode', '=', 'automation')
      .forNoKeyUpdate()
      .executeTakeFirst();
    if (
      connection === undefined ||
      (connection.status !== 'connected' && connection.status !== 'degraded')
    ) {
      throw new ImportRefusedError(
        'not_linked',
        `Link ${name} first, in Link accounts, so Listora can read your listings.`,
      );
    }
    const running = await trx
      .selectFrom('listing_import')
      .select('id')
      .where('account_id', '=', request.accountId)
      .where('connection_id', '=', connection.id)
      .where('status', 'in', ['reading', 'importing'])
      .executeTakeFirst();
    if (running !== undefined) {
      throw new ImportRefusedError(
        'running',
        `Listora is already reading your ${name} listings. Wait for it to finish.`,
        running.id,
      );
    }
    const created = await trx
      .insertInto('listing_import')
      .values({
        account_id: request.accountId,
        connection_id: connection.id,
        marketplace: request.marketplace,
        host: connection.runs_on === 'phone' ? 'phone' : 'runner',
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    await queueImportPage(trx, {
      accountId: request.accountId,
      importId: created.id,
      connectionId: connection.id,
      marketplace: request.marketplace,
    });
    // The seller's open questions about sold listings are shown with the newest import.
    await adoptSaleQuestions(trx, {
      accountId: request.accountId,
      connectionId: connection.id,
      importId: created.id,
    });
    // Two sold items that look like one garment sold once: she is asked, never joined.
    await pairSoldItems(trx, { accountId: request.accountId, marketplace: request.marketplace });
    // And her open questions about second copies whose listing here is sold: no page shows it.
    await askSoldDoubles(trx, {
      accountId: request.accountId,
      importId: created.id,
      marketplace: request.marketplace,
    });
    // And her "same item" answers, asked about once more, whose listing here is sold.
    const started = {
      accountId: request.accountId,
      importId: created.id,
      marketplace: request.marketplace,
    };
    await askJoinReviews(trx, started);
    await askAnswerReviews(trx, started);
    return created;
  });
}

/**
 * Starts an import of the seller's listings unless Listora can't read them now (one is under
 * way, the marketplace is not linked, or its imports are not shown to the account); returns
 * whether it started one. For the reads nobody asked for by hand: the worker's dispatcher reads
 * an open app's marketplaces again (docs/features/sync.md).
 */
export async function startListingImportIfIdle(
  executor: DbExecutor,
  request: { accountId: string; marketplace: Marketplace },
): Promise<boolean> {
  try {
    await startListingImport(executor, request);
    return true;
  } catch (error) {
    if (error instanceof ImportRefusedError) return false;
    throw error;
  }
}
