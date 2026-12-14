/**
 * Test-only: an invented shop that sells for clients, for the integration tests of what the
 * seller keeps (the profit dashboard, Reports, and Today). Clients, items, and statements go
 * through the API; sales are written as the intake leaves them.
 */
import type { Marketplace } from '@listora/db';
import { sql } from 'kysely';
import { expect } from 'vitest';

import type { TestApi } from '../test-support.ts';

export const usd = (amountCents: number) => ({ amountCents, currency: 'USD' as const });

export interface ShopSale {
  soldAt: string;
  lines: { itemId: string; priceCents: number }[];
  fees?: { amountCents: number; estimated?: boolean; label?: boolean }[];
  shippingChargedCents?: number;
  shippingCostCents?: number;
  marketplace?: Marketplace;
}

export function consignmentShop(api: TestApi, token: string, accountId: string, timeZone: string) {
  let letters = 0;
  let order = 0;

  /** A client with letters of its own: AA, AB, AC, and so on. */
  async function client(name: string) {
    const codeLetters = `${String.fromCharCode(65 + Math.floor(letters / 26))}${String.fromCharCode(65 + (letters % 26))}`;
    letters += 1;
    const created = await api.call('createClient', {
      token,
      body: { name, codeLetters, payoutMethod: { label: 'Venmo', handle: '@invented' } },
    });
    expect(created.status).toBe(201);
    // Added before every sale here: a sale counts for a client only from the day they were added.
    await sql`update client set created_at = '2026-01-01T00:00:00Z' where id = ${created.body.id}`.execute(
      api.db,
    );
    return created.body;
  }

  async function item(
    title: string,
    owner: { ownership: 'own' } | { ownership: 'client'; clientId: string },
    costCents?: number,
  ) {
    const created = await api.call('createItem', { token, body: { details: { title }, owner } });
    expect(created.status).toBe(201);
    if (costCents !== undefined) {
      await api.db
        .updateTable('inventory_item')
        .set({ cost_cents: costCents })
        .where('id', '=', created.body.id)
        .execute();
    }
    return created.body;
  }

  /** A sale written as the intake leaves it; fees are the marketplace's own unless estimated. */
  async function sale(options: ShopSale): Promise<string> {
    const marketplace = options.marketplace ?? 'depop';
    const soldAt = new Date(options.soldAt);
    order += 1;
    const row = await api.db
      .insertInto('sale')
      .values({
        account_id: accountId,
        marketplace,
        external_order_id: `invented-order-${String(order)}`,
        sold_at: soldAt,
        shipping_charged_cents: options.shippingChargedCents ?? 0,
        shipping_cost_cents: options.shippingCostCents ?? null,
        detection_source: 'manual',
        status: 'confirmed',
        confirmed_at: soldAt,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await api.db
      .insertInto('sale_item')
      .values(
        options.lines.map((line) => ({
          account_id: accountId,
          sale_id: row.id,
          marketplace,
          item_id: line.itemId,
          sale_price_cents: line.priceCents,
        })),
      )
      .execute();
    for (const fee of options.fees ?? []) {
      await api.db
        .insertInto('fee_line')
        .values({
          account_id: accountId,
          sale_id: row.id,
          kind: fee.label === true ? 'shipping_label' : 'marketplace',
          amount_cents: fee.amountCents,
          source: fee.estimated === true ? 'estimated' : 'actual',
        })
        .execute();
    }
    return row.id;
  }

  return {
    client,
    ownItem: (title: string, costCents?: number) => item(title, { ownership: 'own' }, costCents),
    clientItem: (clientId: string, title: string) => item(title, { ownership: 'client', clientId }),
    sale,

    /** One item sold alone for a price, with the marketplace's own fee. */
    async sold(
      itemId: string,
      soldAt: string,
      priceCents: number,
      feeCents: number,
      marketplace?: Marketplace,
    ) {
      return sale({
        soldAt,
        lines: [{ itemId, priceCents }],
        fees: [{ amountCents: feeCents }],
        ...(marketplace === undefined ? {} : { marketplace }),
      });
    },

    /** Marks a client's month paid at the total the statement shows. */
    async pay(clientId: string, month: string, paidOn: string) {
      const statement = await api.call('getClientStatement', {
        token,
        params: { clientId, month },
        query: { timeZone },
      });
      expect(statement.status).toBe(200);
      const paid = await api.call('payClientStatement', {
        token,
        params: { clientId, month },
        body: { paidOn, timeZone, expectedTotal: statement.body.totals.clientTotal },
      });
      expect(paid.status).toBe(201);
      return paid.body;
    },

    /** The sale is returned: it no longer stands. */
    async returned(saleId: string, at: string) {
      await api.db
        .updateTable('sale')
        .set({ status: 'returned', returned_at: new Date(at) })
        .where('id', '=', saleId)
        .execute();
    },

    /** The marketplace reports another amount for the sale's fees. */
    async feesBecome(saleId: string, amountCents: number) {
      await api.db
        .updateTable('fee_line')
        .set({ amount_cents: amountCents, source: 'actual' })
        .where('sale_id', '=', saleId)
        .execute();
    },
  };
}
