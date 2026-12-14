import type { Backup, BackupAgreementPage, BackupPhoto } from '@listora/api-contract';
import {
  loadOpenLines,
  loadOwnSales,
  loadPaidLines,
  loadPaidStatements,
  loadTerms,
  monthOf,
  takeHome,
  termsTimeline,
  type ConsignmentLine,
} from '@listora/consignment';
import type { DbExecutor } from '@listora/db';
import { parsePhotoDerivatives } from '@listora/photos';
import { soldItemMoney } from '@listora/sales';
import type { FastifyInstance } from 'fastify';

import { sellerDay, type SellerDay } from '../consignment/checks.ts';
import { contractRoute } from '../contract/routes.ts';
import { SUPPLIES_CATEGORY } from '../expenses/values.ts';
import type { ApiRouteContext } from '../features.ts';
import type { PublicUrls } from '../photos/mapping.ts';
import { feeRows, type ProfitPeriodQuery } from '../profit/repository.ts';
import { salesExportRows } from '../reports/repository.ts';
import type { Tenant } from '../tenancy.ts';
import { agreementPagePath, itemPhotoFolder, photoPath } from './photo-paths.ts';
import {
  backupAgreementPageRows,
  backupClientDetails,
  backupClientRows,
  backupExpenseRows,
  backupItemRows,
  backupPhotoRows,
  backupPickupRows,
  type BackupClientRow,
  type BackupExpenseRow,
  type BackupItemRow,
} from './repository.ts';
import {
  backupFileName,
  backupFiles,
  type BackupData,
  type BackupKind,
  type BackupPayoutDetails,
  type BackupPhotoSummary,
  type BackupTakeHomeMonth,
} from './sheets.ts';

/**
 * Backups (docs/features/backups.md): `getSmallBackup`, the records under client numbers and
 * codes only, made to email, and `getFullBackup`, the same with the clients' details, the
 * photos of the items the seller still has, and the pages of the clients' signed agreements
 * (named only; the app reads each file signed in). Each answers with the backup's files; the app makes
 * the zip, and locks the full one with a password that never reaches the server. Both only read
 * Listora's own rows: no marketplace, AI, or storage call, and nothing is written or kept.
 */
export function registerBackupRoutes(app: FastifyInstance, deps: ApiRouteContext): void {
  contractRoute(app, deps, 'getSmallBackup', async ({ tenant, db, query }) => ({
    status: 200,
    body: await backup('small', db, tenant, sellerDay(query.timeZone, deps.now()), deps.storage),
  }));

  contractRoute(app, deps, 'getFullBackup', async ({ tenant, db, query }) => ({
    status: 200,
    body: await backup('full', db, tenant, sellerDay(query.timeZone, deps.now()), deps.storage),
  }));
}

/** Every sale the account ever made: Reports' years run from 2000 to 2100. */
const ALL_TIME = { from: '2000-01-01', to: '2100-12-31' } as const;

/** The most months of take-home a backup lists, the latest ones. */
const MAX_TAKE_HOME_MONTHS = 120;

async function backup(
  kind: BackupKind,
  db: DbExecutor,
  tenant: Tenant,
  day: SellerDay,
  urls: PublicUrls,
): Promise<Backup> {
  const period: ProfitPeriodQuery = { ...ALL_TIME, timeZone: day.timeZone };
  const [
    clients,
    pickups,
    items,
    saleRows,
    fees,
    statements,
    paidLines,
    openLines,
    terms,
    expenses,
  ] = await Promise.all([
    backupClientRows(db, tenant),
    backupPickupRows(db, tenant),
    backupItemRows(db, tenant, day.timeZone),
    salesExportRows(db, tenant, period),
    feeRows(db, tenant, period),
    loadPaidStatements(db, tenant.accountId),
    loadPaidLines(db, tenant.accountId, {}),
    loadOpenLines(db, tenant.accountId, day.timeZone),
    loadTerms(db, tenant.accountId),
    backupExpenseRows(db, tenant),
  ]);
  const sales = soldItemMoney(saleRows, fees);
  const ownSaleMonths = new Set(
    saleRows.filter((row) => row.ownership !== 'client').map((row) => monthOf(row.soldOn)),
  );
  // Only the full backup reads who the clients are, how they were paid, the photos, and the
  // clients' signed agreements.
  const personal =
    kind === 'full'
      ? await Promise.all([
          backupClientDetails(db, tenant),
          listedPhotos(db, tenant, clients, items, urls),
          agreementPages(db, tenant),
        ])
      : null;
  const data: BackupData = {
    madeOn: day.today,
    timeZone: day.timeZone,
    month: day.month,
    clients,
    pickups,
    items,
    sales,
    paidStatements: statements.map(({ id, clientId, month, paidOn, amountCents }) => ({
      id,
      clientId,
      month,
      paidOn,
      amountCents,
    })),
    paidLines,
    openLines,
    terms: termsTimeline(terms),
    expenses,
    takeHome: await takeHomeMonths(db, tenant, day, {
      lines: [...paidLines, ...openLines],
      ownSaleMonths,
      expenses,
    }),
    details: personal === null ? null : personal[0],
    payouts:
      personal === null
        ? null
        : new Map(
            statements.map(
              ({ id, methodLabel, methodHandle, note }): [string, BackupPayoutDetails] => [
                id,
                { methodLabel, methodHandle, note },
              ],
            ),
          ),
    photos: personal === null ? null : personal[1].summary,
    agreementPages: personal === null ? null : personal[2].length,
  };
  return {
    fileName: backupFileName(kind, day.today),
    madeOn: day.today,
    files: backupFiles(kind, data),
    photos: personal === null ? [] : personal[1].photos,
    photoCount: personal === null ? 0 : personal[1].summary.total,
    agreementPages: personal === null ? [] : personal[2],
  };
}

/**
 * The pages of the clients' signed agreements, for the full backup only. Each is named, never
 * linked: the app reads a page's file with `getClientAgreementPage`, as the signed-in seller.
 */
async function agreementPages(db: DbExecutor, tenant: Tenant): Promise<BackupAgreementPage[]> {
  const rows = await backupAgreementPageRows(db, tenant);
  return rows.map((row) => ({
    path: agreementPagePath(row),
    clientId: row.clientId,
    pageId: row.pageId,
    byteSize: row.byteSize,
    sha256: row.sha256,
  }));
}

/**
 * The photos of a full backup: the 1600 px image of every processed photo of an item the seller
 * still has, at the path its item's folder gives it, numbered from 1 in the app's order.
 */
async function listedPhotos(
  db: DbExecutor,
  tenant: Tenant,
  clients: readonly BackupClientRow[],
  items: readonly BackupItemRow[],
  urls: PublicUrls,
): Promise<{ photos: BackupPhoto[]; summary: BackupPhotoSummary }> {
  const { rows, total } = await backupPhotoRows(db, tenant);
  const numbers = new Map(clients.map((client) => [client.id, client.number]));
  const folders = new Map(
    items.map((item) => [
      item.id,
      itemPhotoFolder({
        ...item,
        clientNumber: item.clientId === null ? null : (numbers.get(item.clientId) ?? null),
      }),
    ]),
  );
  const perItem = new Map<string, number>();
  const photos: BackupPhoto[] = [];
  for (const row of rows) {
    // An item added since the items were read is in the next backup, with its row.
    const folder = folders.get(row.itemId);
    const listing = parsePhotoDerivatives(row.derivatives)?.listing;
    if (folder === undefined || listing === undefined) continue;
    const number = (perItem.get(row.itemId) ?? 0) + 1;
    perItem.set(row.itemId, number);
    photos.push({
      path: photoPath(folder, number),
      url: urls.publicUrl(listing.key),
      byteSize: listing.byteSize,
      sha256: listing.sha256,
    });
  }
  return { photos, summary: { total, listed: photos.length, perItem } };
}

/**
 * The seller's take-home for each month that had a client line, a sale of their own, or
 * supplies, oldest first: `getTakeHome`'s numbers. A client line counts in the month it fell
 * in, paid or not, and supplies are the money spent in the supplies category.
 */
async function takeHomeMonths(
  db: DbExecutor,
  tenant: Tenant,
  day: SellerDay,
  parts: {
    lines: readonly ConsignmentLine[];
    ownSaleMonths: ReadonlySet<string>;
    expenses: readonly BackupExpenseRow[];
  },
): Promise<BackupTakeHomeMonth[]> {
  const linesOf = Map.groupBy(parts.lines, (line) => monthOf(line.occurredOn));
  const suppliesOf = new Map<string, number>();
  for (const expense of parts.expenses) {
    if (expense.amountCents === null) continue;
    if (expense.category.toLowerCase() !== SUPPLIES_CATEGORY.toLowerCase()) continue;
    const month = monthOf(expense.incurredOn);
    suppliesOf.set(month, (suppliesOf.get(month) ?? 0) + expense.amountCents);
  }
  const months = [...new Set([...linesOf.keys(), ...parts.ownSaleMonths, ...suppliesOf.keys()])]
    .sort()
    .slice(-MAX_TAKE_HOME_MONTHS);
  const results: BackupTakeHomeMonth[] = [];
  for (const month of months) {
    const ownSales = parts.ownSaleMonths.has(month)
      ? await loadOwnSales(db, tenant.accountId, day.timeZone, month)
      : [];
    results.push({
      month,
      result: takeHome({
        lines: linesOf.get(month) ?? [],
        ownSales,
        suppliesCents: suppliesOf.get(month) ?? 0,
      }),
    });
  }
  return results;
}
