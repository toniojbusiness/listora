/**
 * Correcting a recorded sale's figures against a real Postgres (docs/features/sales.md,
 * "Correcting a sale"): what it sold for, the day, the shipping, the fees, the label cost and
 * where it sold; the estimate that follows; the history line of each change; fees that stay
 * hers; a payout she typed; a sale on a paid statement, saved only with the typed word; and
 * that nothing else of hers moves. Every client, item, and amount is invented.
 */
import type { Marketplace } from '@listora/db';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CONFIRM_HEADER, CONFIRM_WORD } from '../confirm.ts';
import { createTestApi, fieldsOf, type TestApi } from '../test-support.ts';

const OWNER = 'sale.corrections@example.com';
const STRANGER = 'sale.corrections.stranger@example.com';
const NEW_YORK = 'America/New_York';
/** The seller's today: December 13, 2026 in New York. */
const NOW = Date.parse('2026-12-13T20:00:00Z');
const ZONE = { timeZone: NEW_YORK };
const TYPED = { [CONFIRM_HEADER]: CONFIRM_WORD };

const usd = (amountCents: number) => ({ amountCents, currency: 'USD' as const });

describe('correcting a sale (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let accountId: string;
  let strangerToken: string;
  let letters = 0;
  let order = 0;

  beforeAll(async () => {
    api = await createTestApi('sale_corrections');
    api.clock.now = NOW;
    token = await api.signIn(OWNER);
    accountId = (await api.tenantOf(OWNER)).accountId;
    strangerToken = await api.signIn(STRANGER);
  });

  afterAll(async () => {
    await api.close();
  });

  async function item(title: string, owner?: { ownership: 'client'; clientId: string }) {
    const created = await api.call('createItem', {
      token,
      body: {
        details: { title, cost: usd(1000) },
        ...(owner === undefined ? {} : { owner }),
      },
    });
    expect(created.status).toBe(201);
    return created.body;
  }

  /** A client added before every sale here, so their sales count. */
  async function client(name: string) {
    const codeLetters = `C${String.fromCharCode(65 + letters)}`;
    letters += 1;
    const created = await api.call('createClient', { token, body: { name, codeLetters } });
    expect(created.status).toBe(201);
    await sql`update client set created_at = '2026-01-01T00:00:00Z'::timestamptz where id = ${created.body.id}`.execute(
      api.db,
    );
    return created.body;
  }

  /** Mark as sold, as the app does: the real intake, with its estimated fees. */
  async function markSold(itemId: string, priceCents: number, marketplace: Marketplace = 'depop') {
    const sold = await api.call('createSale', {
      token,
      body: {
        marketplace,
        items: [{ itemId, salePrice: usd(priceCents) }],
        soldAt: '2026-12-10T18:00:00Z',
      },
    });
    expect(sold.status).toBe(201);
    return sold.body;
  }

  /** A sale written as a read of the shop leaves it, with the shop's own fee. */
  async function shopSale(itemId: string, soldAt: string, priceCents: number, feeCents: number) {
    order += 1;
    const row = await api.db
      .insertInto('sale')
      .values({
        account_id: accountId,
        marketplace: 'depop',
        external_order_id: `invented-correction-${String(order)}`,
        sold_at: new Date(soldAt),
        detection_source: 'poll',
        status: 'confirmed',
        confirmed_at: new Date(soldAt),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await api.db
      .insertInto('sale_item')
      .values({
        account_id: accountId,
        sale_id: row.id,
        marketplace: 'depop',
        item_id: itemId,
        sale_price_cents: priceCents,
      })
      .execute();
    await api.db
      .insertInto('fee_line')
      .values({
        account_id: accountId,
        sale_id: row.id,
        kind: 'marketplace',
        amount_cents: feeCents,
        source: 'actual',
      })
      .execute();
    return row.id;
  }

  const correct = (
    saleId: string,
    body: Record<string, unknown>,
    more: { as?: string; headers?: Record<string, string> } = {},
  ) =>
    api.call('correctSale', {
      token: more.as ?? token,
      params: { saleId },
      query: ZONE,
      body,
      ...(more.headers === undefined ? {} : { headers: more.headers }),
    });

  const getSale = (saleId: string) => api.call('getSale', { token, params: { saleId } });

  const totalFees = (sale: { fees?: { amount: { amountCents: number } }[] }) =>
    (sale.fees ?? []).reduce((total, fee) => total + fee.amount.amountCents, 0);

  async function history(saleId: string): Promise<string[]> {
    const explained = await api.call('getSaleExplanation', { token, params: { saleId } });
    expect(explained.status).toBe(200);
    return explained.body.entries.map((entry) => entry.title);
  }

  const audits = (saleId: string) =>
    api.db
      .selectFrom('audit_log')
      .select(['action', 'changes'])
      .where('account_id', '=', accountId)
      .where('action', '=', 'item.sale_corrected')
      .execute()
      .then((rows) => rows.filter((row) => row.changes['saleId'] === saleId));

  it('corrects what it sold for, the shipping, the day and the label cost; the estimate follows and each change is in the history', async () => {
    const jacket = await item('Invented denim jacket');
    const sold = await markSold(jacket.id, 4500);
    expect(sold.feesEstimated).toBe(true);
    expect(sold.correctedFigures).toBeUndefined();

    const corrected = await correct(sold.id, {
      items: [{ itemId: jacket.id, salePrice: usd(4200) }],
      shippingCharged: usd(599),
      soldAt: '2026-12-08T18:00:00Z',
      shippingCost: usd(525),
    });
    expect(corrected.status).toBe(200);
    expect(corrected.body.salePrice).toEqual(usd(4200));
    expect(corrected.body.items[0]?.salePrice).toEqual(usd(4200));
    expect(corrected.body.shippingCharged).toEqual(usd(599));
    expect(corrected.body.soldAt).toBe('2026-12-08T18:00:00.000Z');
    expect(corrected.body.shippingCost).toEqual(usd(525));
    expect(corrected.body.correctedFigures).toEqual([
      'sale_price',
      'shipping_charged',
      'shipping_cost',
      'sold_at',
    ]);
    // Where it sold was not corrected, and the item is still the same sold item.
    expect(corrected.body.marketplace).toBe('depop');
    expect(corrected.body.status).toBe(sold.status);

    // Still an estimate, now of the corrected price: what a sale of $42.00 that day estimates.
    const other = await item('Invented corduroy jacket');
    const fresh = await markSold(other.id, 4200);
    expect(corrected.body.feesEstimated).toBe(true);
    expect(totalFees(corrected.body)).toBe(totalFees(fresh));
    expect(totalFees(corrected.body)).not.toBe(totalFees(sold));
    // The payout and the profit are worked out from the corrected figures.
    const payout = 4200 + 599 - totalFees(corrected.body);
    expect(corrected.body.netProceeds).toEqual(usd(payout));
    expect(corrected.body.profit).toEqual(usd(payout - 525 - 1000));

    expect(await history(sold.id)).toEqual(
      expect.arrayContaining([
        'You changed what it sold for from $45.00 to $42.00',
        'You changed the shipping the buyer paid from $0.00 to $5.99',
        'You changed the day it sold from Dec 10, 2026 to Dec 8, 2026',
        'You set the label cost to $5.25',
      ]),
    );
  });

  it('changes nothing, and writes no history, for a figure sent as it already is', async () => {
    const tee = await item('Invented tee');
    const sold = await markSold(tee.id, 2000);
    const same = await correct(sold.id, {
      items: [{ itemId: tee.id, salePrice: usd(2000) }],
      soldAt: sold.soldAt,
    });
    expect(same.status).toBe(200);
    expect(same.body.correctedFigures).toBeUndefined();
    expect(same.body.fees).toEqual(sold.fees);
    expect(await audits(sold.id)).toEqual([]);
  });

  it('makes the fees she corrects one line that stays hers when another figure moves', async () => {
    const dress = await item('Invented dress');
    const sold = await markSold(dress.id, 6000);
    const corrected = await correct(sold.id, { fees: usd(300) });
    expect(corrected.status).toBe(200);
    expect(corrected.body.fees).toEqual([
      {
        type: 'marketplace',
        amount: usd(300),
        source: 'actual',
        description: 'Fees, as you corrected them',
      },
    ]);
    expect(corrected.body.feesEstimated).toBe(false);
    expect(corrected.body.correctedFigures).toEqual(['fees']);
    expect(corrected.body.netProceeds).toEqual(usd(5700));

    // A price corrected later leaves her fees: only an estimate follows the price.
    const cheaper = await correct(sold.id, { items: [{ itemId: dress.id, salePrice: usd(5000) }] });
    expect(cheaper.status).toBe(200);
    expect(totalFees(cheaper.body)).toBe(300);
    expect(cheaper.body.correctedFigures).toEqual(['fees', 'sale_price']);

    // Fees of more than the buyer paid are refused, and nothing changes.
    const tooMuch = await correct(sold.id, { fees: usd(5001) });
    expect(tooMuch.status).toBe(422);
    expect(tooMuch.error.message).toBe(
      'The fees are more than what the buyer paid. Check the fees and the price.',
    );
    expect(totalFees((await getSale(sold.id)).body)).toBe(300);
    expect(await history(sold.id)).toEqual(
      expect.arrayContaining([
        'You changed the fees from $' + dollarsOf(totalFees(sold)) + ' to $3.00',
      ]),
    );
  });

  it('changes where it sold only on a sale she marked sold herself, and touches no listing', async () => {
    const boots = await item('Invented boots');
    const listing = await api.db
      .insertInto('marketplace_listing')
      .values({ account_id: accountId, item_id: boots.id, marketplace: 'depop', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const sold = await markSold(boots.id, 8000);
    expect(sold.items[0]?.listingId).toBe(listing.id);
    const listed = () =>
      api.db
        .selectFrom('marketplace_listing')
        .select(['status', 'ended_at', 'marketplace', 'updated_at'])
        .where('id', '=', listing.id)
        .executeTakeFirstOrThrow();
    const before = await listed();
    expect(before.status).toBe('sold');

    const moved = await correct(sold.id, { marketplace: 'poshmark' });
    expect(moved.status).toBe(200);
    expect(moved.body.marketplace).toBe('poshmark');
    expect(moved.body.items[0]?.listingId).toBeUndefined();
    expect(moved.body.correctedFigures).toEqual(['marketplace']);
    // The Depop listing is exactly as it was: not ended again, not put back, not moved.
    expect(await listed()).toEqual(before);
    expect(await history(sold.id)).toContain('You changed where it sold from Depop to Poshmark');

    // A sale Listora read from a shop sold where the shop says.
    const scarf = await item('Invented scarf');
    const read = await shopSale(scarf.id, '2026-12-09T18:00:00Z', 3000, 300);
    const refused = await correct(read, { marketplace: 'poshmark' });
    expect(refused.status).toBe(409);
    expect(refused.error.code).toBe('invalid_state_transition');
    expect(refused.error.message).toBe(
      'Listora read this sale from the shop, so where it sold stays as the shop says.',
    );
    // Its other figures can be corrected, and the shop's own fees stay the shop's.
    const price = await correct(read, { items: [{ itemId: scarf.id, salePrice: usd(3200) }] });
    expect(price.status).toBe(200);
    expect(price.body.marketplace).toBe('depop');
    expect(totalFees(price.body)).toBe(300);
    expect(price.body.correctedFigures).toEqual(['sale_price']);
  });

  it('moves the listing a sale marked sold with the corrected day, so a cancel still gives it back', async () => {
    const hat = await item('Invented hat');
    const listing = await api.db
      .insertInto('marketplace_listing')
      .values({ account_id: accountId, item_id: hat.id, marketplace: 'depop', status: 'active' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const sold = await markSold(hat.id, 1500);
    const corrected = await correct(sold.id, { soldAt: '2026-12-07T15:30:00Z' });
    expect(corrected.status).toBe(200);
    const row = () =>
      api.db
        .selectFrom('marketplace_listing')
        .select(['status', 'ended_at'])
        .where('id', '=', listing.id)
        .executeTakeFirstOrThrow();
    expect(await row()).toEqual({ status: 'sold', ended_at: new Date('2026-12-07T15:30:00Z') });

    const canceled = await api.call('cancelSale', { token, params: { saleId: sold.id } });
    expect(canceled.status).toBe(200);
    expect(await row()).toEqual({ status: 'active', ended_at: null });

    // A canceled sale keeps its figures as they were.
    const late = await correct(sold.id, { shippingCost: usd(400) });
    expect(late.status).toBe(409);
    expect(late.error.message).toBe(
      'This sale was canceled or returned, so its figures stay as they were.',
    );
  });

  it('keeps a payout she typed as she typed it when the price changes', async () => {
    const who = await client('Invented client, payout');
    const coat = await item('Invented coat', { ownership: 'client', clientId: who.id });
    const sold = await markSold(coat.id, 10_000);
    const typed = await api.call('setSaleSitePayout', {
      token,
      params: { saleId: sold.id },
      query: ZONE,
      body: { payout: usd(9000) },
    });
    expect(typed.status).toBe(200);

    const corrected = await correct(sold.id, {
      items: [{ itemId: coat.id, salePrice: usd(9500) }],
    });
    expect(corrected.status).toBe(200);
    // The buyer paid $95.00 and she was paid $90.00: the fees are what is left.
    expect(totalFees(corrected.body)).toBe(500);
    expect(corrected.body.netProceeds).toEqual(usd(9000));
    const split = await api.call('getSaleSplit', {
      token,
      params: { saleId: sold.id },
      query: ZONE,
    });
    expect(split.body.sitePayout).toEqual(usd(9000));
    // It is still the payout she typed, and the split does not say otherwise.
    expect(split.body.sitePayoutFromCorrection).toBeUndefined();

    // A price under the payout she typed cannot be: it is refused, and nothing changes.
    const under = await correct(sold.id, { items: [{ itemId: coat.id, salePrice: usd(8000) }] });
    expect(under.status).toBe(422);
    expect(under.error.message).toBe(
      'The payout you typed for this sale, $90.00, is more than the $80.00 the buyer paid with this change. Correct the fees as well.',
    );
    expect((await getSale(sold.id)).body).toMatchObject({ salePrice: usd(9500) });

    // With the fees corrected too it fits, and the fees are hers.
    const both = await correct(sold.id, {
      items: [{ itemId: coat.id, salePrice: usd(8000) }],
      fees: usd(700),
    });
    expect(both.status).toBe(200);
    expect(totalFees(both.body)).toBe(700);
    const after = await api.call('getSaleSplit', {
      token,
      params: { saleId: sold.id },
      query: ZONE,
    });
    expect(after.body.sitePayout).toEqual(usd(7300));
    // The payout is now what her corrected fees come to, and the split says so.
    expect(after.body.sitePayoutFromCorrection).toBe(true);
    expect(both.body.correctedFigures).toEqual(['fees', 'sale_price']);

    // A payout typed after that is a typed payout again.
    const retyped = await api.call('setSaleSitePayout', {
      token,
      params: { saleId: sold.id },
      query: ZONE,
      body: { payout: usd(7000) },
    });
    expect(retyped.status).toBe(200);
    expect(retyped.body.sitePayout).toEqual(usd(7000));
    expect(retyped.body.sitePayoutFromCorrection).toBeUndefined();

    // Going back to the estimate gives the fees up as hers: they are an estimate again.
    const cleared = await api.call('clearSaleSitePayout', { token, params: { saleId: sold.id } });
    expect(cleared.status).toBe(204);
    const estimated = (await getSale(sold.id)).body;
    expect(estimated.feesEstimated).toBe(true);
    expect(estimated.correctedFigures).toEqual(['sale_price']);
  });

  it('saves a correction to a sale on a paid statement only with the typed word, and says by how much', async () => {
    const who = await client('Invented client, paid');
    const bag = await item('Invented bag', { ownership: 'client', clientId: who.id });
    // $100.00 less the shop's $10.00: the client's 40% is $36.00.
    const saleId = await shopSale(bag.id, '2026-11-10T18:00:00Z', 10_000, 1000);
    const paid = await api.call('payClientStatement', {
      token,
      params: { clientId: who.id, month: '2026-11' },
      body: { paidOn: '2026-12-05', ...ZONE, expectedTotal: usd(3600) },
    });
    expect(paid.status).toBe(201);
    const statement = () =>
      api.call('getClientStatement', {
        token,
        params: { clientId: who.id, month: '2026-11' },
        query: ZONE,
      });
    const frozen = (await statement()).body;

    // A correction that leaves the client's share as it was needs no word.
    const day = await correct(saleId, { soldAt: '2026-11-11T18:00:00Z' });
    expect(day.status).toBe(200);

    const price = { items: [{ itemId: bag.id, salePrice: usd(11_000) }] };
    const asked = await correct(saleId, price);
    expect(asked.status).toBe(409);
    expect(asked.error.code).toBe('confirmation_required');
    const sentence = `This sale is on Client ${String(who.number)}'s statement for November 2026, which you marked paid. With this change their share of it comes to $40.00, not the $36.00 you paid them: $4.00 more. The paid statement stays as it is, so settle the difference with them yourself. Nothing changes on a shop.`;
    expect(asked.error.fieldErrors).toEqual([{ field: CONFIRM_HEADER, message: sentence }]);
    expect(asked.error.message).toBe(
      `${sentence} Nothing has changed yet. To save the change anyway, type the word and send it again.`,
    );
    // Nothing was kept: the price, the history, and the mark are as before.
    expect((await getSale(saleId)).body).toMatchObject({
      salePrice: usd(10_000),
      correctedFigures: ['sold_at'],
    });
    expect((await audits(saleId)).map((row) => row.changes['figure'])).toEqual(['sold_at']);

    const saved = await correct(saleId, price, { headers: TYPED });
    expect(saved.status).toBe(200);
    expect(saved.body.salePrice).toEqual(usd(11_000));
    // The paid statement is exactly as it was paid.
    expect((await statement()).body).toEqual(frozen);
  });

  it('refuses what cannot be a figure, an item of another sale, and another account', async () => {
    const belt = await item('Invented belt');
    const other = await item('Invented wallet');
    const sold = await markSold(belt.id, 2500);

    const future = await correct(sold.id, { soldAt: '2026-12-14T20:00:00Z' });
    expect(future.status).toBe(422);
    expect(future.error.fieldErrors).toEqual([
      { field: 'soldAt', message: 'must not be in the future' },
    ]);
    expect(future.error.message).toBe('The day it sold must be today or earlier, from 2000 on.');

    const negative = await correct(sold.id, {
      items: [
        { itemId: belt.id, salePrice: usd(-1) },
        { itemId: belt.id, salePrice: usd(100) },
      ],
      shippingCost: usd(-5),
    });
    expect(negative.status).toBe(422);
    expect(fieldsOf(negative)).toEqual(['items[0].salePrice', 'items[1]', 'shippingCost']);

    const notInIt = await correct(sold.id, { items: [{ itemId: other.id, salePrice: usd(100) }] });
    expect(notInIt.status).toBe(422);
    expect(notInIt.error.message).toBe('That item is not in this sale.');

    expect((await correct(sold.id, {})).status).toBe(422);
    expect(
      (
        await api.call('correctSale', {
          token,
          params: { saleId: sold.id },
          query: { timeZone: 'Mars/Olympus' },
          body: { shippingCost: usd(100) },
        })
      ).status,
    ).toBe(422);

    const stranger = await correct(sold.id, { shippingCost: usd(100) }, { as: strangerToken });
    expect(stranger.status).toBe(404);
    // After every refusal the sale is as she marked it.
    expect((await getSale(sold.id)).body).toMatchObject({ salePrice: usd(2500) });
    expect(await audits(sold.id)).toEqual([]);
  });
});

/** Cents as the digits after the dollar sign: `1.94`. */
function dollarsOf(cents: number): string {
  return `${String(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, '0')}`;
}
