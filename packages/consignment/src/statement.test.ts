import { describe, expect, it } from 'vitest';

import type { ConsignmentLine } from './lines.ts';
import {
  isCarriedOver,
  linesThrough,
  openMonths,
  payBlocker,
  statementStatus,
  statementTotals,
} from './statement.ts';

function line(occurredOn: string, clientShareCents: number, more: Partial<ConsignmentLine> = {}) {
  const netCents = more.netCents ?? Math.round(clientShareCents / 0.4);
  const made: ConsignmentLine = {
    kind: 'sale',
    clientId: 'client-jane',
    saleId: `sale-${occurredOn}`,
    saleItemId: `sale-item-${occurredOn}`,
    itemId: `item-${occurredOn}`,
    occurredOn,
    marketplace: 'depop',
    clientCode: 'JR001',
    title: 'Invented scarf',
    salePriceCents: netCents + 5_00,
    shippingChargedCents: 0,
    feesCents: 5_00,
    shippingCents: 0,
    netCents,
    clientShareBasisPoints: 4000,
    clientShareCents,
    sellerShareCents: netCents - clientShareCents,
    basis: 'marketplace',
    ...more,
  };
  return made;
}

describe("a month's statement", () => {
  const october = line('2026-10-28', 8_00);
  const november = line('2026-11-12', 20_00);
  const lastDay = line('2026-11-30', 4_00);
  const december = line('2026-12-01', 12_00);
  const all = [december, lastDay, november, october];

  it('holds every unpaid line through its last day, oldest first, and no later one', () => {
    expect(linesThrough(all, '2026-11')).toEqual([october, november, lastDay]);
    expect(linesThrough(all, '2026-12')).toEqual([october, november, lastDay, december]);
    expect(linesThrough(all, '2026-09')).toEqual([]);
  });

  it('says which lines are carried over from before the month', () => {
    expect(isCarriedOver(october, '2026-11')).toBe(true);
    expect(isCarriedOver(november, '2026-11')).toBe(false);
  });

  it('totals what the client is owed and what the seller keeps', () => {
    expect(statementTotals(linesThrough(all, '2026-11'), '2026-11')).toEqual({
      lineCount: 3,
      estimatedCount: 0,
      salePriceCents: 95_00,
      deductionsCents: 15_00,
      netCents: 80_00,
      clientTotalCents: 32_00,
      sellerTotalCents: 48_00,
      carriedClientTotalCents: 8_00,
    });
  });

  it('puts a sale before the return of another on the same day', () => {
    const back = line('2026-11-12', -6_00, { kind: 'return', clientCode: 'JR000' });
    expect(linesThrough([back, november], '2026-11')).toEqual([november, back]);
  });
});

describe('what stops a payout', () => {
  const totals = (lines: ConsignmentLine[]) => statementTotals(lines, '2026-11');

  it('is nothing for a statement with final lines and money owed', () => {
    expect(payBlocker(totals([line('2026-11-12', 20_00)]))).toBeNull();
  });

  it('is an empty statement', () => {
    expect(payBlocker(totals([]))).toBe('no_lines');
  });

  it('is a line still from estimated fees, even one', () => {
    expect(
      payBlocker(
        totals([line('2026-11-12', 20_00), line('2026-11-13', 3_00, { basis: 'estimated' })]),
      ),
    ).toBe('estimated_lines');
  });

  it('is a total of nothing: a return as large as the sales, or larger, carries on', () => {
    const back = line('2026-11-20', -20_00, { kind: 'return' });
    expect(payBlocker(totals([line('2026-11-12', 20_00), back]))).toBe('nothing_owed');
    expect(payBlocker(totals([line('2026-11-12', 5_00), back]))).toBe('nothing_owed');
  });
});

describe("a month's status", () => {
  it('is open until the client has a payout for it or a later month', () => {
    expect(statementStatus([], '2026-11')).toEqual({ status: 'open' });
    expect(statementStatus(['2026-10'], '2026-11')).toEqual({ status: 'open' });
  });

  it('is paid when it was marked paid itself', () => {
    expect(statementStatus(['2026-10', '2026-11'], '2026-11')).toEqual({ status: 'paid' });
  });

  it('is settled by the first later month that was paid', () => {
    expect(statementStatus(['2027-01', '2026-12', '2026-08'], '2026-10')).toEqual({
      status: 'settled',
      settledByMonth: '2026-12',
    });
  });
});

describe('the months with an open statement', () => {
  it('are only the current month for a client with nothing unpaid', () => {
    expect(openMonths({ paidMonths: [], unpaidLines: [], currentMonth: '2026-12' })).toEqual([
      '2026-12',
    ]);
  });

  it('run from the first unpaid line through the current month', () => {
    expect(
      openMonths({
        paidMonths: [],
        unpaidLines: [line('2026-12-02', 1_00), line('2026-10-28', 8_00)],
        currentMonth: '2026-12',
      }),
    ).toEqual(['2026-10', '2026-11', '2026-12']);
  });

  it('never start on or before the latest paid month: a late line is carried', () => {
    expect(
      openMonths({
        paidMonths: ['2026-09', '2026-11'],
        unpaidLines: [line('2026-10-28', 8_00)],
        currentMonth: '2027-01',
      }),
    ).toEqual(['2026-12', '2027-01']);
  });

  it('are none once the current month is paid', () => {
    expect(
      openMonths({ paidMonths: ['2026-12'], unpaidLines: [], currentMonth: '2026-12' }),
    ).toEqual([]);
  });
});
