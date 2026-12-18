// How consignment money reads on the web, word for word as on the iPad (`ConsignmentFeature`:
// `StatementWording.swift`, `ConsignmentFormatting.swift`). Every amount and every reason is the
// server's: nothing here adds, subtracts, or negates an amount, and nothing counts days.
import type { components } from '@listora/api-contract/types';

import type { StatusDisplay } from '../../design/index.ts';
import { monthNameOf, shortDayText, yearOf } from './month.ts';

type Schemas = components['schemas'];
export type ConsignmentLine = Schemas['ConsignmentLine'];
export type ClientStatement = Schemas['ClientStatement'];
export type StatementSummary = Schemas['ClientStatementSummary'];
export type StatementPayout = Schemas['StatementPayout'];
export type ItemClient = Schemas['ItemClient'];
export type PayoutMethod = Schemas['ClientPayoutMethod'];
export type SuppliesLog = Schemas['SuppliesLog'];
export type Money = Schemas['Money'];

/** "40%" for 4000 basis points, "37.5%" for 3750. A rate is no amount of money. */
export function rateText(basisPoints: number): string {
  const whole = Math.trunc(basisPoints / 100);
  const hundredths = basisPoints % 100;
  if (hundredths === 0) return `${String(whole)}%`;
  return `${String(whole)}.${String(hundredths).padStart(2, '0').replace(/0$/, '')}%`;
}

const MARKETPLACES: Readonly<Record<string, string>> = {
  ebay: 'eBay',
  depop: 'Depop',
  poshmark: 'Poshmark',
  mercari: 'Mercari',
  vinted: 'Vinted',
};

/** The marketplace's own spelling; an id this build does not know shows as sent. */
export function marketplaceName(id: string): string {
  return Object.hasOwn(MARKETPLACES, id) ? (MARKETPLACES[id] ?? id) : id;
}

/** "1 item", "3 items". */
export function itemsText(count: number): string {
  return count === 1 ? '1 item' : `${String(count)} items`;
}

/** "Client 1", as the seller tells clients apart. */
export function clientLabel(client: { readonly number: number }): string {
  return `Client ${String(client.number)}`;
}

/** "Client 1 - Jane Roe - JR", the head of the client's own pages. */
export function clientHeading(client: ItemClient): string {
  return `${clientLabel(client)} - ${client.name} - ${client.codeLetters}`;
}

/** "Venmo @jane", or just "Venmo". */
export function payoutMethodText(method: PayoutMethod | undefined): string | undefined {
  if (method === undefined) return undefined;
  return [method.label, method.handle]
    .filter((part) => part !== undefined && part !== '')
    .join(' ');
}

/** What a statement and its summary both say about where the statement stands. */
interface StatementState {
  readonly month: string;
  readonly status: string;
  readonly totals: Schemas['StatementTotals'];
  readonly payBlocker?: string;
  readonly settledByMonth?: string;
  readonly payout?: StatementPayout;
}

/**
 * The few words that say where a statement stands; the amounts and the reason it can't be paid
 * are the server's. "Paid Dec 5" once marked paid (the seller confirmed it, so it may look
 * done); "Settled in December" when a later payout covered it; for an open one "Owed",
 * "2 estimated" while lines wait for their site's payout, or "Nothing owed".
 */
export function standing(statement: StatementState): StatusDisplay {
  switch (statement.status) {
    case 'paid': {
      const paidOn = statement.payout?.paidOn;
      return {
        label:
          paidOn === undefined ? 'Paid' : `Paid ${shortDayText(paidOn, yearOf(statement.month))}`,
        tone: 'success',
      };
    }
    case 'settled':
      return {
        label:
          statement.settledByMonth === undefined
            ? 'Settled'
            : `Settled in ${monthNameOf(statement.settledByMonth)}`,
        tone: 'neutral',
      };
    case 'open':
      switch (statement.payBlocker) {
        case undefined:
          return { label: 'Owed', tone: 'action_needed' };
        case 'estimated_lines':
          return {
            label: `${String(statement.totals.estimatedCount)} estimated`,
            tone: 'action_needed',
          };
        case 'no_lines':
        case 'nothing_owed':
          return { label: 'Nothing owed', tone: 'neutral' };
        default:
          // A reason this build does not know still stops the payout.
          return { label: "Can't be paid yet", tone: 'neutral' };
      }
    default:
      // A status added after this build: shown as closed, with no payout offered.
      return { label: statement.status === '' ? 'Closed' : statement.status, tone: 'neutral' };
  }
}

/** Open, with a total to pay and nothing in the way: "Mark paid" is offered. */
export function canPay(statement: StatementState): boolean {
  return statement.status === 'open' && statement.payBlocker === undefined;
}

/** The heading over the server's reason a statement can't be paid. */
export function blockerTitle(blocker: string | undefined): string {
  switch (blocker) {
    case 'estimated_lines':
      return 'Not ready to pay';
    case 'no_lines':
      return 'Nothing sold';
    case 'nothing_owed':
      return 'Nothing to pay';
    case undefined:
    default:
      return "Can't be paid yet";
  }
}

/** A sale that came back after it was paid out: its amounts are negative. */
/**
 * What the split calls the payout kept for the sale: the one she typed, or, once she corrected
 * the sale's fees instead, the payout those fees come to.
 */
export function sitePayoutLabel(split: { readonly sitePayoutFromCorrection?: boolean }): string {
  return split.sitePayoutFromCorrection === true
    ? 'Payout after the fees you corrected'
    : 'Payout you typed';
}

export function isReturn(line: ConsignmentLine): boolean {
  return line.kind === 'return';
}

/** Still from estimated fees, or from a basis this build does not know: not final. */
export function isEstimated(line: ConsignmentLine): boolean {
  return line.basis !== 'marketplace' && line.basis !== 'entered';
}

/** The item's title; without one, its client code; without either, "Untitled item". */
export function lineName(line: ConsignmentLine): string {
  const title = line.title?.trim() ?? '';
  if (title !== '') return title;
  return line.clientCode ?? 'Untitled item';
}

/**
 * "Sold Nov 20 on Depop", "Returned Dec 2". The code stands beside it as a chip, so it is not
 * repeated in these words.
 */
export function lineOccurred(line: ConsignmentLine, year: number | undefined): string {
  const day = shortDayText(line.occurredOn, year);
  return isReturn(line) ? `Returned ${day}` : `Sold ${day} on ${marketplaceName(line.marketplace)}`;
}

/** The marks under a line: a return, estimated fees, carried over, and the day it was paid. */
export function lineMarks(line: ConsignmentLine, year: number | undefined): StatusDisplay[] {
  const marks: StatusDisplay[] = [];
  if (isReturn(line)) marks.push({ label: 'Return', tone: 'neutral' });
  if (isEstimated(line) && line.paidWith === undefined) {
    marks.push({ label: 'Estimated fees', tone: 'action_needed' });
  }
  if (line.carriedOver === true) marks.push({ label: 'Carried over', tone: 'neutral' });
  if (line.paidWith !== undefined) {
    marks.push({ label: `Paid ${shortDayText(line.paidWith.paidOn, year)}`, tone: 'success' });
  }
  return marks;
}

/** "Paid Dec 5 with December's statement", for a line of a sale's split that was paid out. */
export function paidWithText(paid: NonNullable<ConsignmentLine['paidWith']>): string {
  const day = shortDayText(paid.paidOn, yearOf(paid.month));
  return `Paid ${day} with ${monthNameOf(paid.month)}'s statement`;
}

/** "No restock this month", "1 restock", "3 restocks". */
export function restocksText(supplies: SuppliesLog): string {
  switch (supplies.restockDays) {
    case 0:
      return 'No restock this month';
    case 1:
      return '1 restock';
    default:
      return `${String(supplies.restockDays)} restocks`;
  }
}

/** "Last restocked Nov 12. You restock about every 14 days." The gap is the server's count. */
export function restockPace(supplies: SuppliesLog): string | undefined {
  if (supplies.lastRestockedOn === undefined) return undefined;
  const last = `Last restocked ${shortDayText(supplies.lastRestockedOn, yearOf(supplies.month))}.`;
  const gap = supplies.averageDaysBetweenRestocks;
  if (gap === undefined) return last;
  return gap === 1
    ? `${last} You restock about every day.`
    : `${last} You restock about every ${String(gap)} days.`;
}

/** The sentence over payday while sold items still have estimated fees; undefined when none. */
export function paydayEstimatedText(estimatedCount: number): string | undefined {
  if (estimatedCount <= 0) return undefined;
  return estimatedCount === 1
    ? '1 sold item still has estimated fees. Type the payout its site showed before paying.'
    : `${String(estimatedCount)} sold items still have estimated fees. Type the payout each site showed before paying.`;
}
