/**
 * The files of a backup (docs/features/backups.md): one sheet per kind of record, and a note
 * that says what each is. Pure: the routes load the rows, these write them.
 *
 * - **Two backups, one set of sheets.** The small backup is made to email, so it names a client
 *   by number and an item by its code only. The full one adds who each client is and how to
 *   reach and pay them, each item's description, and its photos' folder. The personal columns
 *   exist only where `details` does: the small backup's data never holds a client's name, phone,
 *   email, payout handle, or payout note (`BackupData.details`, `payouts`), so no sheet of it can.
 * - **The same money as every screen.** A sold item's amounts are `soldItemMoney`'s, a client
 *   line's and a statement's are `@listora/consignment`'s, and take-home is `takeHome`'s.
 * - **Sheets that open anywhere.** Every sheet is the CSV the exports write (reports/csv.ts).
 */
import type { BackupFile } from '@listora/api-contract';
import {
  sortedLines,
  statementTotals,
  type ConsignmentLine,
  type ConsignmentLineBasis,
  type ConsignmentTerms,
  type PaidLine,
  type PaidStatement,
  type TakeHome,
} from '@listora/consignment';
import type { ClientUpdateCadence, ConsignmentReturnPolicy, ItemStatus } from '@listora/db';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';
import type { SoldItemMoney } from '@listora/sales';
import { assertNever } from '@listora/shared';

import { csvFile, dollars, integer, type CsvCell, type CsvNumber } from '../reports/csv.ts';
import type { SalesExportRow } from '../reports/repository.ts';
import { itemPhotoFolder, ownerLabel } from './photo-paths.ts';
import type {
  BackupClientDetails,
  BackupClientRow,
  BackupExpenseRow,
  BackupItemRow,
  BackupPickupRow,
} from './repository.ts';

export type BackupKind = 'small' | 'full';

/** How a statement was paid, in the seller's words: read for the full backup only. */
export interface BackupPayoutDetails {
  methodLabel: string | null;
  methodHandle: string | null;
  note: string | null;
}

/** A paid statement without how it was paid, which may name the client. */
export type BackupPaidStatement = Pick<
  PaidStatement,
  'id' | 'clientId' | 'month' | 'paidOn' | 'amountCents'
>;

/** A month of the seller's take-home. */
export interface BackupTakeHomeMonth {
  month: string;
  result: TakeHome;
}

/** The photos a full backup holds. */
export interface BackupPhotoSummary {
  /** Every photo of the items the seller still has. */
  total: number;
  /** How many of them the backup lists. */
  listed: number;
  /** How many each item has in the backup, by item id. */
  perItem: ReadonlyMap<string, number>;
}

/** Everything a backup is written from. */
export interface BackupData {
  /** The seller's day the backup is made on, their time zone, and their current month. */
  madeOn: string;
  timeZone: string;
  month: string;
  clients: readonly BackupClientRow[];
  pickups: readonly BackupPickupRow[];
  items: readonly BackupItemRow[];
  /** Every item sold on a sale that stands, oldest first. */
  sales: readonly SoldItemMoney<SalesExportRow>[];
  paidStatements: readonly BackupPaidStatement[];
  paidLines: readonly PaidLine[];
  openLines: readonly ConsignmentLine[];
  /** The deal's versions, the standard deal first. */
  terms: readonly ConsignmentTerms[];
  expenses: readonly BackupExpenseRow[];
  takeHome: readonly BackupTakeHomeMonth[];
  /**
   * The personal side, only in the full backup: each client's details by client id, how each
   * statement was paid by statement id, and the photos.
   */
  details: ReadonlyMap<string, BackupClientDetails> | null;
  payouts: ReadonlyMap<string, BackupPayoutDetails> | null;
  photos: BackupPhotoSummary | null;
  /** How many pages of the clients' signed agreements the backup holds; only the full one's. */
  agreementPages: number | null;
}

interface Sheet {
  name: string;
  /** What the file holds, for `Read me.txt`. */
  about: string;
  header: readonly string[];
  rows: readonly (readonly CsvCell[])[];
}

export const README_NAME = 'Read me.txt';

/** The zip's name: `Listora records 2026-12-13.zip`, `Listora full backup 2026-12-13.zip`. */
export function backupFileName(kind: BackupKind, madeOn: string): string {
  switch (kind) {
    case 'small':
      return `Listora records ${madeOn}.zip`;
    case 'full':
      return `Listora full backup ${madeOn}.zip`;
    default:
      return assertNever(kind);
  }
}

/** The backup's files, the note first, then the sheets in the order a reader opens them. */
export function backupFiles(kind: BackupKind, data: BackupData): BackupFile[] {
  const sheets = new Book(kind, data).sheets();
  return [
    { name: README_NAME, content: readMe(kind, data, sheets), rowCount: 0 },
    ...sheets.map((sheet) => ({
      name: sheet.name,
      content: csvFile(sheet.header, sheet.rows),
      rowCount: sheet.rows.length,
    })),
  ];
}

/** A column of a sheet: its title, and its cell for a row. */
interface ColumnSpec<Row> {
  title: string;
  cell: (row: Row) => CsvCell;
  /** True for a column only the full backup has. */
  personal: boolean;
}

function column<Row>(title: string, cell: (row: Row) => CsvCell): ColumnSpec<Row> {
  return { title, cell, personal: false };
}

/** A column only the full backup has: who a client is, how they were paid, an item's words. */
function fullOnly<Row>(title: string, cell: (row: Row) => CsvCell): ColumnSpec<Row> {
  return { title, cell, personal: true };
}

/** The sale line of each sold item, a paid statement's before one still open. */
function saleLines(
  paid: readonly ConsignmentLine[],
  open: readonly ConsignmentLine[],
): Map<string, ConsignmentLine> {
  const bySaleItem = new Map<string, ConsignmentLine>();
  for (const line of [...paid, ...open]) {
    if (line.kind !== 'sale' || line.saleItemId === null) continue;
    if (!bySaleItem.has(line.saleItemId)) bySaleItem.set(line.saleItemId, line);
  }
  return bySaleItem;
}

/** A client line with the statement it was paid on, if any. */
interface MoneyRow {
  line: ConsignmentLine;
  paid: BackupPaidStatement | undefined;
}

/** A statement, or what a client is owed now. */
interface StatementRow {
  clientId: string;
  month: string;
  status: string;
  lines: readonly ConsignmentLine[];
  paid: BackupPaidStatement | undefined;
}

/** The sheets of one backup. The personal columns are the `fullOnly` ones. */
class Book {
  readonly #kind: BackupKind;
  readonly #data: BackupData;
  readonly #clients: ReadonlyMap<string, BackupClientRow>;
  readonly #clientsByNumber: ReadonlyMap<number, BackupClientRow>;

  constructor(kind: BackupKind, data: BackupData) {
    this.#kind = kind;
    this.#data = data;
    this.#clients = new Map(data.clients.map((client) => [client.id, client]));
    this.#clientsByNumber = new Map(data.clients.map((client) => [client.number, client]));
  }

  sheets(): Sheet[] {
    return [
      this.#items(),
      this.#sales(),
      this.#clientMoney(),
      this.#statements(),
      this.#takeHome(),
      this.#expenses(),
      this.#clientList(),
      this.#pickups(),
      this.#deal(),
    ];
  }

  #items(): Sheet {
    const owner = (item: BackupItemRow) => ({
      ownership: item.ownership,
      clientNumber: this.#client(item.clientId)?.number ?? null,
    });
    const photoCount = (item: BackupItemRow) => this.#data.photos?.perItem.get(item.id) ?? 0;
    return this.#sheet(
      'Items.csv',
      'every item, with its code, where it stands, its price, and where it is listed and stored',
      this.#data.items,
      [
        column('Client', (item) =>
          item.ownership === 'unsorted' ? null : ownerLabel(owner(item)),
        ),
        this.#clientName((item) => item.clientId),
        column('Code', (item) => item.clientCode),
        column('Title', (item) => item.title),
        column('Brand', (item) => item.brand),
        column('Category', (item) => item.category),
        column('Size', (item) => item.sizeLabel),
        column('Condition', (item) => item.condition),
        column('Status', (item) => statusText(item.status)),
        column('Quantity', (item) => integer(item.quantity)),
        column('Listed on', (item) =>
          item.listedOn.map((marketplace) => MARKETPLACE_NAMES[marketplace]).join(', '),
        ),
        column('List price', (item) => dollars(item.listPriceCents)),
        column('Cost', (item) => dollars(item.costCents)),
        column('Added on', (item) => item.addedOn),
        column('Pickup day', (item) => item.pickedUpOn),
        column('Returned on', (item) => item.returnedOn),
        column('Bin', binText),
        fullOnly('Description', (item) => item.description),
        fullOnly('Photos', (item) =>
          photoCount(item) === 0 ? null : itemPhotoFolder({ ...item, ...owner(item) }),
        ),
      ],
    );
  }

  /**
   * Every sold item. A seller with clients gets the sales export's last columns: the profit
   * before the split, the client's share, and what she keeps. A client's item has no cost of
   * hers, so its cost is left empty, and its three amounts are its statement line's (the paid
   * statement's once it is paid), which `Client money.csv` lists too.
   */
  #sales(): Sheet {
    type Sold = SoldItemMoney<SalesExportRow>;
    const feesKnown = (sale: Sold) => sale.feeSource === 'actual';
    const lineOf = saleLines(this.#data.paidLines, this.#data.openLines);
    const line = (sale: Sold) => lineOf.get(sale.row.saleItemId);
    /** The seller's own item's profit, or a client line's amount; empty while not final. */
    const amount =
      (
        ofLine: (line: ConsignmentLine) => number | null,
        own: (profitCents: number) => number | null,
      ) =>
      (sale: Sold) => {
        const split = line(sale);
        if (split !== undefined) return split.basis === 'estimated' ? null : dollars(ofLine(split));
        return feesKnown(sale) && sale.row.costCents !== null
          ? dollars(own(sale.netProfitCents))
          : null;
      };
    const hasClients = this.#data.clients.length > 0;
    return this.#sheet(
      'Sales.csv',
      hasClients
        ? "every item sold, with its price, fees, shipping, the profit before the split, the client's share, and what you keep"
        : 'every item sold, with its price, fees, shipping, and profit',
      this.#data.sales,
      [
        column('Sold on', ({ row }) => row.soldOn),
        column('Marketplace', ({ row }) => MARKETPLACE_NAMES[row.marketplace]),
        column('Order number', ({ row }) => row.orderNumber),
        column('Client', ({ row }) => (row.ownership === 'unsorted' ? null : ownerLabel(row))),
        this.#clientName(({ row }) =>
          row.clientNumber === null
            ? null
            : (this.#clientsByNumber.get(row.clientNumber)?.id ?? null),
        ),
        column('Code', ({ row }) => row.clientCode),
        column('Title', ({ row }) => row.title),
        column('Sale price', ({ row }) => dollars(row.salePriceCents)),
        column('Shipping charged', (sale) => dollars(sale.revenueCents - sale.row.salePriceCents)),
        // Fees and profit stay empty unless the marketplace's own fees are known, as in Reports.
        column('Fees', (sale) => (feesKnown(sale) ? dollars(sale.feesCents) : null)),
        column('Fees from', saleFeesFrom),
        column('Shipping cost', (sale) => dollars(sale.shippingCents)),
        column('Cost of goods', (sale) =>
          line(sale) === undefined ? dollars(sale.row.costCents) : null,
        ),
        ...(hasClients
          ? [
              column(
                'Profit before the split',
                amount(
                  (split) => split.netCents,
                  (profit) => profit,
                ),
              ),
              column(
                'Client share',
                amount(
                  (split) => split.clientShareCents,
                  () => null,
                ),
              ),
              column(
                'You keep',
                amount(
                  (split) => split.sellerShareCents,
                  (profit) => profit,
                ),
              ),
            ]
          : [
              column(
                'Profit',
                amount(
                  (split) => split.netCents,
                  (profit) => profit,
                ),
              ),
            ]),
      ],
    );
  }

  /** Every client line, paid or not: a client's oldest first. */
  #clientMoney(): Sheet {
    const statements = new Map(
      this.#data.paidStatements.map((statement) => [statement.id, statement]),
    );
    const rows: MoneyRow[] = [
      ...this.#data.paidLines.map((line) => ({ line, paid: statements.get(line.statementId) })),
      ...this.#data.openLines.map((line) => ({ line, paid: undefined })),
    ];
    const order = new Map(sortedLines(rows.map(({ line }) => line)).map((line, at) => [line, at]));
    rows.sort(
      (a, b) =>
        this.#clientNumber(a.line.clientId) - this.#clientNumber(b.line.clientId) ||
        (order.get(a.line) ?? 0) - (order.get(b.line) ?? 0),
    );
    return this.#sheet(
      'Client money.csv',
      "each client item's sale and return: what came off, the client's share, and yours",
      rows,
      [
        column('Client', ({ line }) => this.#clientLabel(line.clientId)),
        this.#clientName(({ line }) => line.clientId),
        column('Code', ({ line }) => line.clientCode),
        column('Title', ({ line }) => line.title),
        column('What', ({ line }) => (line.kind === 'sale' ? 'Sale' : 'Return')),
        column('Day', ({ line }) => line.occurredOn),
        column('Marketplace', ({ line }) => MARKETPLACE_NAMES[line.marketplace]),
        column('Sale price', ({ line }) => dollars(line.salePriceCents)),
        column('Shipping charged', ({ line }) => dollars(line.shippingChargedCents)),
        column('Fees', ({ line }) => dollars(line.feesCents)),
        column('Shipping cost', ({ line }) => dollars(line.shippingCents)),
        column('Net', ({ line }) => dollars(line.netCents)),
        column('Client share %', ({ line }) => percent(line.clientShareBasisPoints)),
        column('Client share', ({ line }) => dollars(line.clientShareCents)),
        column('Your share', ({ line }) => dollars(line.sellerShareCents)),
        column('Fees from', ({ line }) => lineFeesFrom(line.basis)),
        column('Statement', ({ paid }) => paid?.month ?? null),
        column('Paid on', ({ paid }) => paid?.paidOn ?? null),
      ],
    );
  }

  /** Each paid statement, a client's oldest first, then what each client is owed now. */
  #statements(): Sheet {
    const linesOf = Map.groupBy(this.#data.paidLines, (line) => line.statementId);
    const openOf = Map.groupBy(this.#data.openLines, (line) => line.clientId);
    const paid: StatementRow[] = [...this.#data.paidStatements]
      .sort(
        (a, b) =>
          this.#clientNumber(a.clientId) - this.#clientNumber(b.clientId) ||
          a.month.localeCompare(b.month),
      )
      .map((statement) => ({
        clientId: statement.clientId,
        month: statement.month,
        status: 'Paid',
        lines: linesOf.get(statement.id) ?? [],
        paid: statement,
      }));
    const owed: StatementRow[] = this.#data.clients.flatMap((client) => {
      const lines = openOf.get(client.id) ?? [];
      return lines.length === 0
        ? []
        : [
            {
              clientId: client.id,
              month: this.#data.month,
              status: 'Not paid yet',
              lines,
              paid: undefined,
            },
          ];
    });
    const totals = (row: StatementRow) => statementTotals(row.lines, row.month);
    const payout = (row: StatementRow) =>
      row.paid === undefined ? undefined : this.#data.payouts?.get(row.paid.id);
    return this.#sheet(
      'Statements.csv',
      'each statement you marked paid, and what each client is owed now',
      [...paid, ...owed],
      [
        column('Client', (row) => this.#clientLabel(row.clientId)),
        this.#clientName((row) => row.clientId),
        column('Month', (row) => row.month),
        column('Status', (row) => row.status),
        column('Items', (row) => integer(totals(row).lineCount)),
        column('Items with estimated fees', (row) => integer(totals(row).estimatedCount)),
        column('Sale prices', (row) => dollars(totals(row).salePriceCents)),
        column('Fees and shipping', (row) => dollars(totals(row).deductionsCents)),
        column('Net', (row) => dollars(totals(row).netCents)),
        column('Client total', (row) => dollars(totals(row).clientTotalCents)),
        column('Your total', (row) => dollars(totals(row).sellerTotalCents)),
        column('Paid on', (row) => row.paid?.paidOn ?? null),
        column('Amount paid', (row) => dollars(row.paid?.amountCents ?? null)),
        fullOnly('Paid by', (row) => payout(row)?.methodLabel ?? null),
        fullOnly('Payout handle', (row) => payout(row)?.methodHandle ?? null),
        fullOnly('Note', (row) => payout(row)?.note ?? null),
      ],
    );
  }

  #takeHome(): Sheet {
    return this.#sheet(
      'Take-home.csv',
      'your take-home each month: your shares and your own profit, minus supplies',
      this.#data.takeHome,
      [
        column('Month', ({ month }) => month),
        column('Client items sold', ({ result }) => integer(result.clientItemsSold)),
        column('Your share', ({ result }) => dollars(result.sellerShareCents)),
        column("Clients' share", ({ result }) => dollars(result.clientShareCents)),
        column('Own items sold', ({ result }) => integer(result.ownItemsSold)),
        column('Own profit', ({ result }) => dollars(result.ownProfitCents)),
        column('Supplies', ({ result }) => dollars(result.suppliesCents)),
        column('Take-home', ({ result }) => dollars(result.takeHomeCents)),
        column('Final', ({ result }) => (result.estimated ? 'No, some fees are estimates' : 'Yes')),
      ],
    );
  }

  #expenses(): Sheet {
    return this.#sheet('Expenses.csv', 'every expense, supplies included', this.#data.expenses, [
      column('Date', (expense) => expense.incurredOn),
      column('Category', (expense) => expense.category),
      column('Description', (expense) => expense.description),
      column('Miles', (expense) => (expense.miles === null ? null : integer(expense.miles))),
      column('Amount', (expense) => dollars(expense.amountCents)),
    ]);
  }

  #clientList(): Sheet {
    const details = (client: BackupClientRow) => this.#data.details?.get(client.id);
    return this.#sheet(
      'Clients.csv',
      this.#kind === 'full'
        ? 'your clients: who they are, how to reach them, and how they are paid'
        : 'your clients by number, with their code letters',
      this.#data.clients,
      [
        column('Client', (client) => this.#clientLabel(client.id)),
        this.#clientName((client) => client.id),
        column('Code letters', (client) => client.codeLetters),
        column('Color', (client) => client.color),
        fullOnly('Phone', (client) => details(client)?.phone ?? null),
        fullOnly('Email', (client) => details(client)?.email ?? null),
        column('Updates', (client) => cadenceText(client.updateCadence)),
        fullOnly('Paid by', (client) => details(client)?.payoutLabel ?? null),
        fullOnly('Payout handle', (client) => details(client)?.payoutHandle ?? null),
        column('Items', (client) => integer(client.itemCount)),
      ],
    );
  }

  #pickups(): Sheet {
    return this.#sheet(
      'Pickups.csv',
      'each pickup day, and how many items came in it',
      this.#data.pickups,
      [
        column('Client', (pickup) => this.#clientLabel(pickup.clientId)),
        this.#clientName((pickup) => pickup.clientId),
        column('Pickup day', (pickup) => pickup.pickedUpOn),
        column('Items', (pickup) => integer(pickup.itemCount)),
      ],
    );
  }

  #deal(): Sheet {
    return this.#sheet(
      'Deal.csv',
      'the split you agreed with your clients, each version with the day it began',
      this.#data.terms,
      [
        column('In effect from', (terms) => terms.effectiveFrom ?? 'The start'),
        column('Client share %', (terms) => percent(terms.clientShareBasisPoints)),
        column('Higher share for items over', (terms) => dollars(terms.highValueThresholdCents)),
        column('Client share % over that', (terms) =>
          percent(terms.highValueClientShareBasisPoints),
        ),
        column('A return after payout', (terms) => returnText(terms.returnAfterPayout)),
      ],
    );
  }

  /** The client's name, a column of the full backup only. */
  #clientName<Row>(clientId: (row: Row) => string | null): ColumnSpec<Row> {
    return fullOnly('Client name', (row) => {
      const id = clientId(row);
      return id === null ? null : (this.#data.details?.get(id)?.name ?? null);
    });
  }

  #client(clientId: string | null): BackupClientRow | undefined {
    return clientId === null ? undefined : this.#clients.get(clientId);
  }

  #clientLabel(clientId: string): string | null {
    const client = this.#clients.get(clientId);
    return client === undefined ? null : `Client ${String(client.number)}`;
  }

  /** The client's number, to sort by; a client no longer there sorts last. */
  #clientNumber(clientId: string): number {
    return this.#clients.get(clientId)?.number ?? Number.MAX_SAFE_INTEGER;
  }

  /** A sheet of this backup: the columns it has, and each row's cells. */
  #sheet<Row>(
    name: string,
    about: string,
    rows: readonly Row[],
    columns: readonly ColumnSpec<Row>[],
  ): Sheet {
    const shown = columns.filter((spec) => this.#kind === 'full' || !spec.personal);
    return {
      name,
      about,
      header: shown.map((spec) => spec.title),
      rows: rows.map((row) => shown.map((spec) => spec.cell(row))),
    };
  }
}

function statusText(status: ItemStatus): string {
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

function binText(item: Pick<BackupItemRow, 'binCode' | 'binLabel'>): string | null {
  if (item.binCode === null) return null;
  return item.binLabel === null ? item.binCode : `${item.binCode} (${item.binLabel})`;
}

function saleFeesFrom(sale: SoldItemMoney<SalesExportRow>): string {
  switch (sale.feeSource) {
    case 'actual':
      return MARKETPLACE_NAMES[sale.row.marketplace];
    case 'estimated':
      return 'Estimate, not final';
    case 'none':
      return 'Not known';
    default:
      return assertNever(sale.feeSource);
  }
}

function lineFeesFrom(basis: ConsignmentLineBasis): string {
  switch (basis) {
    case 'marketplace':
      return 'The shop';
    case 'entered':
      return 'The payout you typed';
    case 'estimated':
      return 'Estimate, not final';
    default:
      return assertNever(basis);
  }
}

function cadenceText(cadence: ClientUpdateCadence): string {
  switch (cadence) {
    case 'weekly':
      return 'Weekly';
    case 'before_payday':
      return 'Before payday';
    default:
      return assertNever(cadence);
  }
}

function returnText(policy: ConsignmentReturnPolicy): string {
  switch (policy) {
    case 'deduct_from_next':
      return "Comes off the client's next payment";
    case 'seller_covers':
      return 'You cover it';
    default:
      return assertNever(policy);
  }
}

/** Basis points as a percentage: 4000 is `40`, 3750 is `37.5`. */
function percent(basisPoints: number): CsvNumber {
  return { csvNumber: String(basisPoints / 100) };
}

/** The note every backup opens with. Plain text with CRLF line ends, so Notepad reads it too. */
function readMe(kind: BackupKind, data: BackupData, sheets: readonly Sheet[]): string {
  const lines = [
    kind === 'full' ? 'Listora full backup' : 'Listora records',
    `Made on ${data.madeOn} (${data.timeZone}).`,
    '',
    ...(kind === 'full'
      ? [
          "This is the full backup. It holds your clients' names and contact details, so keep it",
          'locked and somewhere safe. It was locked with the password you chose. Listora does not',
          'know that password and cannot recover it: without it, this backup cannot be opened.',
        ]
      : [
          'This is the small backup, made to email. A client is named by number (Client 1) and an',
          "item by its code. It holds no client's name, phone number, or email address.",
        ]),
    '',
    'What is inside',
    ...sheets.map((sheet) => `- ${sheet.name}: ${sheet.about}.`),
    ...photoLines(data.photos),
    ...agreementLines(data.agreementPages),
    '',
    'Each .csv file opens as a sheet in Numbers, Excel, or Google Sheets. Amounts are in dollars.',
    'This backup is a copy to read when you cannot reach Listora. It cannot be loaded back in.',
  ];
  return `${lines.join('\r\n')}\r\n`;
}

/** The clients' signed agreements, named only where there are any. */
function agreementLines(pages: number | null): string[] {
  if (pages === null || pages === 0) return [];
  const count = pages === 1 ? '1 page' : `${pages.toLocaleString('en-US')} pages`;
  return [`- Agreements: ${count} of your clients' signed agreements, one folder per client.`];
}

function photoLines(photos: BackupPhotoSummary | null): string[] {
  if (photos === null) return [];
  const count = photos.listed === 1 ? '1 photo' : `${photos.listed.toLocaleString('en-US')} photos`;
  return [
    `- Photos: ${count} of the items you still have, one folder per item. Each item's row in`,
    '  Items.csv names its folder.',
    ...(photos.total > photos.listed
      ? [
          `  You have ${photos.total.toLocaleString('en-US')} photos, more than one backup holds: the newest items' photos`,
          '  are not in this one.',
        ]
      : []),
  ];
}
