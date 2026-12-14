/**
 * The row each copied record becomes (docs/features/account-import.md, What is loaded). The
 * copy is invented at test time (`inventCopy`).
 */
import { beforeAll, describe, expect, it } from 'vitest';

import { parseCopy } from './copy.ts';
import type { AccountCopy, CopiedItem, CopiedListing } from './copy.ts';
import { CopyFormatError } from './json.ts';
import {
  expenseRow,
  feeLineRows,
  haulJoinTimes,
  itemRow,
  listingRefreshRow,
  listingRow,
  priceDropRuleRow,
  saleItemRows,
  saleRow,
  unknownDetails,
} from './rows.ts';
import { verifyCopy } from './source.ts';
import { inventCopy, memorySource } from './testing.ts';
import type { InventedCopy } from './testing.ts';

const ACCOUNT = '0190a000-0000-7000-8000-000000000001';

describe('the rows of a copy', () => {
  let invented: InventedCopy;
  let copy: AccountCopy;

  beforeAll(async () => {
    invented = await inventCopy();
    copy = parseCopy(await verifyCopy(memorySource(invented.files)));
  });

  const item = (id: string): CopiedItem => {
    const found = copy.items.find((candidate) => candidate.id === id);
    if (found === undefined) throw new Error('no such item in the invented copy');
    return found;
  };
  const listing = (id: string): CopiedListing => {
    const found = copy.listings.find((candidate) => candidate.id === id);
    if (found === undefined) throw new Error('no such listing in the invented copy');
    return found;
  };

  describe('an item', () => {
    it('keeps its id, its code as the system code, its times, and every detail', () => {
      const full = item(invented.fullItemId);
      const row = itemRow(full, { accountId: ACCOUNT, haulJoinedAt: undefined });
      expect(row).toMatchObject({
        id: invented.fullItemId,
        account_id: ACCOUNT,
        sku: 'IV-000001',
        status: 'listed',
        title: 'Invented wool coat',
        description: 'An invented coat, described for a test.',
        brand: 'Northwind',
        product_name: 'Harbor coat',
        style_number: 'NW-1042',
        rn_number: '12345',
        upc: '012345678905',
        department: 'women',
        category: 'clothing/outerwear/coats',
        size_label: 'M',
        size_system: 'letter',
        pattern: 'solid',
        condition: 'pre_owned_good',
        condition_notes: 'An invented note about wear.',
        purchase_date: '2026-09-20',
        purchase_source: 'Invented estate sale',
        colors: ['navy', 'cream'],
        materials: ['wool'],
        flaws: ['loose button'],
        keywords: ['invented', 'coat'],
        currency: 'USD',
        list_price_cents: 48_00,
        floor_price_cents: 30_00,
        cost_cents: 6_00,
        quantity: 1,
        storage_location_id: invented.binId,
        created_at: full.createdAt,
      });
    });

    it('arrives unsorted: no client, no client code, no pickup, not returned', () => {
      for (const copied of copy.items) {
        expect(itemRow(copied, { accountId: ACCOUNT, haulJoinedAt: undefined })).toMatchObject({
          ownership: 'unsorted',
          client_id: null,
          client_code: null,
          pickup_id: null,
          returned_on: null,
        });
      }
    });

    it('has no accepted analysis, since analyses are not loaded', () => {
      const row = itemRow(item(invented.fullItemId), {
        accountId: ACCOUNT,
        haulJoinedAt: undefined,
      });
      expect(row.accepted_analysis_id).toBeNull();
    });

    it('keeps only a refresh cadence of its own that is off', () => {
      const off = copy.items.filter((copied) => copied.refresh?.cadence === 'off');
      expect(off).toHaveLength(1);
      for (const copied of copy.items) {
        const row = itemRow(copied, { accountId: ACCOUNT, haulJoinedAt: undefined });
        expect(row.refresh_cadence).toBe(copied.refresh?.cadence === 'off' ? 'off' : null);
        expect(row.refresh_custom_hours).toBeNull();
      }
    });

    it('is refused when archived, naming the field the copy lacks', () => {
      const archived = { ...item(invented.fullItemId), status: 'archived' as const };
      expect(() => itemRow(archived, { accountId: ACCOUNT, haulJoinedAt: undefined })).toThrow(
        /inventory_item\.pre_archive_status/,
      );
    });

    it('names a detail the schema has no place for', () => {
      expect(unknownDetails(item(invented.fullItemId).details)).toEqual([]);
    });
  });

  describe("a haul's items", () => {
    it('join in the order their costs put them: the cent left over stays where it was', () => {
      const joined = haulJoinTimes(copy.hauls, copy.items);
      const order = [...invented.haulItemIds].sort(
        (a, b) => (joined.get(a)?.getTime() ?? 0) - (joined.get(b)?.getTime() ?? 0),
      );
      // The first of the three cost $2.51, the others $2.50.
      expect(order).toEqual(invented.haulItemIds);
      expect(new Set(invented.haulItemIds.map((id) => joined.get(id)?.getTime())).size).toBe(3);
      const row = itemRow(item(invented.haulItemIds[0] ?? ''), {
        accountId: ACCOUNT,
        haulJoinedAt: joined.get(invented.haulItemIds[0] ?? ''),
      });
      expect(row).toMatchObject({ haul_id: invented.haulId, cost_cents: 2_51 });
      expect(row.haul_joined_at).toEqual(joined.get(invented.haulItemIds[0] ?? ''));
    });
  });

  describe('a listing', () => {
    it('keeps its id, status, marketplace id, link, text, and times, on no connection', () => {
      const live = listing(invented.liveListing.id);
      expect(listingRow(live, ACCOUNT)).toMatchObject({
        id: invented.liveListing.id,
        item_id: invented.fullItemId,
        marketplace: 'depop',
        connection_id: null,
        status: 'active',
        external_listing_id: invented.liveListing.externalListingId,
        title: 'Invented wool coat, size M',
        price_cents: 48_00,
        category_ref: 'invented/coats',
        condition: 'pre_owned_good',
        listed_at: live.listedAt,
        last_verified_at: live.lastVerifiedAt,
        user_confirmed_at: null,
      });
    });

    it('is never marked as from an unlinked shop, so linking its marketplace takes it', () => {
      for (const copied of copy.listings) {
        expect(listingRow(copied, ACCOUNT).shop_unlinked_at).toBeNull();
      }
    });

    it('keeps the day the seller confirmed it by hand', () => {
      const confirmed = copy.listings.find((copied) => copied.userConfirmedAt !== undefined);
      expect(confirmed).toBeDefined();
      if (confirmed === undefined) return;
      expect(listingRow(confirmed, ACCOUNT).user_confirmed_at).toEqual(confirmed.userConfirmedAt);
    });

    it('arrives as unknown when an operation that is not loaded was changing it', () => {
      const live = listing(invented.liveListing.id);
      for (const status of ['queued', 'publishing', 'ending'] as const) {
        expect(listingRow({ ...live, status }, ACCOUNT).status).toBe('unknown');
      }
      expect(listingRow({ ...live, status: 'ended' }, ACCOUNT).status).toBe('ended');
    });
  });

  describe('a sale', () => {
    it('keeps its order number, times, shipping, and how it was found', () => {
      const shipped = copy.sales.find((sale) => sale.id === invented.shippedOrder.saleId);
      expect(shipped).toBeDefined();
      if (shipped === undefined) return;
      expect(saleRow(shipped, ACCOUNT)).toMatchObject({
        id: invented.shippedOrder.saleId,
        marketplace: 'depop',
        external_order_id: invented.shippedOrder.externalOrderId,
        status: 'shipped',
        detection_source: 'poll',
        shipping_charged_cents: 5_25,
        shipping_cost_cents: 4_10,
        shipped_at: shipped.shippedAt,
        inbound_event_id: null,
        sale_check_run_id: null,
      });
      expect(saleItemRows(shipped, ACCOUNT)).toMatchObject([
        { sale_id: shipped.id, marketplace: 'depop', sale_price_cents: 30_00 },
      ]);
      expect(feeLineRows(shipped, ACCOUNT)).toMatchObject([
        { kind: 'marketplace', source: 'actual', amount_cents: 3_45, sale_item_id: null },
      ]);
    });

    it('keeps an estimated fee as estimated, with its fee table', () => {
      const estimated = copy.sales.flatMap((sale) => feeLineRows(sale, ACCOUNT));
      expect(estimated).toContainEqual(
        expect.objectContaining({ source: 'estimated', fee_table_version: 'invented-2026-10' }),
      );
    });

    it('keeps the seller’s answer to relisting after a canceled sale', () => {
      const canceled = copy.sales.find((sale) => sale.status === 'canceled');
      expect(canceled).toBeDefined();
      if (canceled === undefined) return;
      expect(saleRow(canceled, ACCOUNT).canceled_at).toEqual(canceled.canceledAt);
      expect(saleItemRows(canceled, ACCOUNT)[0]).toMatchObject({ relist_decision: 'relisted' });
    });
  });

  describe('automation', () => {
    it('arrives switched off: the refresh setting keeps only its quiet window and time zone', () => {
      const setting = copy.settings.listingRefresh;
      expect(setting).toMatchObject({ cadence: 'custom', relistToRefresh: true });
      if (setting === undefined) return;
      expect(listingRefreshRow(setting)).toEqual({
        cadence: 'off',
        custom_hours: null,
        quiet_start: 22 * 60,
        quiet_end: 7 * 60,
        time_zone: 'America/New_York',
        relist_to_refresh: false,
      });
    });

    it('arrives switched off: every price drop rule is kept and none is enabled', () => {
      const rows = copy.priceDropRules.map((rule) => priceDropRuleRow(rule, ACCOUNT));
      expect(copy.priceDropRules.map((rule) => rule.enabled)).toEqual([true, false]);
      expect(rows.map((row) => row.enabled)).toEqual([false, false]);
      expect(rows).toMatchObject([
        { scope: 'item', item_id: invented.fullItemId, brand: null, brand_key: null, percent: 10 },
        { scope: 'brand', item_id: null, brand: 'Northwind', brand_key: 'northwind', percent: 15 },
      ]);
    });
  });

  describe('an expense', () => {
    it('is money spent or miles driven, never both', () => {
      expect(copy.expenses.map((expense) => expenseRow(expense, ACCOUNT))).toMatchObject([
        { kind: 'spend', amount_cents: 18_40, miles: null, sourcing_run_id: null },
        { kind: 'mileage', amount_cents: null, miles: 14 },
      ]);
    });

    it('with neither is refused', () => {
      const [spend] = copy.expenses;
      if (spend === undefined) throw new Error('the invented copy has an expense');
      expect(() => expenseRow({ ...spend, amountCents: undefined }, ACCOUNT)).toThrow(
        CopyFormatError,
      );
    });
  });
});
