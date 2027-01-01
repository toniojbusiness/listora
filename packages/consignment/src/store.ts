/**
 * Consignment money in the database (docs/features/consignment.md): the terms' versions, the
 * sales a statement is computed from, the payout a marketplace showed for a sale (written to
 * the sale as its fees), and the statements marked paid with their frozen lines. Every function takes the account and filters
 * on it.
 *
 * A statement that is not paid is not stored: `loadOpenLines` computes its lines from `sale`,
 * `sale_item`, and `fee_line` each time, so the sales code needs no hook and an open statement
 * always shows today's fees. `payStatement` freezes them.
 */
import type {
  ConsignmentPaidLineBasis,
  ConsignmentReturnPolicy,
  ConsignmentStatementLineTable,
  DbExecutor,
  DbTransaction,
  SaleFigure,
  SaleStatus,
} from '@listora/db';
import {
  recordEstimatedFees,
  replaceWithActualFees,
  SALE_CLIENT_ID,
  SOLD_FOR_CLIENT,
  STANDING_SALE_STATUSES,
  type ProfitFeeRow,
} from '@listora/sales';
import { sql, type Selectable } from 'kysely';

import {
  itemNets,
  returnLine,
  saleLines,
  type ConsignmentLine,
  type ConsignmentSaleRow,
} from './lines.ts';
import { monthFirstDay, monthLastDay } from './month.ts';
import type { OwnSale } from './take-home.ts';
import type { ConsignmentTerms } from './terms.ts';

/** A sale that no longer stands: its money goes back. */
const UNDONE_SALE_STATUSES = ['returned', 'canceled'] as const satisfies readonly SaleStatus[];

// Terms ----------------------------------------------------------------------------------------

export interface NewTerms {
  effectiveFrom: string;
  clientShareBasisPoints: number;
  highValueThresholdCents: number;
  highValueClientShareBasisPoints: number;
  returnAfterPayout: ConsignmentReturnPolicy;
}

const TERMS_COLUMNS = [
  'id',
  'effective_from as effectiveFrom',
  'client_share_basis_points as clientShareBasisPoints',
  'high_value_threshold_cents as highValueThresholdCents',
  'high_value_client_share_basis_points as highValueClientShareBasisPoints',
  'return_after_payout as returnAfterPayout',
] as const;

/** The account's own versions of the deal, by the day each took effect. */
export async function loadTerms(db: DbExecutor, accountId: string): Promise<ConsignmentTerms[]> {
  return db
    .selectFrom('consignment_terms')
    .select(TERMS_COLUMNS)
    .where('account_id', '=', accountId)
    .orderBy('effective_from')
    .execute();
}

/** Adds a version. Two versions of one day break `consignment_terms_account_id_effective_from_key`. */
export async function insertTerms(
  db: DbExecutor,
  accountId: string,
  terms: NewTerms,
): Promise<ConsignmentTerms> {
  return db
    .insertInto('consignment_terms')
    .values({
      account_id: accountId,
      effective_from: terms.effectiveFrom,
      client_share_basis_points: terms.clientShareBasisPoints,
      high_value_threshold_cents: terms.highValueThresholdCents,
      high_value_client_share_basis_points: terms.highValueClientShareBasisPoints,
      return_after_payout: terms.returnAfterPayout,
    })
    .returning(TERMS_COLUMNS)
    .executeTakeFirstOrThrow();
}

export async function deleteTerms(db: DbExecutor, accountId: string, id: string): Promise<boolean> {
  const result = await db
    .deleteFrom('consignment_terms')
    .where('account_id', '=', accountId)
    .where('id', '=', id)
    .executeTakeFirst();
  return result.numDeletedRows > 0n;
}

// Sales ----------------------------------------------------------------------------------------

/** Which sales to read; each reads every item of the sales it names, to split them whole. */
export type SaleScope =
  /** Sales that stand with a client's item (of `clientId`, when given) not paid yet. */
  | { kind: 'unpaid'; clientId?: string }
  /** One sale, whatever its status. */
  | { kind: 'sale'; saleId: string }
  /** Sales that stand, sold in the month. */
  | { kind: 'month'; month: string };

export type LoadedSaleRow = ConsignmentSaleRow & { status: SaleStatus };

// Whose a sale is (`@listora/sales`, where every read of a sale's money shares it), for the
// statements here and for the callers that already take it from this package.
export { SALE_CLIENT_ID, SOLD_FOR_CLIENT };

/** One row per sold item of the scope's sales, oldest sale first, a bundle's items together. */
export async function loadSaleRows(
  db: DbExecutor,
  accountId: string,
  timeZone: string,
  scope: SaleScope,
): Promise<LoadedSaleRow[]> {
  let query = db
    .selectFrom('sale')
    .innerJoin('sale_item', (join) =>
      join
        .onRef('sale_item.account_id', '=', 'sale.account_id')
        .onRef('sale_item.sale_id', '=', 'sale.id'),
    )
    .innerJoin('inventory_item as item', (join) =>
      join
        .onRef('item.account_id', '=', 'sale_item.account_id')
        .onRef('item.id', '=', 'sale_item.item_id'),
    )
    .leftJoin('client', (join) =>
      join
        .onRef('client.account_id', '=', 'item.account_id')
        .onRef('client.id', '=', 'item.client_id'),
    )
    .select([
      'sale.id as saleId',
      'sale.marketplace',
      'sale.status',
      'sale.shipping_charged_cents as shippingChargedCents',
      'sale.shipping_cost_cents as shippingCostCents',
      'sale_item.id as saleItemId',
      'sale_item.sale_price_cents as salePriceCents',
      'item.id as itemId',
      // A sale from before its item's client was added is the seller's own.
      SALE_CLIENT_ID.as('clientId'),
      'item.client_code as clientCode',
      'item.title',
      'item.cost_cents as costCents',
      'item.brand',
      'item.category',
      sql<string>`to_char(sale.sold_at at time zone ${timeZone}, 'YYYY-MM-DD')`.as('soldOn'),
      sql<boolean>`exists (
        select 1 from consignment_statement_line line
        where line.account_id = sale_item.account_id
          and line.sale_item_id = sale_item.id
          and line.kind = 'sale'
      )`.as('paid'),
    ])
    .where('sale.account_id', '=', accountId);

  switch (scope.kind) {
    case 'unpaid': {
      const whose =
        scope.clientId === undefined ? sql`is not null` : sql`= ${scope.clientId}::uuid`;
      query = query.where('sale.status', 'in', STANDING_SALE_STATUSES).where(
        sql<boolean>`exists (
          select 1
          from sale_item own
          join inventory_item own_item
            on own_item.account_id = own.account_id and own_item.id = own.item_id
          join client
            on client.account_id = own_item.account_id and client.id = own_item.client_id
          where own.account_id = sale.account_id
            and own.sale_id = sale.id
            and own_item.client_id ${whose}
            and ${SOLD_FOR_CLIENT}
            and not exists (
              select 1 from consignment_statement_line line
              where line.account_id = own.account_id
                and line.sale_item_id = own.id
                and line.kind = 'sale'
            )
        )`,
      );
      break;
    }
    case 'sale':
      query = query.where('sale.id', '=', scope.saleId);
      break;
    case 'month':
      query = query
        .where('sale.status', 'in', STANDING_SALE_STATUSES)
        .where(
          'sale.sold_at',
          '>=',
          sql<Date>`(${monthFirstDay(scope.month)}::date)::timestamp at time zone ${timeZone}`,
        )
        .where(
          'sale.sold_at',
          '<',
          sql<Date>`(${monthLastDay(scope.month)}::date + 1)::timestamp at time zone ${timeZone}`,
        );
      break;
  }

  const rows = await query
    .orderBy('sale.sold_at')
    .orderBy('sale.id')
    .orderBy('sale_item.id')
    .execute();
  return rows.map((row) => ({ ...row, daysToSell: 0 }));
}

export interface SaleMoneyRows {
  /** The sales' fee lines, summed as the profit dashboard sums them. */
  fees: ProfitFeeRow[];
  /** The sales whose fee lines are the payout the seller typed. */
  enteredSales: Set<string>;
}

/** The fee lines of the rows' sales, and which of them the seller typed as a payout. */
export async function loadSaleMoney(
  db: DbExecutor,
  accountId: string,
  rows: readonly ConsignmentSaleRow[],
): Promise<SaleMoneyRows> {
  const saleIds = [...new Set(rows.map((row) => row.saleId))];
  if (saleIds.length === 0) return { fees: [], enteredSales: new Set() };
  const [fees, payouts] = await Promise.all([
    db
      .selectFrom('fee_line as fee')
      .select([
        'fee.sale_id as saleId',
        'fee.sale_item_id as saleItemId',
        sql<boolean>`fee.kind = 'shipping_label'`.as('shippingLabel'),
        sql<number>`sum(fee.amount_cents)::bigint`.as('amountCents'),
        sql<boolean>`bool_or(fee.source = 'estimated')`.as('estimated'),
      ])
      .where('fee.account_id', '=', accountId)
      .where('fee.sale_id', 'in', saleIds)
      .groupBy(['fee.sale_id', 'fee.sale_item_id', sql`fee.kind = 'shipping_label'`])
      .execute(),
    db
      .selectFrom('consignment_site_payout')
      .select('sale_id')
      .where('account_id', '=', accountId)
      .where('sale_id', 'in', saleIds)
      .where('fee_line_id', 'is not', null)
      .execute(),
  ]);
  return { fees, enteredSales: new Set(payouts.map((payout) => payout.sale_id)) };
}

/**
 * The payout typed for a sale, in cents, while it is the sale's fees. Once the marketplace
 * reported the fees itself, they replaced the typed payout's line and it no longer counts.
 */
export async function findSitePayout(
  db: DbExecutor,
  accountId: string,
  saleId: string,
): Promise<number | undefined> {
  const row = await db
    .selectFrom('consignment_site_payout')
    .select('payout_cents')
    .where('account_id', '=', accountId)
    .where('sale_id', '=', saleId)
    .where('fee_line_id', 'is not', null)
    .executeTakeFirst();
  return row?.payout_cents;
}

/** What the sale's fee line says when the seller typed the payout the marketplace showed. */
export const SITE_PAYOUT_FEE_DESCRIPTION = 'Fees, from the payout you typed';

/** The payout kept for a sale, and which of the two things the seller did last to give it. */
export interface KeptSitePayout {
  payoutCents: number;
  /**
   * True when she corrected the sale's fees (`keepCorrectedFees`) and the payout is what they
   * come to; false when she typed the payout itself (`saveSitePayout`). The sale's fee line
   * says which: each of the two writes its own.
   */
  fromCorrectedFees: boolean;
}

/** The payout kept for a sale while it is the sale's fees, with where it came from. */
export async function findKeptSitePayout(
  db: DbExecutor,
  accountId: string,
  saleId: string,
): Promise<KeptSitePayout | undefined> {
  const row = await db
    .selectFrom('consignment_site_payout as payout')
    .innerJoin('fee_line', 'fee_line.id', 'payout.fee_line_id')
    .select(['payout.payout_cents', 'fee_line.description'])
    .where('payout.account_id', '=', accountId)
    .where('payout.sale_id', '=', saleId)
    .executeTakeFirst();
  if (row === undefined) return undefined;
  return {
    payoutCents: row.payout_cents,
    fromCorrectedFees: row.description !== SITE_PAYOUT_FEE_DESCRIPTION,
  };
}

export interface SitePayout {
  /** The payout the marketplace showed for the whole order. */
  payoutCents: number;
  /** The order's sale prices plus the shipping the buyer paid; never less than the payout. */
  buyerPaidCents: number;
}

/**
 * Keeps the payout the seller typed for a sale and makes it the sale's fees: the sale's
 * order-level fee lines (the estimate, or an earlier typed payout) give way to one actual line
 * of what the buyer paid minus the payout. So the sale screen, the profit dashboard, Reports,
 * and the statement all read the same fees. The caller holds `lockSaleItems` and has checked
 * that the marketplace did not report the fees itself.
 */
export async function saveSitePayout(
  trx: DbTransaction,
  accountId: string,
  saleId: string,
  payout: SitePayout,
): Promise<void> {
  const sale = await trx
    .selectFrom('sale')
    .select('currency')
    .where('account_id', '=', accountId)
    .where('id', '=', saleId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  // A payout of everything the buyer paid is a fee line of zero: the sale then has its fees,
  // which are none, rather than no fee line, which reads as not known yet.
  await replaceWithActualFees(trx, accountId, saleId, [
    {
      kind: 'marketplace',
      description: SITE_PAYOUT_FEE_DESCRIPTION,
      amountCents: payout.buyerPaidCents - payout.payoutCents,
      currency: sale.currency,
    },
  ]);
  const line = await trx
    .selectFrom('fee_line')
    .select('id')
    .where('account_id', '=', accountId)
    .where('sale_id', '=', saleId)
    .where('sale_item_id', 'is', null)
    .executeTakeFirstOrThrow();
  await trx
    .insertInto('consignment_site_payout')
    .values({
      account_id: accountId,
      sale_id: saleId,
      payout_cents: payout.payoutCents,
      fee_line_id: line.id,
    })
    .onConflict((conflict) =>
      conflict
        .columns(['account_id', 'sale_id'])
        .doUpdateSet({ payout_cents: payout.payoutCents, fee_line_id: line.id }),
    )
    .execute();
}

/**
 * Keeps the fees the seller corrected (`correctSale` in `@listora/sales`) as the sale's typed
 * payout too: what the buyer paid minus those fees, tied to the fee line the correction left.
 * So a client's line of the sale reads as entered by her, never as the marketplace's own, and
 * the split shows the payout her fees come to. The caller holds `lockSaleItems`.
 */
export async function keepCorrectedFees(
  trx: DbTransaction,
  accountId: string,
  saleId: string,
  payoutCents: number,
): Promise<void> {
  const line = await trx
    .selectFrom('fee_line')
    .select('id')
    .where('account_id', '=', accountId)
    .where('sale_id', '=', saleId)
    .where('sale_item_id', 'is', null)
    .executeTakeFirstOrThrow();
  await trx
    .insertInto('consignment_site_payout')
    .values({
      account_id: accountId,
      sale_id: saleId,
      payout_cents: payoutCents,
      fee_line_id: line.id,
    })
    .onConflict((conflict) =>
      conflict
        .columns(['account_id', 'sale_id'])
        .doUpdateSet({ payout_cents: payoutCents, fee_line_id: line.id }),
    )
    .execute();
}

/**
 * Forgets the payout typed for a sale. While it is the sale's fees, they go back to the fee
 * table's estimate for the day it sold, as recording the sale made them; once the marketplace's
 * own fees replaced it, they stay.
 */
export async function deleteSitePayout(
  trx: DbTransaction,
  accountId: string,
  saleId: string,
): Promise<void> {
  const sale = await trx
    .selectFrom('sale')
    .select(['marketplace', 'sold_at', 'currency'])
    .where('account_id', '=', accountId)
    .where('id', '=', saleId)
    .forUpdate()
    .executeTakeFirst();
  const typed = await trx
    .deleteFrom('consignment_site_payout')
    .where('account_id', '=', accountId)
    .where('sale_id', '=', saleId)
    .returning('fee_line_id')
    .executeTakeFirst();
  if (sale === undefined || typed === undefined || typed.fee_line_id === null) return;
  const { salePriceCents } = await trx
    .selectFrom('sale_item')
    .select(sql<number>`coalesce(sum(sale_price_cents), 0)::bigint`.as('salePriceCents'))
    .where('account_id', '=', accountId)
    .where('sale_id', '=', saleId)
    .executeTakeFirstOrThrow();
  await replaceWithActualFees(trx, accountId, saleId, []);
  await recordEstimatedFees(trx, {
    accountId,
    saleId,
    marketplace: sale.marketplace,
    soldAt: sale.sold_at,
    currency: sale.currency,
    salePriceCents,
  });
  // Fees she corrected went with the payout: the estimate is not a figure of hers. Only a sale
  // whose fees she corrected is written to.
  await trx
    .updateTable('sale')
    .set({ corrected_figures: sql<SaleFigure[]>`array_remove(corrected_figures, 'fees')` })
    .where('account_id', '=', accountId)
    .where('id', '=', saleId)
    .where(sql<boolean>`'fees' = any(corrected_figures)`)
    .execute();
}

// Lines ----------------------------------------------------------------------------------------

/** A line of a paid statement. */
export type PaidLine = ConsignmentLine & {
  statementId: string;
  basis: ConsignmentPaidLineBasis;
};

function paidLine(row: Selectable<ConsignmentStatementLineTable>): PaidLine {
  return { ...frozenLine(row), statementId: row.statement_id };
}

/** A paid statement's row as the line it froze. */
function frozenLine(
  row: Selectable<ConsignmentStatementLineTable>,
): ConsignmentLine & { basis: ConsignmentPaidLineBasis } {
  return {
    kind: row.kind,
    clientId: row.client_id,
    saleId: row.sale_id,
    saleItemId: row.sale_item_id,
    itemId: row.item_id,
    occurredOn: row.occurred_on,
    marketplace: row.marketplace,
    clientCode: row.client_code,
    title: row.title,
    salePriceCents: row.sale_price_cents,
    shippingChargedCents: row.shipping_charged_cents,
    feesCents: row.fees_cents,
    shippingCents: row.shipping_cents,
    netCents: row.net_cents,
    clientShareBasisPoints: row.client_share_basis_points,
    clientShareCents: row.client_share_cents,
    sellerShareCents: row.seller_share_cents,
    basis: row.basis,
  };
}

export interface PaidLineFilter {
  statementIds?: readonly string[];
  clientId?: string;
  saleId?: string;
  /** Lines that fell from this day to `to`, both included. */
  from?: string;
  to?: string;
}

/** The frozen lines of paid statements, by day. */
export async function loadPaidLines(
  db: DbExecutor,
  accountId: string,
  filter: PaidLineFilter,
): Promise<PaidLine[]> {
  if (filter.statementIds?.length === 0) return [];
  let query = db
    .selectFrom('consignment_statement_line')
    .selectAll()
    .where('account_id', '=', accountId);
  if (filter.statementIds !== undefined) {
    query = query.where('statement_id', 'in', filter.statementIds);
  }
  if (filter.clientId !== undefined) query = query.where('client_id', '=', filter.clientId);
  if (filter.saleId !== undefined) query = query.where('sale_id', '=', filter.saleId);
  if (filter.from !== undefined) query = query.where('occurred_on', '>=', filter.from);
  if (filter.to !== undefined) query = query.where('occurred_on', '<=', filter.to);
  const rows = await query.orderBy('occurred_on').orderBy('id').execute();
  return rows.map(paidLine);
}

/**
 * The returns still to take off: a sale paid on a statement that was returned or canceled
 * since, with no return line paid yet, as the line the next statement carries.
 */
async function loadPendingReturns(
  db: DbExecutor,
  accountId: string,
  timeZone: string,
  terms: readonly ConsignmentTerms[],
  filter: { clientId?: string; saleId?: string },
): Promise<ConsignmentLine[]> {
  let query = db
    .selectFrom('consignment_statement_line as line')
    .innerJoin('sale', (join) =>
      join.onRef('sale.account_id', '=', 'line.account_id').onRef('sale.id', '=', 'line.sale_id'),
    )
    .selectAll('line')
    .select(
      sql<string>`to_char(coalesce(sale.returned_at, sale.canceled_at, sale.updated_at) at time zone ${timeZone}, 'YYYY-MM-DD')`.as(
        'returned_on',
      ),
    )
    .where('line.account_id', '=', accountId)
    .where('line.kind', '=', 'sale')
    .where('sale.status', 'in', UNDONE_SALE_STATUSES)
    .where(
      sql<boolean>`not exists (
        select 1 from consignment_statement_line taken
        where taken.account_id = line.account_id
          and taken.sale_item_id = line.sale_item_id
          and taken.kind = 'return'
      )`,
    );
  if (filter.clientId !== undefined) query = query.where('line.client_id', '=', filter.clientId);
  if (filter.saleId !== undefined) query = query.where('line.sale_id', '=', filter.saleId);
  const rows = await query.orderBy('line.id').execute();
  return rows.map(({ returned_on: returnedOn, ...row }) =>
    returnLine(frozenLine(row), returnedOn, terms),
  );
}

/**
 * Every line not paid yet, of one client or of all: the split of each client's item sold on a
 * sale that stands, under the terms of its day, and the returns of paid sales still to take
 * off. Days are counted in `timeZone`.
 */
export async function loadOpenLines(
  db: DbExecutor,
  accountId: string,
  timeZone: string,
  filter: { clientId?: string } = {},
): Promise<ConsignmentLine[]> {
  const [terms, rows] = await Promise.all([
    loadTerms(db, accountId),
    loadSaleRows(db, accountId, timeZone, { kind: 'unpaid', ...filter }),
  ]);
  const [money, returns] = await Promise.all([
    loadSaleMoney(db, accountId, rows),
    loadPendingReturns(db, accountId, timeZone, terms, filter),
  ]);
  const unpaid = itemNets(rows, money.fees, money.enteredSales).filter(
    ({ row }) => !row.paid && (filter.clientId === undefined || row.clientId === filter.clientId),
  );
  return [...saleLines(unpaid, terms), ...returns];
}

export interface SaleLines {
  /** Every item of the sale; none when the account has no such sale. */
  rows: LoadedSaleRow[];
  /** The lines not paid yet: the clients' items while the sale stands, a paid one's return. */
  open: ConsignmentLine[];
  /** The lines on paid statements. */
  paid: PaidLine[];
  /** True when the sale's fees are the marketplace's own, not typed, so no payout needs typing. */
  marketplaceFees: boolean;
}

/**
 * One sale's lines, whatever its state: each client's item as it was paid, or as it would be
 * paid now while the sale stands, and the return of a paid one (paid, or still to take off).
 */
export async function loadSaleLines(
  db: DbExecutor,
  accountId: string,
  timeZone: string,
  saleId: string,
): Promise<SaleLines> {
  const [terms, rows, paid] = await Promise.all([
    loadTerms(db, accountId),
    loadSaleRows(db, accountId, timeZone, { kind: 'sale', saleId }),
    loadPaidLines(db, accountId, { saleId }),
  ]);
  const [money, returns] = await Promise.all([
    loadSaleMoney(db, accountId, rows),
    loadPendingReturns(db, accountId, timeZone, terms, { saleId }),
  ]);
  const standing = rows.filter((row) =>
    (STANDING_SALE_STATUSES as readonly SaleStatus[]).includes(row.status),
  );
  const unpaid = itemNets(standing, money.fees, money.enteredSales).filter(({ row }) => !row.paid);
  return {
    rows,
    open: [...saleLines(unpaid, terms), ...returns],
    paid,
    marketplaceFees:
      money.fees.length > 0 &&
      !money.fees.some((fee) => fee.estimated) &&
      !money.enteredSales.has(saleId),
  };
}

/**
 * A standing sale's client lines as they would be paid now, whether or not a line of the sale
 * is on a paid statement: what a correction of the sale's figures is held against its paid
 * lines by.
 */
export async function loadSaleLinesNow(
  db: DbExecutor,
  accountId: string,
  timeZone: string,
  saleId: string,
): Promise<ConsignmentLine[]> {
  const [terms, rows] = await Promise.all([
    loadTerms(db, accountId),
    loadSaleRows(db, accountId, timeZone, { kind: 'sale', saleId }),
  ]);
  const money = await loadSaleMoney(db, accountId, rows);
  const standing = rows.filter((row) =>
    (STANDING_SALE_STATUSES as readonly SaleStatus[]).includes(row.status),
  );
  return saleLines(itemNets(standing, money.fees, money.enteredSales), terms);
}

/**
 * Every client line that falls in the month, paid or not, of one client or of all: what the
 * clients' items earned that month, returns of paid sales taken off.
 */
export async function loadMonthLines(
  db: DbExecutor,
  accountId: string,
  timeZone: string,
  month: string,
  filter: { clientId?: string } = {},
): Promise<ConsignmentLine[]> {
  const from = monthFirstDay(month);
  const to = monthLastDay(month);
  const [paid, open] = await Promise.all([
    loadPaidLines(db, accountId, { ...filter, from, to }),
    loadOpenLines(db, accountId, timeZone, filter),
  ]);
  return [...paid, ...open.filter((line) => line.occurredOn >= from && line.occurredOn <= to)];
}

/** The seller's own and unsorted items sold in the month on sales that stand. */
export async function loadOwnSales(
  db: DbExecutor,
  accountId: string,
  timeZone: string,
  month: string,
): Promise<OwnSale[]> {
  const rows = await loadSaleRows(db, accountId, timeZone, { kind: 'month', month });
  const money = await loadSaleMoney(db, accountId, rows);
  return itemNets(rows, money.fees, money.enteredSales)
    .filter(({ row }) => row.clientId === null)
    .map((net) => ({
      netProfitCents: net.netCents - (net.row.costCents ?? 0),
      estimated: net.basis === 'estimated',
    }));
}

// Paid statements ------------------------------------------------------------------------------

export interface PaidStatement {
  id: string;
  clientId: string;
  month: string;
  timeZone: string;
  paidOn: string;
  amountCents: number;
  /** How the client was paid, as their profile said that day. */
  methodLabel: string | null;
  methodHandle: string | null;
  note: string | null;
  /** When it was marked paid. */
  markedAt: Date;
}

/** The statements marked paid, of one client or of all, oldest month first. */
export async function loadPaidStatements(
  db: DbExecutor,
  accountId: string,
  filter: { clientId?: string } = {},
): Promise<PaidStatement[]> {
  let query = db
    .selectFrom('consignment_statement as statement')
    .innerJoin('consignment_payout as payout', (join) =>
      join
        .onRef('payout.account_id', '=', 'statement.account_id')
        .onRef('payout.statement_id', '=', 'statement.id'),
    )
    .select([
      'statement.id',
      'statement.client_id as clientId',
      'statement.month',
      'statement.time_zone as timeZone',
      'payout.paid_on as paidOn',
      'payout.amount_cents as amountCents',
      'payout.method_label as methodLabel',
      'payout.method_handle as methodHandle',
      'payout.note',
      'payout.created_at as markedAt',
    ])
    .where('statement.account_id', '=', accountId);
  if (filter.clientId !== undefined) {
    query = query.where('statement.client_id', '=', filter.clientId);
  }
  return query.orderBy('statement.month').orderBy('statement.id').execute();
}

/**
 * Locks the client's items that ever sold, in id order, until the transaction ends. Marking a
 * statement paid takes these after the client's row, so an item cannot change hands, and its
 * sale's typed payout cannot change, while its line is being frozen.
 */
export async function lockClientSoldItems(
  trx: DbTransaction,
  accountId: string,
  clientId: string,
): Promise<void> {
  await trx
    .selectFrom('inventory_item as item')
    .select('item.id')
    .where('item.account_id', '=', accountId)
    .where('item.client_id', '=', clientId)
    .where(
      sql<boolean>`exists (
        select 1 from sale_item
        where sale_item.account_id = item.account_id and sale_item.item_id = item.id
      )`,
    )
    .orderBy('item.id')
    .forUpdate()
    .execute();
}

/** Locks every item of a sale, in id order: what changing its typed payout takes. */
export async function lockSaleItems(
  trx: DbTransaction,
  accountId: string,
  saleId: string,
): Promise<void> {
  await trx
    .selectFrom('inventory_item as item')
    .select('item.id')
    .where('item.account_id', '=', accountId)
    .where(
      sql<boolean>`exists (
        select 1 from sale_item
        where sale_item.account_id = item.account_id
          and sale_item.item_id = item.id
          and sale_item.sale_id = ${saleId}::uuid
      )`,
    )
    .orderBy('item.id')
    .forUpdate()
    .execute();
}

/** Whether any line of the sale is on a paid statement. */
export async function saleHasPaidLine(
  db: DbExecutor,
  accountId: string,
  saleId: string,
): Promise<boolean> {
  const row = await db
    .selectFrom('consignment_statement_line')
    .select('id')
    .where('account_id', '=', accountId)
    .where('sale_id', '=', saleId)
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
}

export interface StatementPayment {
  clientId: string;
  month: string;
  timeZone: string;
  /** The statement's lines as shown; none may be from estimated fees. */
  lines: readonly ConsignmentLine[];
  paidOn: string;
  methodLabel: string | null;
  methodHandle: string | null;
  note: string | null;
}

/** A line from estimated fees reached a payout: the caller must refuse it first. */
export class EstimatedLineError extends Error {
  constructor() {
    super('a statement line from estimated fees cannot be paid');
    this.name = 'EstimatedLineError';
  }
}

/**
 * Marks a statement paid: the statement, its lines frozen as given, and the payout of their
 * total, in the caller's transaction. The caller holds the client's row and
 * `lockClientSoldItems`, and has checked that the total is more than nothing.
 */
export async function payStatement(
  trx: DbTransaction,
  accountId: string,
  payment: StatementPayment,
): Promise<PaidStatement> {
  const lines = payment.lines.map((line) => {
    if (line.basis === 'estimated') throw new EstimatedLineError();
    return { ...line, basis: line.basis };
  });
  const amountCents = lines.reduce((total, line) => total + line.clientShareCents, 0);
  const statement = await trx
    .insertInto('consignment_statement')
    .values({
      account_id: accountId,
      client_id: payment.clientId,
      month: payment.month,
      time_zone: payment.timeZone,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  if (lines.length > 0) {
    await trx
      .insertInto('consignment_statement_line')
      .values(
        lines.map((line) => ({
          account_id: accountId,
          statement_id: statement.id,
          client_id: payment.clientId,
          kind: line.kind,
          sale_id: line.saleId,
          sale_item_id: line.saleItemId,
          item_id: line.itemId,
          occurred_on: line.occurredOn,
          marketplace: line.marketplace,
          client_code: line.clientCode,
          title: line.title,
          sale_price_cents: line.salePriceCents,
          shipping_charged_cents: line.shippingChargedCents,
          fees_cents: line.feesCents,
          shipping_cents: line.shippingCents,
          net_cents: line.netCents,
          client_share_basis_points: line.clientShareBasisPoints,
          client_share_cents: line.clientShareCents,
          seller_share_cents: line.sellerShareCents,
          basis: line.basis,
        })),
      )
      .execute();
  }
  const payout = await trx
    .insertInto('consignment_payout')
    .values({
      account_id: accountId,
      statement_id: statement.id,
      paid_on: payment.paidOn,
      amount_cents: amountCents,
      method_label: payment.methodLabel,
      method_handle: payment.methodHandle,
      note: payment.note,
    })
    .returning('created_at')
    .executeTakeFirstOrThrow();
  return {
    id: statement.id,
    clientId: payment.clientId,
    month: payment.month,
    timeZone: payment.timeZone,
    paidOn: payment.paidOn,
    amountCents,
    methodLabel: payment.methodLabel,
    methodHandle: payment.methodHandle,
    note: payment.note,
    markedAt: payout.created_at,
  };
}

/**
 * Corrects a paid statement's day or note, leaving the amount, the method, and the frozen
 * lines as they were paid. A note of null removes it.
 */
export async function correctPayout(
  db: DbExecutor,
  accountId: string,
  statementId: string,
  correction: { paidOn?: string; note?: string | null },
): Promise<void> {
  if (correction.paidOn === undefined && correction.note === undefined) return;
  await db
    .updateTable('consignment_payout')
    .set({
      ...(correction.paidOn === undefined ? {} : { paid_on: correction.paidOn }),
      ...(correction.note === undefined ? {} : { note: correction.note }),
    })
    .where('account_id', '=', accountId)
    .where('statement_id', '=', statementId)
    .execute();
}

/** Undoes a payout: the statement goes with its lines, which are computed again from then on. */
export async function deletePaidStatement(
  db: DbExecutor,
  accountId: string,
  statementId: string,
): Promise<void> {
  await db
    .deleteFrom('consignment_statement')
    .where('account_id', '=', accountId)
    .where('id', '=', statementId)
    .execute();
}
