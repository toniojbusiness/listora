// Invented clients and items for the clients feature's tests, as the API answers them.
import type { Client, ItemSummary } from '../items.ts';

export function client(
  number: number,
  name: string,
  codeLetters: string,
  more: Partial<Client> = {},
): Client {
  return {
    id: `client-${String(number)}`,
    number,
    name,
    codeLetters,
    color: 'coral',
    updateCadence: 'before_payday',
    itemCount: 0,
    forSaleItemCount: 0,
    soldItemCount: 0,
    itemsNote: '0 for sale, 0 sold',
    nextCode: `${codeLetters}001`,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...more,
  };
}

let made = 0;

/** An item no one's yet; `more` says whose it is and what it has. */
export function item(title: string, more: Partial<ItemSummary> = {}): ItemSummary {
  made += 1;
  return {
    id: `item-${String(made)}`,
    sku: `AJ-${String(made).padStart(6, '0')}`,
    status: 'ready',
    title,
    listPrice: { amountCents: 4800, currency: 'USD' },
    listings: [],
    ownership: 'unsorted',
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
    ...more,
  };
}

/** A client's item with its code. */
export function clientItem(
  title: string,
  owner: Client,
  clientCode: string | undefined,
  more: Partial<ItemSummary> = {},
): ItemSummary {
  return item(title, {
    ownership: 'client',
    client: {
      id: owner.id,
      number: owner.number,
      name: owner.name,
      codeLetters: owner.codeLetters,
      color: owner.color,
    },
    ...(clientCode === undefined ? {} : { clientCode }),
    ...more,
  });
}
