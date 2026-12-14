/** The contract's views of consignment money (docs/features/consignment.md). */
import type {
  ClientStatement,
  ClientStatementSummary,
  ConsignmentLine as LineView,
  ConsignmentTerms as TermsView,
  Money,
  StatementPayout,
  StatementTotals as TotalsView,
  TakeHome as TakeHomeView,
} from '@listora/api-contract';
import {
  isCarriedOver,
  payBlocker,
  statementTotals,
  type ConsignmentLine,
  type ConsignmentTerms,
  type PaidStatement,
  type StatementStatus,
  type StatementTotals,
  type TakeHome,
} from '@listora/consignment';

import type { ClientRow } from '../clients/repository.ts';
import { itemClientView } from '../clients/views.ts';
import { payBlockerMessage } from './checks.ts';

export function usd(amountCents: number): Money {
  return { amountCents, currency: 'USD' };
}

export function termsView(terms: ConsignmentTerms, inEffect: ConsignmentTerms): TermsView {
  return {
    ...(terms.id === null ? {} : { id: terms.id }),
    ...(terms.effectiveFrom === null ? {} : { effectiveFrom: terms.effectiveFrom }),
    standard: terms.id === null,
    inEffect: terms.id === inEffect.id,
    clientShareBasisPoints: terms.clientShareBasisPoints,
    highValueThreshold: usd(terms.highValueThresholdCents),
    highValueClientShareBasisPoints: terms.highValueClientShareBasisPoints,
    returnAfterPayout: terms.returnAfterPayout,
  };
}

/**
 * A line as the contract shows it. `month` is the statement it is shown on, for `carriedOver`;
 * `paidWith` is the paid statement it is frozen on.
 */
export function lineView(
  line: ConsignmentLine,
  on: { month?: string; paidWith?: Pick<PaidStatement, 'month' | 'paidOn'> } = {},
): LineView {
  return {
    kind: line.kind,
    clientId: line.clientId,
    ...(line.saleId === null ? {} : { saleId: line.saleId }),
    ...(line.itemId === null ? {} : { itemId: line.itemId }),
    occurredOn: line.occurredOn,
    marketplace: line.marketplace,
    ...(line.clientCode === null ? {} : { clientCode: line.clientCode }),
    ...(line.title === null || line.title === '' ? {} : { title: line.title }),
    salePrice: usd(line.salePriceCents),
    shippingCharged: usd(line.shippingChargedCents),
    fees: usd(line.feesCents),
    shipping: usd(line.shippingCents),
    net: usd(line.netCents),
    clientShareBasisPoints: line.clientShareBasisPoints,
    clientShare: usd(line.clientShareCents),
    sellerShare: usd(line.sellerShareCents),
    basis: line.basis,
    ...(on.month === undefined ? {} : { carriedOver: isCarriedOver(line, on.month) }),
    ...(on.paidWith === undefined
      ? {}
      : { paidWith: { month: on.paidWith.month, paidOn: on.paidWith.paidOn } }),
  };
}

function totalsView(totals: StatementTotals): TotalsView {
  return {
    lineCount: totals.lineCount,
    estimatedCount: totals.estimatedCount,
    salePrice: usd(totals.salePriceCents),
    deductions: usd(totals.deductionsCents),
    net: usd(totals.netCents),
    clientTotal: usd(totals.clientTotalCents),
    sellerTotal: usd(totals.sellerTotalCents),
    carriedClientTotal: usd(totals.carriedClientTotalCents),
  };
}

function payoutView(paid: PaidStatement): StatementPayout {
  return {
    paidOn: paid.paidOn,
    amount: usd(paid.amountCents),
    ...(paid.methodLabel === null
      ? {}
      : {
          method: {
            label: paid.methodLabel,
            ...(paid.methodHandle === null ? {} : { handle: paid.methodHandle }),
          },
        }),
    ...(paid.note === null ? {} : { note: paid.note }),
    markedAt: paid.markedAt.toISOString(),
  };
}

/** A client's month as the routes assemble it: its status and the lines it holds. */
export interface StatementParts {
  clientId: string;
  month: string;
  status: StatementStatus;
  /** A paid statement's frozen lines, an open one's unpaid lines through the month. */
  lines: readonly ConsignmentLine[];
  /** The payout, for a paid statement. */
  paid?: PaidStatement;
}

/** What a statement and its summary both say. */
function statementHead(parts: StatementParts) {
  const totals = statementTotals(parts.lines, parts.month);
  const blocker = parts.status.status === 'open' ? payBlocker(totals) : null;
  return {
    month: parts.month,
    status: parts.status.status,
    totals: totalsView(totals),
    ...(blocker === null
      ? {}
      : { payBlocker: blocker, payBlockerMessage: payBlockerMessage(blocker, totals) }),
    ...(parts.status.status === 'settled' ? { settledByMonth: parts.status.settledByMonth } : {}),
    ...(parts.paid === undefined ? {} : { payout: payoutView(parts.paid) }),
  };
}

export function statementSummaryView(parts: StatementParts): ClientStatementSummary {
  return { clientId: parts.clientId, ...statementHead(parts) };
}

export function statementView(client: ClientRow, parts: StatementParts): ClientStatement {
  return {
    client: itemClientView(client),
    ...statementHead(parts),
    lines: parts.lines.map((line) =>
      lineView(line, {
        month: parts.month,
        ...(parts.paid === undefined ? {} : { paidWith: parts.paid }),
      }),
    ),
  };
}

export function takeHomeView(month: string, result: TakeHome): TakeHomeView {
  return {
    month,
    clientItemsSold: result.clientItemsSold,
    sellerShare: usd(result.sellerShareCents),
    clientShare: usd(result.clientShareCents),
    ownItemsSold: result.ownItemsSold,
    ownProfit: usd(result.ownProfitCents),
    supplies: usd(result.suppliesCents),
    takeHome: usd(result.takeHomeCents),
    estimated: result.estimated,
  };
}
