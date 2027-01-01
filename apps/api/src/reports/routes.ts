import type {
  CsvExport,
  Money,
  ReportTotals as ReportTotalsView,
  YearReport,
} from '@listora/api-contract';
import { MARKETPLACES } from '@listora/db';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';
import {
  mileageDeductionCents,
  reportTotals,
  yearDays,
  yearExpenses,
  yearReport,
  type ReportTotals,
  type SoldItemMoney,
  type YearExpenseTotals,
} from '@listora/sales';
import { assertNever } from '@listora/shared';
import type { FastifyInstance } from 'fastify';

import { clientRowsById } from '../clients/repository.ts';
import { contractRoute } from '../contract/routes.ts';
import { validationFailed } from '../errors.ts';
import { loadMileageRate, yearExpenseRows } from '../expenses/repository.ts';
import { mileageRateView } from '../expenses/views.ts';
import type { ApiRouteContext } from '../features.ts';
import { showsAsReturned } from '../pickups/stock.ts';
import { keepSlice, loadBooks, sliceBy, within, type KeepSlice } from '../profit/books.ts';
import { finalKeepView, NOTHING_KEPT, type KeepTotals, type KeptLine } from '../profit/keep.ts';
import { periodWindow, soldItemRows, type ProfitPeriodQuery } from '../profit/repository.ts';
import { dayIn, isTimeZone } from '../profit/routes.ts';
import { csvFile, dollars, integer, type CsvCell } from './csv.ts';
import {
  inventoryExportRows,
  salesExportRows,
  type ExportOwner,
  type HaulBasis,
  type InventoryExportRow,
  type SalesExportRow,
} from './repository.ts';

/**
 * The Reports screen (docs/features/reports.md): `getYearReport`, the year by month and by
 * marketplace, and the CSV exports of the year's sales (`exportSales`) and of the inventory
 * (`exportInventory`). They read only Listora's own rows: no marketplace or AI call. A number
 * Listora cannot compute reliably is left out, never guessed (`yearReport` in @listora/sales).
 */
export function registerReportRoutes(app: FastifyInstance, deps: ApiRouteContext): void {
  contractRoute(app, deps, 'getYearReport', async ({ tenant, db, query }) => {
    const period = yearPeriod(query);
    const window = periodWindow(period);
    const [books, expenseRows, rate] = await Promise.all([
      loadBooks(db, tenant, {
        window,
        days: period,
        rows: () => soldItemRows(db, tenant, window),
      }),
      yearExpenseRows(db, tenant, query.year),
      loadMileageRate(db, tenant, query.year),
    ]);
    const report = yearReport({ year: query.year, items: books.rows, fees: books.fees });
    // For a seller with clients: what they keep of the year, of each month, and on each
    // marketplace. The shares are the statement lines' own (../profit/keep.ts).
    const keep = keepSlice(books, within(period));
    const keepByMonth =
      keep &&
      sliceBy(
        keep,
        (item) => item.row.soldOn.slice(0, 7),
        (line) => line.day.slice(0, 7),
      );
    const keepByMarketplace =
      keep &&
      sliceBy(
        keep,
        (item) => item.row.marketplace,
        (line) => line.line.marketplace,
      );
    const expenses = yearExpenses(
      expenseRows.map((row) => ({
        category: row.category,
        amountCents: row.amount_cents,
        miles: row.miles,
      })),
      rate,
    );
    // What the expenses come off: the seller's own figure, which for a seller without clients
    // is the whole profit.
    const net =
      keep === null
        ? report.total.netProfitCents
        : keep.totals.final
          ? keep.totals.keepCents
          : null;
    const body: YearReport = {
      year: report.year,
      timeZone: period.timeZone,
      total: totalsView(report.total, keep?.totals),
      months: report.months.map((row) => ({
        month: row.month,
        totals: totalsView(row, keepByMonth && (keepByMonth.get(row.month) ?? NOTHING_KEPT)),
      })),
      // In the fixed order, never ranked. A marketplace with no sale in the year is listed only
      // when a return after payout fell in it there, so the rows add up to the total.
      marketplaces: MARKETPLACES.flatMap((marketplace) => {
        const row = report.marketplaces.find((entry) => entry.marketplace === marketplace);
        const kept = keepByMarketplace?.get(marketplace);
        if (row === undefined && kept === undefined) return [];
        return [
          {
            marketplace,
            totals: totalsView(
              row ?? reportTotals([]),
              keepByMarketplace && (kept ?? NOTHING_KEPT),
            ),
          },
        ];
      }),
      expenses: expensesView(expenses),
      ...optional(
        'netAfterExpenses',
        net === null || expenses.totalCents === null ? null : money(net - expenses.totalCents),
      ),
    };
    return { status: 200, body };
  });

  contractRoute(app, deps, 'exportExpenses', async ({ tenant, db, query }) => {
    const [rows, rate] = await Promise.all([
      yearExpenseRows(db, tenant, query.year),
      loadMileageRate(db, tenant, query.year),
    ]);
    const perMile = rate.tenthCentsPerMile;
    const body: CsvExport = {
      fileName: `listora-expenses-${String(query.year)}.csv`,
      rowCount: rows.length,
      content: csvFile(
        EXPENSE_COLUMNS,
        rows.map((row) => [
          row.incurred_on,
          row.category,
          row.description,
          row.miles === null ? null : integer(row.miles),
          row.miles === null || perMile === null
            ? null
            : dollars(mileageDeductionCents(row.miles, perMile)),
          dollars(row.amount_cents),
          row.run_place,
        ]),
      ),
    };
    return { status: 200, body };
  });

  contractRoute(app, deps, 'exportSales', async ({ tenant, db, query }) => {
    const period = yearPeriod(query);
    const books = await loadBooks(db, tenant, {
      window: periodWindow(period),
      days: period,
      rows: () => salesExportRows(db, tenant, period),
    });
    const keep = keepSlice(books, within(period));
    const fileName = `listora-sales-${String(query.year)}.csv`;
    if (keep === null) {
      const body: CsvExport = {
        fileName,
        rowCount: books.sold.length,
        content: csvFile(SALES_COLUMNS, books.sold.map(saleCells)),
      };
      return { status: 200, body };
    }
    // A line with no sale standing in the year names its client by number, as a sale's row does.
    const clients = await clientRowsById(db, tenant, [
      ...new Set(keep.lines.flatMap((kept) => (kept.item === null ? [kept.line.clientId] : []))),
    ]);
    const rows = splitSaleRows(
      keep,
      (clientId) => clients.get(clientId)?.number ?? null,
      books.sold,
    );
    const body: CsvExport = {
      fileName,
      rowCount: rows.length,
      content: csvFile(SPLIT_SALES_COLUMNS, rows),
    };
    return { status: 200, body };
  });

  contractRoute(app, deps, 'exportInventory', async ({ tenant, db, query }) => {
    const timeZone = checkedTimeZone(query.timeZone);
    const rows = await inventoryExportRows(db, tenant, timeZone);
    const body: CsvExport = {
      fileName: `listora-inventory-${dayIn(timeZone, deps.now())}.csv`,
      rowCount: rows.length,
      content: csvFile(INVENTORY_COLUMNS, rows.map(inventoryCells)),
    };
    return { status: 200, body };
  });
}

/**
 * One row per expense. A row's mileage deduction is its own miles at the year's rate, so the
 * rows can differ by a cent from the year's total, which prices all the year's miles at once.
 */
const EXPENSE_COLUMNS = [
  'Date',
  'Category',
  'Description',
  'Miles',
  'Mileage deduction',
  'Amount',
  'Sourcing trip',
] as const;

const SALES_COLUMNS = [
  'Sold on',
  'Marketplace',
  'Order number',
  'Client',
  'Code',
  'Title',
  'Brand',
  'Category',
  'Sale price',
  'Shipping charged',
  'Fees',
  'Fees from',
  'Shipping cost',
  'Cost of goods',
  'Cost basis',
  'Profit',
] as const;

/**
 * One sold item: its price and its share of the order's shipping, fees, and label, as the sale
 * screen splits them. Fees and profit stay empty unless the marketplace's own fees are known;
 * cost and profit unless the item has a cost.
 */
function saleCells(item: SoldItemMoney<SalesExportRow>): CsvCell[] {
  const { row } = item;
  const feesKnown = item.feeSource === 'actual';
  const costKnown = row.costCents !== null;
  return [
    row.soldOn,
    MARKETPLACE_NAMES[row.marketplace],
    row.orderNumber,
    clientText(row),
    row.clientCode,
    row.title,
    row.brand,
    row.category,
    dollars(row.salePriceCents),
    dollars(item.revenueCents - row.salePriceCents),
    feesKnown ? dollars(item.feesCents) : null,
    feeSourceText(item),
    dollars(item.shippingCents),
    dollars(row.costCents),
    row.clientId === null ? costBasis(row.costCents, row.haul) : CLIENT_ITEM_COST_BASIS,
    feesKnown && costKnown ? dollars(item.netProfitCents) : null,
  ];
}

/**
 * The sales file of a seller with clients: the profit is the whole sale's, before the split,
 * followed by the client's share and what the seller keeps, so each row adds up and the columns
 * add up to the year report's (docs/features/reports.md#the-csv-files).
 */
const SPLIT_SALES_COLUMNS = [
  ...SALES_COLUMNS.slice(0, -1),
  'Profit before the split',
  'Client share',
  'You keep',
  'Note',
] as const;

const RETURN_NOTE = 'Return after payout';
const RETURNED_SINCE_NOTE = 'Paid out, returned since';
const CHANGED_NOTE = 'Changed after payout';
const PAID_STATEMENT_FEES = 'Paid statement';
const CLIENT_ITEM_COST_BASIS = "Client's item";

/**
 * The rows of a seller with clients, oldest day first: each sold item with its share columns,
 * then, on their own days, the lines with no sale standing in the year (a return after payout,
 * a sale paid out and returned since) as the paid statement holds them. A paid line whose sale
 * changed later gets a row for the difference, so the file never moves a paid statement.
 */
function splitSaleRows(
  keep: KeepSlice<SalesExportRow>,
  clientNumber: (clientId: string) => number | null,
  sold: readonly SoldItemMoney<SalesExportRow>[],
): CsvCell[][] {
  const lineOf = new Map(
    keep.lines.flatMap((kept) => (kept.item === null ? [] : [[kept.item.row.saleItemId, kept]])),
  );
  const rows: { day: string; cells: CsvCell[] }[] = [];
  for (const item of sold) {
    const base = saleCells(item).slice(0, -1);
    const kept = lineOf.get(item.row.saleItemId);
    if (kept === undefined) {
      // The seller's own: all of the profit, when it is known.
      const profit =
        item.feeSource === 'actual' && item.row.costCents !== null
          ? dollars(item.netProfitCents)
          : null;
      rows.push({ day: item.row.soldOn, cells: [...base, profit, null, profit, null] });
      continue;
    }
    const { line } = kept;
    const known = line.basis !== 'estimated';
    rows.push({
      day: item.row.soldOn,
      cells: [
        ...base,
        known ? dollars(item.netProfitCents) : null,
        known ? dollars(line.clientShareCents) : null,
        known ? dollars(item.netProfitCents - line.clientShareCents) : null,
        null,
      ],
    });
    const changedCents = line.netCents - item.netProfitCents;
    if (changedCents !== 0) {
      rows.push({
        day: item.row.soldOn,
        cells: [
          ...ownerCells(item.row, item.row.soldOn, item.row.marketplace, item.row.title),
          dollars(changedCents),
          null,
          dollars(changedCents),
          CHANGED_NOTE,
        ],
      });
    }
  }
  for (const kept of keep.lines) {
    if (kept.item !== null) continue;
    const { line } = kept;
    const owner: ExportOwner = {
      ownership: 'client',
      clientNumber: clientNumber(line.clientId),
      clientCode: line.clientCode,
    };
    rows.push({
      day: kept.day,
      cells: [
        ...ownerCells(owner, kept.day, line.marketplace, line.title, lineMoneyCells(kept)),
        dollars(line.netCents),
        dollars(line.clientShareCents),
        dollars(line.sellerShareCents),
        line.kind === 'return' ? RETURN_NOTE : RETURNED_SINCE_NOTE,
      ],
    });
  }
  // The sold items are already oldest first; a stable sort slots the other lines in by day.
  return rows.sort((a, b) => a.day.localeCompare(b.day)).map((row) => row.cells);
}

/** A paid statement's amounts for a line, in the money columns' order. */
function lineMoneyCells(kept: KeptLine): CsvCell[] {
  const { line } = kept;
  return [
    dollars(line.salePriceCents),
    dollars(line.shippingChargedCents),
    dollars(line.feesCents),
    PAID_STATEMENT_FEES,
    dollars(line.shippingCents),
    null,
    null,
  ];
}

/**
 * The columns before the profit for a row that is not a sold item: the day, the marketplace,
 * and whose it is, with the money columns given or left empty.
 */
function ownerCells(
  owner: ExportOwner,
  day: string,
  marketplace: SalesExportRow['marketplace'],
  title: string | null,
  moneyCells: CsvCell[] = [null, null, null, null, null, null, null],
): CsvCell[] {
  return [
    day,
    MARKETPLACE_NAMES[marketplace],
    null,
    clientText(owner),
    owner.clientCode,
    title,
    null,
    null,
    ...moneyCells,
  ];
}

function feeSourceText(item: SoldItemMoney<SalesExportRow>): string {
  switch (item.feeSource) {
    case 'actual':
      return MARKETPLACE_NAMES[item.row.marketplace];
    case 'estimated':
      return 'Estimate, not final';
    case 'none':
      return 'Not known';
    default:
      return assertNever(item.feeSource);
  }
}

const INVENTORY_COLUMNS = [
  'Client',
  'Code',
  'Title',
  'Brand',
  'Category',
  'Size',
  'Condition',
  'Status',
  'Returned on',
  'Quantity',
  'Added on',
  'Purchase date',
  'Purchased from',
  'Cost',
  'Cost basis',
  'List price',
] as const;

function inventoryCells(row: InventoryExportRow): CsvCell[] {
  return [
    clientText(row),
    row.clientCode,
    row.title,
    row.brand,
    row.category,
    row.sizeLabel,
    row.condition,
    statusText(row),
    row.returnedOn,
    integer(row.quantity),
    row.addedOn,
    row.purchaseDate,
    row.purchaseSource,
    dollars(row.costCents),
    costBasis(row.costCents, row.haul),
    dollars(row.listPriceCents),
  ];
}

/**
 * Whose the item is, as the app's lists name it: "Client 1" (the number, never the name, so a
 * file can be passed on), "My own", or nothing for an item not sorted yet.
 */
function clientText(owner: ExportOwner): string | null {
  switch (owner.ownership) {
    case 'client':
      return owner.clientNumber === null ? null : `Client ${String(owner.clientNumber)}`;
    case 'own':
      return 'My own';
    case 'unsorted':
      return null;
    default:
      return assertNever(owner.ownership);
  }
}

/** Where an item's cost comes from: its own, or its share of a haul. */
function costBasis(costCents: number | null, haul: HaulBasis | null): string {
  if (costCents === null) return 'No cost entered';
  if (haul === null) return 'Own cost';
  const total = dollars(haul.totalCents)?.csvNumber ?? '';
  return `Share of a $${total} haul of ${String(haul.itemCount)}`;
}

/**
 * Where the item stands. One given back to its client is "Returned", whatever its status (it
 * reads `ready` once its listing ended, and it is not stock: docs/features/pickups.md); its day
 * is the next cell.
 */
function statusText(row: Pick<InventoryExportRow, 'status' | 'returnedOn'>): string {
  if (showsAsReturned(row)) return 'Returned';
  const { status } = row;
  switch (status) {
    case 'draft':
      return 'Draft';
    case 'ready':
      return 'Ready';
    case 'listed':
      return 'Listed';
    case 'sold_pending_delist':
    case 'sold':
      return 'Sold';
    case 'shipped':
      return 'Shipped';
    case 'archived':
      return 'Archived';
    default:
      return assertNever(status);
  }
}

/** The year's days in the seller's zone; the contract already holds the year to 2000-2100. */
function yearPeriod(query: { year: number; timeZone: string }): ProfitPeriodQuery {
  return { ...yearDays(query.year), timeZone: checkedTimeZone(query.timeZone) };
}

/** The zone, or `422` for one the runtime does not know. */
function checkedTimeZone(timeZone: string): string {
  if (!isTimeZone(timeZone)) {
    throw validationFailed(
      [{ field: 'timeZone', message: 'must be a time zone, for example America/New_York' }],
      "Listora doesn't know that time zone. Pick another one.",
    );
  }
  return timeZone;
}

/** The totals, with what the seller keeps of them for a seller with clients (`keep`). */
function totalsView(totals: ReportTotals, keep?: KeepTotals | null): ReportTotalsView {
  return {
    salesCount: totals.salesCount,
    itemsSold: totals.itemsSold,
    revenue: money(totals.revenueCents),
    shipping: money(totals.shippingCents),
    ...optional('fees', moneyOrNull(totals.feesCents)),
    feesUnknownCount: totals.feesUnknownCount,
    ...optional('costOfGoods', moneyOrNull(totals.costOfGoodsCents)),
    missingCostCount: totals.missingCostCount,
    ...optional('netProfit', moneyOrNull(totals.netProfitCents)),
    ...(keep === null || keep === undefined ? {} : { keep: finalKeepView(keep) }),
  };
}

function expensesView(totals: YearExpenseTotals): YearReport['expenses'] {
  return {
    mileage: {
      miles: totals.miles,
      trips: totals.trips,
      rate: mileageRateView(totals.rate),
      ...optional('deduction', moneyOrNull(totals.deductionCents)),
    },
    spent: money(totals.spentCents),
    categories: totals.categories.map((entry) => ({
      category: entry.category,
      spent: money(entry.spentCents),
      count: entry.count,
    })),
    ...optional('total', moneyOrNull(totals.totalCents)),
  };
}

function money(amountCents: number): Money {
  return { amountCents, currency: 'USD' };
}

function moneyOrNull(amountCents: number | null): Money | null {
  return amountCents === null ? null : money(amountCents);
}

/** `{ [key]: value }`, or nothing for null: the contract omits a value it does not have. */
function optional<K extends string, V>(key: K, value: V | null): Partial<Record<K, V>> {
  return (value === null ? {} : { [key]: value }) as Partial<Record<K, V>>;
}
