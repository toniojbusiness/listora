/**
 * Today's packing flow, end to end as the installed iPad app runs it (the build at commit
 * a4e732bd, which cannot be updated for now): real Postgres, the API's own routes, the fake Depop
 * site, and the phone runtime in headless Chromium for the device's web view. Two listings sell
 * on Depop; the device reads the sales and their shipping labels; the seller opens Pack orders
 * and packs both, one with its label and its item's sticker, one with its label alone, and a
 * second copy of the first label is stopped.
 *
 * Every call is made with the fields that build sends and no other, and every answer is held to
 * `installed-app-packing.golden.json`, which was recorded from the server as it was before the
 * pulling stage (docs/features/pack-check.md, "Pulling"). So the answers that build gets are the
 * same to the letter: its packing session works exactly as before against a server that also
 * knows pulls.
 *
 * To record the file again (only when today's flow is meant to change):
 * `LISTORA_RECORD_GOLDEN=1 npx vitest run --project integration <this file>`.
 */
import { readFile, writeFile } from 'node:fs/promises';

import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { DOUBLE_PRINT } from '@listora/pack-check/testing';

import { openShop, type Shop } from '../sync/open-app-test-support.ts';

const GOLDEN = new URL('installed-app-packing.golden.json', import.meta.url);
const HOUR = 3_600_000;

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const SKU = /\b[A-Z]{2,4}-\d{6}\b/g;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const LOCAL_ORIGIN = /https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/g;

/**
 * An answer with what differs from run to run named instead: ids and system codes by the order
 * they first appear in, times, and the local servers' ports. Everything the seller reads, every
 * field's name, and every other value stays as the server sent it.
 */
function recorder() {
  const names = new Map<string, string>();
  const named = (kind: string, value: string) => {
    const known = names.get(value);
    if (known !== undefined) return known;
    const count = [...names.values()].filter((name) => name.startsWith(`<${kind} `)).length;
    const name = `<${kind} ${String(count + 1)}>`;
    names.set(value, name);
    return name;
  };
  const text = (value: string): string => {
    if (TIME.test(value)) return '<time>';
    return value
      .replaceAll(UUID, (id) => named('id', id))
      .replaceAll(SKU, (sku) => named('code', sku))
      .replaceAll(LOCAL_ORIGIN, '<local>');
  };
  const shape = (value: unknown): unknown => {
    if (typeof value === 'string') return text(value);
    if (Array.isArray(value)) return value.map(shape);
    if (typeof value === 'object' && value !== null) {
      return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shape(inner)]));
    }
    return value;
  };
  const steps: { step: string; status: number; body: unknown }[] = [];
  return {
    steps,
    add(step: string, answer: { status: number; body: unknown }) {
      steps.push({ step, status: answer.status, body: shape(answer.body) });
    },
  };
}

describe("today's packing flow, as the installed app runs it (real Postgres, the fake Depop site, the phone runtime in headless Chromium)", () => {
  let shop: Shop;
  let scarf: string;
  let jacket: string;

  beforeAll(async () => {
    shop = await openShop('installed_pack', {});
    scarf = shop.site.seed({ seller: shop.seller, description: 'Wool scarf.', priceCents: 1500 });
    jacket = shop.site.seed({
      seller: shop.seller,
      description: 'Denim jacket.',
      priceCents: 4200,
    });
  }, 60_000);

  afterAll(async () => {
    await shop.close();
  }, 60_000);

  it('answers every call of the session as it did before pulls existed', async () => {
    const { api, site, token } = shop;
    const record = recorder();

    // The seller opens the app, which brings in her two Depop listings, and turns Pack check on.
    expect((await api.call('requestSync', { token })).status).toBe(200);
    await shop.settle();
    record.add(
      'Settings: turn Pack check on',
      await api.call('replacePackCheckSettings', { token, body: { enabled: true } }),
    );

    // Two buyers buy on Depop, each with a shipping label there.
    site.sell(scarf, new Date(api.clock.now - 2 * HOUR), {
      trackingNumber: DOUBLE_PRINT.trackingA,
      buyerFirstName: 'Sarah',
      labelFile: true,
    });
    site.sell(jacket, new Date(api.clock.now - HOUR), {
      trackingNumber: DOUBLE_PRINT.trackingB,
      buyerFirstName: 'Dana',
    });
    // Minutes later she taps Sync now: the device reads the sales, the worker records them, and
    // the device reads the labels of the orders that now wait.
    await sql`
      update sale_check_schedule set last_started_at = last_started_at - interval '3 minutes'
      where account_id = ${shop.accountId}
    `.execute(api.db);
    expect((await api.call('requestSync', { token })).status).toBe(200);
    await shop.settle();

    // Pack orders opens (`PackOrdersModel.refresh`): the list, the labels still to read, the
    // device's reads, the list again.
    api.clock.now = Date.now();
    record.add('Pack orders: the list', await api.call('listPackOrders', { token }));
    record.add('Pack orders: ask for labels', await api.call('refreshPackLabels', { token }));
    await shop.app.runWaitingWork();
    const listed = await api.call('listPackOrders', { token });
    record.add('Pack orders: the list again', listed);
    expect(listed.status).toBe(200);
    const [second, first] = listed.body.data;
    if (first === undefined || second === undefined) throw new Error('two orders were expected');
    const sticker = `LISTORA:${first.items[0]?.sku ?? ''}`;

    // The first order (`PackSessionModel`): the label, then the item's sticker too, then Packed.
    record.add(
      'Order 1: scan its label',
      await api.call('checkPackScan', {
        token,
        query: { label: DOUBLE_PRINT.labelA, saleId: first.saleId },
      }),
    );
    record.add(
      "Order 1: scan its item's sticker too",
      await api.call('checkPackScan', {
        token,
        query: { label: DOUBLE_PRINT.labelA, sticker, saleId: first.saleId },
      }),
    );
    record.add(
      'Order 1: Packed',
      await api.call('packOrder', {
        token,
        params: { saleId: first.saleId },
        body: { label: DOUBLE_PRINT.labelA, sticker },
      }),
    );

    // The second order: the printer's second copy of the first label is a red stop, a sticker
    // where the label goes says so, and its own label alone packs it.
    record.add(
      'Order 2: scan the second copy of the first label',
      await api.call('checkPackScan', {
        token,
        query: { label: DOUBLE_PRINT.labelACopy, saleId: second.saleId },
      }),
    );
    record.add(
      'Order 2: Packed anyway is refused',
      await api.call('packOrder', {
        token,
        params: { saleId: second.saleId },
        body: { label: DOUBLE_PRINT.labelACopy },
      }),
    );
    record.add(
      'Order 2: scan a sticker where the label goes',
      await api.call('checkPackScan', { token, query: { label: sticker, saleId: second.saleId } }),
    );
    record.add(
      'Order 2: scan its label',
      await api.call('checkPackScan', {
        token,
        query: { label: DOUBLE_PRINT.labelB, saleId: second.saleId },
      }),
    );
    record.add(
      'Order 2: Packed',
      await api.call('packOrder', {
        token,
        params: { saleId: second.saleId },
        body: { label: DOUBLE_PRINT.labelB },
      }),
    );

    // The sale's own screen, the list after the session, and Unpack this order.
    record.add(
      "Order 1: its sale's screen",
      await api.call('getPackOrder', { token, params: { saleId: first.saleId } }),
    );
    record.add('Pack orders: the list after packing', await api.call('listPackOrders', { token }));
    record.add(
      'Order 2: Unpack this order',
      await api.call('unpackOrder', { token, params: { saleId: second.saleId } }),
    );

    if (process.env['LISTORA_RECORD_GOLDEN'] === '1') {
      await writeFile(GOLDEN, `${JSON.stringify(record.steps, null, 2)}\n`);
    }
    const golden: unknown = JSON.parse(await readFile(GOLDEN, 'utf8'));
    expect(record.steps).toEqual(golden);
  }, 120_000);
});
