import type {
  ConsignmentTermsCreate,
  FieldError,
  Payday,
  SaleSplit,
  StatementPayment,
  StatementPayoutCorrection,
  SuppliesLog,
} from '@listora/api-contract';
import {
  correctPayout,
  deletePaidStatement,
  deleteSitePayout,
  deleteTerms,
  findKeptSitePayout,
  insertTerms,
  linesThrough,
  loadMonthLines,
  loadOpenLines,
  loadOwnSales,
  loadPaidLines,
  loadPaidStatements,
  loadSaleLines,
  loadTerms,
  lockClientSoldItems,
  lockSaleItems,
  MAX_TERMS_VERSIONS,
  monthFirstDay,
  monthLastDay,
  openMonths,
  payBlocker,
  payStatement,
  restockPace,
  saveSitePayout,
  statementStatus,
  statementTotals,
  takeHome,
  termsOn,
  termsTimeline,
  type ConsignmentLine,
  type KeptSitePayout,
  type NewTerms,
  type PaidLine,
  type PaidStatement,
  type SaleLines,
} from '@listora/consignment';
import { inTransaction, type DbExecutor, type SaleStatus } from '@listora/db';
import { STANDING_SALE_STATUSES } from '@listora/sales';
import type { FastifyInstance } from 'fastify';

import { findClient, listClientRows, lockClient } from '../clients/repository.ts';
import { itemClientView } from '../clients/views.ts';
import { contractRoute } from '../contract/routes.ts';
import { isPgError, PG_ERROR } from '../db-errors.ts';
import { ApiError, notFound, validationFailed } from '../errors.ts';
import { categorySpendRows } from '../expenses/repository.ts';
import { SUPPLIES_CATEGORY } from '../expenses/values.ts';
import { expenseView } from '../expenses/views.ts';
import type { ApiRouteContext } from '../features.ts';
import type { Tenant } from '../tenancy.ts';
import {
  amountErrors,
  checkMonth,
  dollars,
  monthName,
  payBlockerMessage,
  sellerDay,
} from './checks.ts';
import {
  lineView,
  statementSummaryView,
  statementView,
  takeHomeView,
  termsView,
  usd,
  type StatementParts,
} from './views.ts';

/**
 * Consignment money (docs/features/consignment.md): the deal's terms (`listConsignmentTerms`,
 * `createConsignmentTerms`, `deleteConsignmentTerms`), a sale's split (`getSaleSplit`) and the
 * payout the site showed for it (`setSaleSitePayout`, `clearSaleSitePayout`), a client's
 * statements (`listClientStatements`, `getClientStatement`), marking one paid and undoing it
 * (`payClientStatement`, `undoClientStatementPayout`), `getPayday`, `getTakeHome`, and
 * `getSuppliesLog`. The rules are `@listora/consignment`'s; nothing here moves money or reaches
 * a marketplace.
 */
export function registerConsignmentRoutes(app: FastifyInstance, deps: ApiRouteContext): void {
  contractRoute(app, deps, 'listConsignmentTerms', async ({ tenant, db, query }) => {
    const day = sellerDay(query.timeZone, deps.now());
    const versions = await loadTerms(db, tenant.accountId);
    const inEffect = termsOn(versions, day.today);
    return {
      status: 200,
      body: { data: termsTimeline(versions).map((terms) => termsView(terms, inEffect)) },
    };
  });

  contractRoute(app, deps, 'createConsignmentTerms', async ({ tenant, db, query, body }) =>
    inTransaction(db, async (trx) => {
      const day = sellerDay(query.timeZone, deps.now());
      const values = checkedTerms(body);
      const versions = await loadTerms(trx, tenant.accountId);
      if (versions.length >= MAX_TERMS_VERSIONS) {
        throw validationFailed(
          [],
          `You have ${String(MAX_TERMS_VERSIONS)} versions of the deal, the most an account can have. Delete one first.`,
        );
      }
      const created = await insertTerms(trx, tenant.accountId, values).catch((error: unknown) => {
        if (
          isPgError(
            error,
            PG_ERROR.uniqueViolation,
            'consignment_terms_account_id_effective_from_key',
          )
        ) {
          throw new ApiError(
            'already_exists',
            'The deal already has a version from that day. Delete it first, or pick another day.',
            { cause: error },
          );
        }
        throw error;
      });
      return {
        status: 201,
        body: termsView(created, termsOn([...versions, created], day.today)),
      };
    }),
  );

  contractRoute(app, deps, 'deleteConsignmentTerms', async ({ tenant, db, params }) => {
    if (!(await deleteTerms(db, tenant.accountId, params.termsId))) throw notFound('Terms');
    return { status: 204 };
  });

  contractRoute(app, deps, 'getSaleSplit', async ({ tenant, db, params, query }) => {
    const day = sellerDay(query.timeZone, deps.now());
    return {
      status: 200,
      body: saleSplitView(
        params.saleId,
        await loadSaleSplit(db, tenant, params.saleId, day.timeZone),
      ),
    };
  });

  contractRoute(app, deps, 'setSaleSitePayout', async ({ tenant, db, params, query, body }) =>
    inTransaction(db, async (trx) => {
      const day = sellerDay(query.timeZone, deps.now());
      // The items' locks, as marking a statement paid takes them: a line is never frozen with
      // one payout while another is being typed.
      await lockSaleItems(trx, tenant.accountId, params.saleId);
      const split = await loadSaleSplit(trx, tenant, params.saleId, day.timeZone);
      const refusal = sitePayoutRefusal(split);
      if (refusal !== null) throw new ApiError('invalid_state_transition', refusal);
      const errors = amountErrors(body.payout, 'payout');
      const buyerPaid =
        split.rows.reduce((total, row) => total + row.salePriceCents, 0) +
        (split.rows[0]?.shippingChargedCents ?? 0);
      if (body.payout.amountCents > buyerPaid) {
        errors.push({
          field: 'payout.amountCents',
          message: `must be at most ${dollars(buyerPaid)}, what the buyer paid`,
        });
      }
      if (errors.length > 0) throw validationFailed(errors);
      await saveSitePayout(trx, tenant.accountId, params.saleId, {
        payoutCents: body.payout.amountCents,
        buyerPaidCents: buyerPaid,
      });
      return {
        status: 200,
        body: saleSplitView(
          params.saleId,
          await loadSaleSplit(trx, tenant, params.saleId, day.timeZone),
        ),
      };
    }),
  );

  contractRoute(app, deps, 'clearSaleSitePayout', async ({ tenant, db, params }) =>
    inTransaction(db, async (trx) => {
      await lockSaleItems(trx, tenant.accountId, params.saleId);
      // Only the sale's rows matter here, so any zone will do.
      const split = await loadSaleSplit(trx, tenant, params.saleId, 'UTC');
      if (split.paid.length > 0) throw new ApiError('invalid_state_transition', PAID_SALE);
      await deleteSitePayout(trx, tenant.accountId, params.saleId);
      return { status: 204 };
    }),
  );

  contractRoute(app, deps, 'listClientStatements', async ({ tenant, db, params, query }) => {
    const day = sellerDay(query.timeZone, deps.now());
    const client = await findClient(db, tenant, params.clientId);
    if (!client) throw notFound('Client');
    const [books, paidLines] = await Promise.all([
      loadBooks(db, tenant, day.timeZone, client.id),
      loadPaidLines(db, tenant.accountId, { clientId: client.id }),
    ]);
    const linesOf = Map.groupBy(paidLines, (line) => line.statementId);
    const statements: StatementParts[] = [
      ...openMonths({
        paidMonths: books.paid.map((paid) => paid.month),
        unpaidLines: books.open,
        currentMonth: day.month,
      }).map((month) => openParts(client.id, month, books.open)),
      ...books.paid.map((paid) => paidParts(paid, linesOf.get(paid.id) ?? [])),
    ];
    return {
      status: 200,
      body: {
        data: statements.sort((a, b) => b.month.localeCompare(a.month)).map(statementSummaryView),
      },
    };
  });

  contractRoute(app, deps, 'getClientStatement', async ({ tenant, db, params, query }) => {
    const day = sellerDay(query.timeZone, deps.now());
    const client = await findClient(db, tenant, params.clientId);
    if (!client) throw notFound('Client');
    checkMonth(params.month, day.month);
    const books = await loadBooks(db, tenant, day.timeZone, client.id);
    const parts = await statementParts(db, tenant, client.id, params.month, books);
    return { status: 200, body: statementView(client, parts) };
  });

  contractRoute(app, deps, 'payClientStatement', async ({ tenant, db, params, body }) =>
    inTransaction(db, async (trx) => {
      const day = sellerDay(body.timeZone, deps.now());
      // The client's row, then its sold items in id order, as every change of an item's owner
      // takes them: no item changes hands, and no typed payout changes, while lines freeze.
      const client = await lockClient(trx, tenant, params.clientId);
      if (!client) throw notFound('Client');
      checkMonth(params.month, day.month);
      const payment = checkedPayment(body, day.today);
      await lockClientSoldItems(trx, tenant.accountId, client.id);

      const books = await loadBooks(trx, tenant, day.timeZone, client.id);
      const status = statementStatus(
        books.paid.map((paid) => paid.month),
        params.month,
      );
      const name = `Client ${String(client.number)}'s statement for ${monthName(params.month)}`;
      if (status.status === 'paid') {
        throw new ApiError('already_exists', `${name} is already marked paid.`);
      }
      if (status.status === 'settled') {
        throw new ApiError(
          'invalid_state_transition',
          `${name} was settled with the payout for ${monthName(status.settledByMonth)}.`,
        );
      }
      const lines = linesThrough(books.open, params.month);
      const totals = statementTotals(lines, params.month);
      const blocker = payBlocker(totals);
      if (blocker !== null) {
        throw new ApiError('invalid_state_transition', payBlockerMessage(blocker, totals));
      }
      if (totals.clientTotalCents !== body.expectedTotal.amountCents) {
        throw new ApiError(
          'version_conflict',
          `This statement changed since you opened it: it now comes to ${dollars(totals.clientTotalCents)}. Check it, then mark it paid.`,
        );
      }
      const paid = await payStatement(trx, tenant.accountId, {
        clientId: client.id,
        month: params.month,
        timeZone: day.timeZone,
        lines,
        paidOn: payment.paidOn,
        methodLabel: client.payout_label,
        methodHandle: client.payout_handle,
        note: payment.note,
      });
      const frozen = await loadPaidLines(trx, tenant.accountId, { statementIds: [paid.id] });
      return { status: 201, body: statementView(client, paidParts(paid, frozen)) };
    }),
  );

  contractRoute(app, deps, 'undoClientStatementPayout', async ({ tenant, db, params }) =>
    inTransaction(db, async (trx) => {
      const client = await lockClient(trx, tenant, params.clientId);
      if (!client) throw notFound('Client');
      const paid = await loadPaidStatements(trx, tenant.accountId, { clientId: client.id });
      const statement = paid.find((candidate) => candidate.month === params.month);
      if (!statement) throw notFound('A paid statement for that month');
      // A later statement may hold the return of a sale this one paid; it goes first.
      const latest = paid.at(-1);
      if (latest !== undefined && latest.id !== statement.id) {
        throw new ApiError(
          'invalid_state_transition',
          `Undo the payout for ${monthName(latest.month)} first: only a client's latest paid statement can be undone.`,
        );
      }
      await deletePaidStatement(trx, tenant.accountId, statement.id);
      return { status: 204 };
    }),
  );

  contractRoute(app, deps, 'correctClientStatementPayout', async ({ tenant, db, params, body }) =>
    inTransaction(db, async (trx) => {
      const day = sellerDay(body.timeZone, deps.now());
      const client = await lockClient(trx, tenant, params.clientId);
      if (!client) throw notFound('Client');
      const paid = await loadPaidStatements(trx, tenant.accountId, { clientId: client.id });
      const statement = paid.find((candidate) => candidate.month === params.month);
      if (!statement) throw notFound('A paid statement for that month');
      // The amount, the method, and the lines stay as they were paid: only the day and the note.
      await correctPayout(
        trx,
        tenant.accountId,
        statement.id,
        checkedPayoutCorrection(body, day.today),
      );
      const corrected = (
        await loadPaidStatements(trx, tenant.accountId, { clientId: client.id })
      ).find((candidate) => candidate.id === statement.id);
      if (!corrected) throw notFound('A paid statement for that month');
      const frozen = await loadPaidLines(trx, tenant.accountId, { statementIds: [statement.id] });
      return { status: 200, body: statementView(client, paidParts(corrected, frozen)) };
    }),
  );

  contractRoute(app, deps, 'getPayday', async ({ tenant, db, query }) => {
    const day = sellerDay(query.timeZone, deps.now());
    checkMonth(query.month, day.month);
    const [clients, paid, open] = await Promise.all([
      listClientRows(db, tenant),
      loadPaidStatements(db, tenant.accountId),
      loadOpenLines(db, tenant.accountId, day.timeZone),
    ]);
    const paidThisMonth = paid.filter((statement) => statement.month === query.month);
    const paidLines = Map.groupBy(
      await loadPaidLines(db, tenant.accountId, {
        statementIds: paidThisMonth.map((statement) => statement.id),
      }),
      (line) => line.statementId,
    );
    const paidOf = Map.groupBy(paid, (statement) => statement.clientId);
    const openOf = Map.groupBy(open, (line) => line.clientId);

    let owedCents = 0;
    let estimatedCount = 0;
    const rows = clients.map((client) => {
      const own = paidOf.get(client.id) ?? [];
      const status = statementStatus(
        own.map((statement) => statement.month),
        query.month,
      );
      let parts: StatementParts;
      if (status.status === 'open') {
        parts = openParts(client.id, query.month, openOf.get(client.id) ?? []);
        const totals = statementTotals(parts.lines, query.month);
        owedCents += Math.max(0, totals.clientTotalCents);
        estimatedCount += totals.estimatedCount;
      } else {
        const statement = own.find((candidate) => candidate.month === query.month);
        parts =
          statement === undefined
            ? { clientId: client.id, month: query.month, status, lines: [] }
            : paidParts(statement, paidLines.get(statement.id) ?? []);
      }
      return {
        client: itemClientView(client),
        ...(client.payout_label === null
          ? {}
          : {
              payoutMethod: {
                label: client.payout_label,
                ...(client.payout_handle === null ? {} : { handle: client.payout_handle }),
              },
            }),
        statement: statementSummaryView(parts),
      };
    });
    const body: Payday = {
      month: query.month,
      clients: rows,
      owedTotal: usd(owedCents),
      paidTotal: usd(paidThisMonth.reduce((total, statement) => total + statement.amountCents, 0)),
      estimatedCount,
    };
    return { status: 200, body };
  });

  contractRoute(app, deps, 'getTakeHome', async ({ tenant, db, query }) => {
    const day = sellerDay(query.timeZone, deps.now());
    checkMonth(query.month, day.month);
    const [lines, ownSales, supplies] = await Promise.all([
      loadMonthLines(db, tenant.accountId, day.timeZone, query.month),
      loadOwnSales(db, tenant.accountId, day.timeZone, query.month),
      categorySpendRows(db, tenant, {
        category: SUPPLIES_CATEGORY,
        from: monthFirstDay(query.month),
        to: monthLastDay(query.month),
      }),
    ]);
    return {
      status: 200,
      body: takeHomeView(
        query.month,
        takeHome({
          lines,
          ownSales,
          suppliesCents: supplies.reduce((total, row) => total + (row.amount_cents ?? 0), 0),
        }),
      ),
    };
  });

  contractRoute(app, deps, 'getSuppliesLog', async ({ tenant, db, query }) => {
    checkMonth(query.month);
    const from = monthFirstDay(query.month);
    const to = monthLastDay(query.month);
    // The year up to the month's end, for how often supplies are bought.
    const year = await categorySpendRows(db, tenant, {
      category: SUPPLIES_CATEGORY,
      from: dayAfterOneYearBefore(to),
      to,
    });
    const entries = year.filter((row) => row.incurred_on >= from);
    const pace = restockPace(year.map((row) => row.incurred_on));
    const body: SuppliesLog = {
      month: query.month,
      category: SUPPLIES_CATEGORY,
      entries: entries.map(expenseView),
      total: usd(entries.reduce((total, row) => total + (row.amount_cents ?? 0), 0)),
      restockDays: new Set(entries.map((row) => row.incurred_on)).size,
      ...(pace.lastRestockedOn === null ? {} : { lastRestockedOn: pace.lastRestockedOn }),
      ...(pace.averageDaysBetween === null
        ? {}
        : { averageDaysBetweenRestocks: pace.averageDaysBetween }),
    };
    return { status: 200, body };
  });
}

const PAID_SALE =
  'This sale is on a statement you already marked paid. Undo that payout to change it.';

/** The new version as stored, or `422` naming every field that can't be saved. */
function checkedTerms(body: ConsignmentTermsCreate): NewTerms {
  const errors: FieldError[] = [];
  const year = Number(body.effectiveFrom.slice(0, 4));
  if (!(year >= 2000 && year <= 2100)) {
    errors.push({ field: 'effectiveFrom', message: 'must be a day from 2000 to 2100' });
  }
  errors.push(...amountErrors(body.highValueThreshold, 'highValueThreshold'));
  if (errors.length > 0) throw validationFailed(errors);
  return {
    effectiveFrom: body.effectiveFrom,
    clientShareBasisPoints: body.clientShareBasisPoints,
    highValueThresholdCents: body.highValueThreshold.amountCents,
    highValueClientShareBasisPoints: body.highValueClientShareBasisPoints,
    returnAfterPayout: body.returnAfterPayout ?? 'deduct_from_next',
  };
}

/** The payout's day and note, or `422`: a day from 2000 on, never after the seller's today. */
function checkedPayment(
  body: StatementPayment,
  today: string,
): { paidOn: string; note: string | null } {
  const errors: FieldError[] = [];
  if (body.paidOn < '2000-01-01') {
    errors.push({ field: 'paidOn', message: 'must be a day from 2000 on' });
  } else if (body.paidOn > today) {
    errors.push({ field: 'paidOn', message: 'must not be after today' });
  }
  if (errors.length > 0) throw validationFailed(errors);
  const note = body.note?.trim().replace(/\s+/g, ' ');
  return { paidOn: body.paidOn, note: note === undefined || note === '' ? null : note };
}

/** A paid statement's corrected day and note, or `422`: the same rules as marking it paid. */
function checkedPayoutCorrection(
  body: StatementPayoutCorrection,
  today: string,
): { paidOn?: string; note?: string | null } {
  if (body.paidOn !== undefined) {
    if (body.paidOn < '2000-01-01') {
      throw validationFailed([{ field: 'paidOn', message: 'must be a day from 2000 on' }]);
    }
    if (body.paidOn > today) {
      throw validationFailed([{ field: 'paidOn', message: 'must not be after today' }]);
    }
  }
  const note = body.note?.trim().replace(/\s+/g, ' ');
  return {
    ...(body.paidOn === undefined ? {} : { paidOn: body.paidOn }),
    ...(note === undefined ? {} : { note: note === '' ? null : note }),
  };
}

/** One sale's lines with the payout typed for it and the statements its paid lines are on. */
interface LoadedSaleSplit extends SaleLines {
  sitePayout: KeptSitePayout | undefined;
  statements: Map<string, PaidStatement>;
}

/** The sale's split, or `404` for a sale the account does not have. */
async function loadSaleSplit(
  db: DbExecutor,
  tenant: Tenant,
  saleId: string,
  timeZone: string,
): Promise<LoadedSaleSplit> {
  const [lines, sitePayout, statements] = await Promise.all([
    loadSaleLines(db, tenant.accountId, timeZone, saleId),
    findKeptSitePayout(db, tenant.accountId, saleId),
    loadPaidStatements(db, tenant.accountId),
  ]);
  if (lines.rows.length === 0) throw notFound('Sale');
  return {
    ...lines,
    sitePayout,
    statements: new Map(statements.map((statement) => [statement.id, statement])),
  };
}

/** Why the sale takes no typed payout now, in a sentence for the seller; null when it does. */
function sitePayoutRefusal(split: LoadedSaleSplit): string | null {
  if (!split.rows.some((row) => row.clientId !== null)) {
    return "None of this sale's items is a client's, so there is no split to settle.";
  }
  const status = split.rows[0]?.status;
  if (status === undefined || !(STANDING_SALE_STATUSES as readonly SaleStatus[]).includes(status)) {
    return 'This sale was canceled or returned, so it has no split.';
  }
  if (split.paid.length > 0) return PAID_SALE;
  if (split.marketplaceFees) {
    return "The marketplace reported this sale's fees itself, so its split is already final.";
  }
  return null;
}

function saleSplitView(saleId: string, split: LoadedSaleSplit): SaleSplit {
  const paid = split.paid.map((line) => {
    const statement = split.statements.get(line.statementId);
    return lineView(line, statement === undefined ? {} : { paidWith: statement });
  });
  const open = split.open.map((line) => lineView(line));
  return {
    saleId,
    // What sold, then what came back.
    lines: [...paid, ...open].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'sale' ? -1 : 1)),
    ...(split.sitePayout === undefined
      ? {}
      : {
          sitePayout: usd(split.sitePayout.payoutCents),
          // Said only when it is so, so a sale whose payout she typed reads as it always did.
          ...(split.sitePayout.fromCorrectedFees ? { sitePayoutFromCorrection: true } : {}),
        }),
    sitePayoutNeeded: split.open.some((line) => line.basis === 'estimated'),
    sitePayoutAllowed: sitePayoutRefusal(split) === null,
  };
}

/** A client's (or every client's) paid statements and unpaid lines. */
interface Books {
  paid: PaidStatement[];
  open: ConsignmentLine[];
}

async function loadBooks(
  db: DbExecutor,
  tenant: Tenant,
  timeZone: string,
  clientId: string,
): Promise<Books> {
  const [paid, open] = await Promise.all([
    loadPaidStatements(db, tenant.accountId, { clientId }),
    loadOpenLines(db, tenant.accountId, timeZone, { clientId }),
  ]);
  return { paid, open };
}

function openParts(
  clientId: string,
  month: string,
  unpaid: readonly ConsignmentLine[],
): StatementParts {
  return { clientId, month, status: { status: 'open' }, lines: linesThrough(unpaid, month) };
}

function paidParts(paid: PaidStatement, lines: readonly PaidLine[]): StatementParts {
  return { clientId: paid.clientId, month: paid.month, status: { status: 'paid' }, lines, paid };
}

/** A client's month: its frozen lines when paid, its unpaid lines when open, none when settled. */
async function statementParts(
  db: DbExecutor,
  tenant: Tenant,
  clientId: string,
  month: string,
  books: Books,
): Promise<StatementParts> {
  const status = statementStatus(
    books.paid.map((paid) => paid.month),
    month,
  );
  if (status.status === 'open') return openParts(clientId, month, books.open);
  const paid = books.paid.find((candidate) => candidate.month === month);
  if (paid === undefined) return { clientId, month, status, lines: [] };
  return paidParts(paid, await loadPaidLines(db, tenant.accountId, { statementIds: [paid.id] }));
}

/** The day after the same day a year earlier: the first day of the year ending on `day`. */
function dayAfterOneYearBefore(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCFullYear(date.getUTCFullYear() - 1);
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0, 10);
}
