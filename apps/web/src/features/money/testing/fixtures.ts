// Invented money, as the API answers it, for the money screens' tests. No real person's data.
import type { components } from '@listora/api-contract/types';

type Schemas = components['schemas'];

export const usd = (amountCents: number): Schemas['Money'] => ({ amountCents, currency: 'USD' });

export const client: Schemas['ItemClient'] = {
  id: 'client-3',
  number: 3,
  name: 'Invented Name 3',
  codeLetters: 'QAB',
  color: 'violet',
};

/** A $100.00 sale with $10.00 of fees: $90.00 to share, $36.00 to the client. */
export function saleLine(
  overrides: Partial<Schemas['ConsignmentLine']> = {},
): Schemas['ConsignmentLine'] {
  return {
    kind: 'sale',
    clientId: client.id,
    saleId: 'sale-1',
    itemId: 'item-1',
    occurredOn: '2026-12-14',
    marketplace: 'poshmark',
    clientCode: 'QAB001',
    title: 'Linen Blend Blazer',
    salePrice: usd(100_00),
    shippingCharged: usd(0),
    fees: usd(10_00),
    shipping: usd(0),
    net: usd(90_00),
    clientShareBasisPoints: 4000,
    clientShare: usd(36_00),
    sellerShare: usd(54_00),
    basis: 'entered',
    ...overrides,
  };
}

export function totals(
  overrides: Partial<Schemas['StatementTotals']> = {},
): Schemas['StatementTotals'] {
  return {
    lineCount: 1,
    estimatedCount: 0,
    salePrice: usd(100_00),
    deductions: usd(10_00),
    net: usd(90_00),
    clientTotal: usd(36_00),
    sellerTotal: usd(54_00),
    carriedClientTotal: usd(0),
    ...overrides,
  };
}

/** An open statement that can be marked paid. */
export function openStatement(
  overrides: Partial<Schemas['ClientStatement']> = {},
): Schemas['ClientStatement'] {
  return {
    client,
    month: '2026-12',
    status: 'open',
    totals: totals(),
    lines: [saleLine()],
    ...overrides,
  };
}

/** The same statement while its one line is still from estimated fees. */
export function estimatedStatement(): Schemas['ClientStatement'] {
  return openStatement({
    totals: totals({
      estimatedCount: 1,
      deductions: usd(20_00),
      net: usd(80_00),
      clientTotal: usd(32_00),
      sellerTotal: usd(48_00),
    }),
    lines: [
      saleLine({
        basis: 'estimated',
        fees: usd(20_00),
        net: usd(80_00),
        clientShare: usd(32_00),
        sellerShare: usd(48_00),
      }),
    ],
    payBlocker: 'estimated_lines',
    payBlockerMessage:
      'One sold item still has estimated fees. Type the payout its site showed, then mark this paid.',
  });
}

export function paidStatement(): Schemas['ClientStatement'] {
  return openStatement({
    status: 'paid',
    lines: [saleLine({ paidWith: { month: '2026-12', paidOn: '2026-12-05' } })],
    payout: {
      paidOn: '2026-12-05',
      amount: usd(36_00),
      method: { label: 'Venmo', handle: '@invented' },
      note: 'Paid in person',
      markedAt: '2026-12-05T18:00:00Z',
    },
  });
}

export function summary(
  overrides: Partial<Schemas['ClientStatementSummary']> = {},
): Schemas['ClientStatementSummary'] {
  return { clientId: client.id, month: '2026-12', status: 'open', totals: totals(), ...overrides };
}

export function takeHome(overrides: Partial<Schemas['TakeHome']> = {}): Schemas['TakeHome'] {
  return {
    month: '2026-12',
    clientItemsSold: 1,
    sellerShare: usd(54_00),
    clientShare: usd(36_00),
    ownItemsSold: 2,
    ownProfit: usd(41_25),
    supplies: usd(12_00),
    takeHome: usd(83_25),
    estimated: false,
    ...overrides,
  };
}

export function payday(overrides: Partial<Schemas['Payday']> = {}): Schemas['Payday'] {
  return {
    month: '2026-12',
    clients: [
      {
        client,
        payoutMethod: { label: 'Venmo', handle: '@invented' },
        statement: summary(),
      },
    ],
    owedTotal: usd(36_00),
    paidTotal: usd(0),
    estimatedCount: 0,
    ...overrides,
  };
}

export function supplies(overrides: Partial<Schemas['SuppliesLog']> = {}): Schemas['SuppliesLog'] {
  return {
    month: '2026-12',
    category: 'Supplies',
    entries: [
      {
        id: 'expense-1',
        incurredOn: '2026-12-02',
        category: 'Supplies',
        description: 'Poly mailers',
        amount: usd(12_00),
        createdAt: '2026-12-02T15:00:00Z',
      },
    ],
    total: usd(12_00),
    restockDays: 1,
    lastRestockedOn: '2026-12-02',
    averageDaysBetweenRestocks: 14,
    ...overrides,
  };
}

export function saleSplit(overrides: Partial<Schemas['SaleSplit']> = {}): Schemas['SaleSplit'] {
  return {
    saleId: 'sale-1',
    lines: [saleLine()],
    sitePayoutNeeded: false,
    sitePayoutAllowed: true,
    ...overrides,
  };
}

/** `value` without `keys`: an answer that leaves optional fields out. */
export function without<Value extends object, Key extends keyof Value>(
  value: Value,
  ...keys: readonly Key[]
): Omit<Value, Key> {
  const left: readonly PropertyKey[] = keys;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !left.includes(key))) as Omit<
    Value,
    Key
  >;
}

/** The invented client as the frame's list has them (`GET /v1/clients`). */
export const listedClient: Schemas['Client'] = {
  id: client.id,
  number: client.number,
  name: client.name,
  codeLetters: client.codeLetters,
  color: 'violet',
  updateCadence: 'weekly',
  itemCount: 1,
  forSaleItemCount: 0,
  soldItemCount: 1,
  itemsNote: '0 for sale, 1 sold',
  nextCode: 'QAB002',
  createdAt: '2026-12-01T00:00:00Z',
  updatedAt: '2026-12-01T00:00:00Z',
};
