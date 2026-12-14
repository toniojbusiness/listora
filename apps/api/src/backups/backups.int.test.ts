/**
 * Backups against a real Postgres (docs/features/backups.md): the small backup's sheets under
 * client numbers and codes with no person's details anywhere in it, the full backup's clients,
 * payouts, descriptions, and photos, the same money as the statements show, photos that can be
 * read and checked, and other accounts kept out. Every client, item, and amount is invented.
 */
import { sha256Hex } from '@listora/shared';
import sharp from 'sharp';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { Tenant } from '../tenancy.ts';
import { createTestApi, fieldsOf, type TestApi } from '../test-support.ts';
import { everyWord, fileNamed, readCsv, readSheet, sheetHeader } from './test-support.ts';

const OWNER = 'backups.owner@example.com';
const STRANGER = 'backups.stranger@example.com';
const NEW_YORK = 'America/New_York';
/** The seller's today: December 13, 2026 in New York. */
const NOW = Date.parse('2026-12-13T20:00:00Z');
const ZONE = { timeZone: NEW_YORK };

/**
 * What says who a client is, or was written about them: none of it may be in the small backup,
 * in a photo's path, or in a log line.
 */
const PERSONAL = [
  'Zelda',
  'Quimby',
  'Otto',
  'Marlowe',
  '010-0199',
  '010-0142',
  'zelda.quimby',
  'otto.marlowe',
  '@zelda-q',
  '@otto-m',
  'handed over at the market',
] as const;

const usd = (amountCents: number) => ({ amountCents, currency: 'USD' as const });

async function jpeg(seed: number): Promise<Uint8Array> {
  return new Uint8Array(
    await sharp({
      create: { width: 640, height: 480, channels: 3, background: { r: seed % 256, g: 40, b: 90 } },
    })
      .jpeg({ quality: 80 })
      .toBuffer(),
  );
}

describe('backups (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let tenant: Tenant;
  let strangerToken: string;
  let zeldaId: string;
  let soldCoatId: string;
  let order = 0;
  let seed = 0;

  async function item(
    details: { title?: string; description?: string; brand?: string },
    owner?: { ownership: 'own' } | { ownership: 'client'; clientId: string; pickupId?: string },
  ) {
    const created = await api.call('createItem', {
      token,
      body: { details, ...(owner === undefined ? {} : { owner }) },
    });
    expect(created.status).toBe(201);
    return created.body;
  }

  async function photo(itemId: string): Promise<void> {
    seed += 1;
    const uploadFileId = await api.uploads.add(tenant, { bytes: await jpeg(seed) });
    const added = await api.call('addItemPhoto', {
      token,
      params: { itemId },
      body: { uploadFileId, role: 'front', width: 640, height: 480 },
    });
    expect(added.status).toBe(201);
  }

  /** A sale written as the intake leaves it, of one item, with the item marked sold. */
  async function sale(options: {
    itemId: string;
    soldAt: string;
    priceCents: number;
    feeCents: number;
    estimated?: boolean;
  }): Promise<void> {
    const soldAt = new Date(options.soldAt);
    order += 1;
    const row = await api.db
      .insertInto('sale')
      .values({
        account_id: tenant.accountId,
        marketplace: 'depop',
        external_order_id: `invented-order-${String(order)}`,
        sold_at: soldAt,
        shipping_charged_cents: 0,
        shipping_cost_cents: null,
        detection_source: 'manual',
        status: 'confirmed',
        confirmed_at: soldAt,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await api.db
      .insertInto('sale_item')
      .values({
        account_id: tenant.accountId,
        sale_id: row.id,
        marketplace: 'depop',
        item_id: options.itemId,
        sale_price_cents: options.priceCents,
      })
      .execute();
    await api.db
      .insertInto('fee_line')
      .values({
        account_id: tenant.accountId,
        sale_id: row.id,
        kind: 'marketplace',
        amount_cents: options.feeCents,
        source: options.estimated === true ? 'estimated' : 'actual',
      })
      .execute();
    await api.db
      .updateTable('inventory_item')
      .set({ status: 'sold' })
      .where('id', '=', options.itemId)
      .execute();
  }

  const small = (as = token, query: Record<string, string> = ZONE) =>
    api.call('getSmallBackup', { token: as, query });
  const full = (as = token, query: Record<string, string> = ZONE) =>
    api.call('getFullBackup', { token: as, query });

  beforeAll(async () => {
    api = await createTestApi('backups');
    api.clock.now = NOW;
    token = await api.signIn(OWNER);
    tenant = await api.tenantOf(OWNER);
    strangerToken = await api.signIn(STRANGER);

    const zelda = await api.call('createClient', {
      token,
      body: {
        name: 'Zelda Quimby',
        codeLetters: 'ZQ',
        phone: '+1 (555) 010-0199',
        email: 'zelda.quimby@example.com',
        updateCadence: 'weekly',
        payoutMethod: { label: 'Venmo', handle: '@zelda-q' },
      },
    });
    expect(zelda.status).toBe(201);
    zeldaId = zelda.body.id;
    const otto = await api.call('createClient', {
      token,
      body: {
        name: 'Otto Marlowe',
        codeLetters: 'OM',
        phone: '+1 (555) 010-0142',
        email: 'otto.marlowe@example.com',
        payoutMethod: { label: 'Zelle', handle: '@otto-m' },
      },
    });
    expect(otto.status).toBe(201);
    // Added before every sale here: a sale counts for a client only from the day they were added.
    await sql`update client set created_at = '2026-01-01T00:00:00Z' where account_id = ${tenant.accountId}`.execute(
      api.db,
    );
    const pickup = await api.call('createClientPickup', {
      token,
      params: { clientId: zeldaId },
      body: { pickedUpOn: '2026-11-02' },
    });
    expect(pickup.status).toBe(201);

    // ZQ001: Zelda's, still here, with two photos.
    const shirt = await item(
      { title: 'Invented linen shirt', description: 'A relaxed linen shirt, worn twice.' },
      { ownership: 'client', clientId: zeldaId, pickupId: pickup.body.id },
    );
    await photo(shirt.id);
    await photo(shirt.id);
    // Live on two marketplaces, and a third listing that ended.
    await api.db
      .insertInto('marketplace_listing')
      .values(
        (['poshmark', 'depop', 'mercari'] as const).map((marketplace) => ({
          account_id: tenant.accountId,
          item_id: shirt.id,
          marketplace,
          status: marketplace === 'mercari' ? ('ended' as const) : ('active' as const),
        })),
      )
      .execute();
    // ZQ002: Zelda's, sold in November for $100 with $10 of fees, and paid out. Its photo stays out.
    const coat = await item(
      { title: 'Invented wool coat' },
      { ownership: 'client', clientId: zeldaId, pickupId: pickup.body.id },
    );
    soldCoatId = coat.id;
    await photo(coat.id);
    // OM001: Otto's, sold in December for $200 on estimated fees: 50/50, and not final.
    const bag = await item(
      { title: 'Invented leather bag' },
      { ownership: 'client', clientId: otto.body.id },
    );
    // The seller's own: one still here with a photo, one sold in December.
    const jacket = await item(
      { title: 'Invented denim jacket: "Big E" / 1970s', brand: 'Invented Brand' },
      { ownership: 'own' },
    );
    await photo(jacket.id);
    const tee = await item({ title: 'Invented band tee' }, { ownership: 'own' });
    await api.db
      .updateTable('inventory_item')
      .set({ cost_cents: 10_00 })
      .where('id', '=', tee.id)
      .execute();
    // One from before clients, not sorted yet.
    await item({ title: 'Invented scarf' });
    await api.photoJobs.runAll();

    await sale({
      itemId: coat.id,
      soldAt: '2026-11-10T15:00:00Z',
      priceCents: 100_00,
      feeCents: 10_00,
    });
    const paid = await api.call('payClientStatement', {
      token,
      params: { clientId: zeldaId, month: '2026-11' },
      body: {
        paidOn: '2026-12-01',
        ...ZONE,
        expectedTotal: usd(36_00),
        note: 'handed over at the market',
      },
    });
    expect(paid.status).toBe(201);
    await sale({
      itemId: bag.id,
      soldAt: '2026-12-05T15:00:00Z',
      priceCents: 200_00,
      feeCents: 20_00,
      estimated: true,
    });
    await sale({
      itemId: tee.id,
      soldAt: '2026-12-01T15:00:00Z',
      priceCents: 50_00,
      feeCents: 5_00,
    });

    for (const body of [
      {
        incurredOn: '2026-11-03',
        category: 'Supplies',
        description: 'Invented poly mailers',
        amount: usd(12_50),
      },
      { incurredOn: '2026-12-02', category: 'Mileage', miles: 14 },
    ]) {
      expect((await api.call('createExpense', { token, body })).status).toBe(201);
    }
  });

  afterAll(async () => {
    await api.close();
  });

  describe('the small backup', () => {
    it('holds the sheets, named for the day, and no photo', async () => {
      const backup = await small();
      expect(backup.status).toBe(200);
      expect(backup.body.fileName).toBe('Listora records 2026-12-13.zip');
      expect(backup.body.madeOn).toBe('2026-12-13');
      expect(backup.body.files.map((file) => file.name)).toEqual([
        'Read me.txt',
        'Items.csv',
        'Sales.csv',
        'Client money.csv',
        'Statements.csv',
        'Take-home.csv',
        'Expenses.csv',
        'Clients.csv',
        'Pickups.csv',
        'Deal.csv',
      ]);
      expect(backup.body.photos).toEqual([]);
      expect(backup.body.photoCount).toBe(0);
    });

    it("holds no client's name, phone, email, payout handle, or payout note anywhere", async () => {
      const words = everyWord((await small()).body);
      for (const personal of PERSONAL) expect(words).not.toContain(personal);
      // Numbers and codes are what name them.
      expect(words).toContain('Client 1');
      expect(words).toContain('ZQ001');
      expect(words).toContain('OM001');
    });

    it('never holds a system code', async () => {
      const skus = await api.db
        .selectFrom('inventory_item')
        .select('sku')
        .where('account_id', '=', tenant.accountId)
        .execute();
      expect(skus.length).toBeGreaterThan(0);
      for (const backup of [await small(), await full()]) {
        const words = everyWord(backup.body);
        for (const { sku } of skus) expect(words).not.toContain(sku);
      }
    });

    it('lists every item with whose it is, its code, and its pickup', async () => {
      const { files } = (await small()).body;
      const rows = readSheet(fileNamed(files, 'Items.csv'));
      expect(rows.map((row) => [row['Client'], row['Code'], row['Title'], row['Status']])).toEqual([
        ['Client 1', 'ZQ001', 'Invented linen shirt', 'Draft'],
        ['Client 1', 'ZQ002', 'Invented wool coat', 'Sold'],
        ['Client 2', 'OM001', 'Invented leather bag', 'Sold'],
        ['My own', '', 'Invented denim jacket: "Big E" / 1970s', 'Draft'],
        ['My own', '', 'Invented band tee', 'Sold'],
        ['', '', 'Invented scarf', 'Draft'],
      ]);
      expect(rows[0]).toMatchObject({
        'Pickup day': '2026-11-02',
        'Listed on': 'Depop, Poshmark',
      });
      expect(rows[1]?.['Listed on']).toBe('');
      // The row's own clock, not the test's.
      expect(rows[0]?.['Added on']).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(rows[2]?.['Pickup day']).toBe('');
      expect(rows[4]?.['Cost']).toBe('10.00');
      // The personal columns are the full backup's.
      const header = sheetHeader(fileNamed(files, 'Items.csv'));
      expect(header).not.toContain('Client name');
      expect(header).not.toContain('Description');
      expect(header).not.toContain('Photos');
    });

    it("shows each client line's split as the statement does", async () => {
      const { files } = (await small()).body;
      const rows = readSheet(fileNamed(files, 'Client money.csv'));
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        Client: 'Client 1',
        Code: 'ZQ002',
        What: 'Sale',
        Day: '2026-11-10',
        Marketplace: 'Depop',
        'Sale price': '100.00',
        Fees: '10.00',
        Net: '90.00',
        'Client share %': '40',
        'Client share': '36.00',
        'Your share': '54.00',
        'Fees from': 'The marketplace',
        Statement: '2026-11',
        'Paid on': '2026-12-01',
      });
      // Over $150, so 50/50; from estimated fees, so not final and on no statement yet.
      expect(rows[1]).toMatchObject({
        Client: 'Client 2',
        Code: 'OM001',
        'Sale price': '200.00',
        Net: '180.00',
        'Client share %': '50',
        'Client share': '90.00',
        'Your share': '90.00',
        'Fees from': 'Estimate, not final',
        Statement: '',
        'Paid on': '',
      });
    });

    it('lists each paid statement and what each client is owed now', async () => {
      const { files } = (await small()).body;
      const rows = readSheet(fileNamed(files, 'Statements.csv'));
      expect(rows).toHaveLength(2);
      expect(rows[0]).toMatchObject({
        Client: 'Client 1',
        Month: '2026-11',
        Status: 'Paid',
        Items: '1',
        'Client total': '36.00',
        'Your total': '54.00',
        'Paid on': '2026-12-01',
        'Amount paid': '36.00',
      });
      expect(rows[1]).toMatchObject({
        Client: 'Client 2',
        Month: '2026-12',
        Status: 'Not paid yet',
        Items: '1',
        'Items with estimated fees': '1',
        'Client total': '90.00',
        'Paid on': '',
        'Amount paid': '',
      });
      const header = sheetHeader(fileNamed(files, 'Statements.csv'));
      expect(header).not.toContain('Paid by');
      expect(header).not.toContain('Payout handle');
      expect(header).not.toContain('Note');
    });

    it("gives the seller's take-home by month, as the Money screen does", async () => {
      const { files } = (await small()).body;
      expect(readSheet(fileNamed(files, 'Take-home.csv'))).toEqual([
        {
          Month: '2026-11',
          'Client items sold': '1',
          'Your share': '54.00',
          "Clients' share": '36.00',
          'Own items sold': '0',
          'Own profit': '0.00',
          Supplies: '12.50',
          'Take-home': '41.50',
          Final: 'Yes',
        },
        {
          Month: '2026-12',
          'Client items sold': '1',
          'Your share': '90.00',
          "Clients' share": '90.00',
          'Own items sold': '1',
          // $50, minus $5 of fees and the $10 it cost.
          'Own profit': '35.00',
          Supplies: '0.00',
          'Take-home': '125.00',
          Final: 'No, some fees are estimates',
        },
      ]);
      for (const month of ['2026-11', '2026-12']) {
        const screen = await api.call('getTakeHome', { token, query: { ...ZONE, month } });
        const row = readSheet(fileNamed(files, 'Take-home.csv')).find(
          (candidate) => candidate['Month'] === month,
        );
        expect(row?.['Take-home']).toBe((screen.body.takeHome.amountCents / 100).toFixed(2));
      }
    });

    it('lists the sales, the expenses, the clients by number, the pickups, and the deal', async () => {
      const { files } = (await small()).body;
      const sales = readSheet(fileNamed(files, 'Sales.csv'));
      expect(
        sales.map((row) => [row['Sold on'], row['Client'], row['Code'], row['Sale price']]),
      ).toEqual([
        ['2026-11-10', 'Client 1', 'ZQ002', '100.00'],
        ['2026-12-01', 'My own', '', '50.00'],
        ['2026-12-05', 'Client 2', 'OM001', '200.00'],
      ]);
      // A client's coat has no cost of hers: $90.00 left after fees, $36.00 of it the client's,
      // as her paid statement and the sales export say.
      expect(sales[0]).toMatchObject({
        Fees: '10.00',
        'Cost of goods': '',
        'Profit before the split': '90.00',
        'Client share': '36.00',
        'You keep': '54.00',
      });
      expect(sales[0]).not.toHaveProperty('Profit');
      // Her own: all of the profit is hers.
      expect(sales[1]).toMatchObject({
        Fees: '5.00',
        'Cost of goods': '10.00',
        'Profit before the split': '35.00',
        'Client share': '',
        'You keep': '35.00',
      });
      // Estimated fees are never shown as the marketplace's own, and nothing is split on them.
      expect(sales[2]).toMatchObject({
        Fees: '',
        'Fees from': 'Estimate, not final',
        'Cost of goods': '',
        'Profit before the split': '',
        'Client share': '',
        'You keep': '',
      });

      expect(readSheet(fileNamed(files, 'Expenses.csv'))).toEqual([
        {
          Date: '2026-11-03',
          Category: 'Supplies',
          Description: 'Invented poly mailers',
          Miles: '',
          Amount: '12.50',
        },
        { Date: '2026-12-02', Category: 'Mileage', Description: '', Miles: '14', Amount: '' },
      ]);
      expect(readSheet(fileNamed(files, 'Clients.csv'))).toEqual([
        { Client: 'Client 1', 'Code letters': 'ZQ', Color: 'coral', Updates: 'Weekly', Items: '2' },
        {
          Client: 'Client 2',
          'Code letters': 'OM',
          Color: 'tangerine',
          Updates: 'Before payday',
          Items: '1',
        },
      ]);
      expect(readSheet(fileNamed(files, 'Pickups.csv'))).toEqual([
        { Client: 'Client 1', 'Pickup day': '2026-11-02', Items: '2' },
      ]);
      expect(readSheet(fileNamed(files, 'Deal.csv'))).toEqual([
        {
          'In effect from': 'The start',
          'Client share %': '40',
          'Higher share for items over': '150.00',
          'Client share % over that': '50',
          'A return after payout': "Comes off the client's next payment",
        },
      ]);
    });

    it('says what it is in a note anyone can read', async () => {
      const { files } = (await small()).body;
      const note = fileNamed(files, 'Read me.txt');
      expect(note.rowCount).toBe(0);
      expect(note.content).toContain('Made on 2026-12-13 (America/New_York).');
      expect(note.content).toContain("It holds no client's name, phone number, or email address.");
      expect(note.content).toContain('- Items.csv: ');
      expect(note.content).toContain('It cannot be loaded back in.');
      expect(note.content).not.toContain('Photos');
      // Notepad needs CRLF.
      expect(note.content.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/);
    });

    it('counts the days in the time zone asked for', async () => {
      // 20:00 UTC on the 13th is already the 14th in Auckland.
      const backup = await small(token, { timeZone: 'Pacific/Auckland' });
      expect(backup.body.madeOn).toBe('2026-12-14');
      expect(backup.body.fileName).toBe('Listora records 2026-12-14.zip');
    });
  });

  describe('the full backup', () => {
    it("adds who each client is, how they were paid, and each item's description", async () => {
      const backup = await full();
      expect(backup.status).toBe(200);
      expect(backup.body.fileName).toBe('Listora full backup 2026-12-13.zip');
      const { files } = backup.body;
      expect(readSheet(fileNamed(files, 'Clients.csv'))).toEqual([
        {
          Client: 'Client 1',
          'Client name': 'Zelda Quimby',
          'Code letters': 'ZQ',
          Color: 'coral',
          // A cell that starts with a plus sign would run as a formula, so it starts with an apostrophe.
          Phone: "'+1 (555) 010-0199",
          Email: 'zelda.quimby@example.com',
          Updates: 'Weekly',
          'Paid by': 'Venmo',
          'Payout handle': "'@zelda-q",
          Items: '2',
        },
        {
          Client: 'Client 2',
          'Client name': 'Otto Marlowe',
          'Code letters': 'OM',
          Color: 'tangerine',
          Phone: "'+1 (555) 010-0142",
          Email: 'otto.marlowe@example.com',
          Updates: 'Before payday',
          'Paid by': 'Zelle',
          'Payout handle': "'@otto-m",
          Items: '1',
        },
      ]);
      expect(readSheet(fileNamed(files, 'Statements.csv'))[0]).toMatchObject({
        Client: 'Client 1',
        'Client name': 'Zelda Quimby',
        'Paid by': 'Venmo',
        'Payout handle': "'@zelda-q",
        Note: 'handed over at the market',
      });
      const items = readSheet(fileNamed(files, 'Items.csv'));
      expect(items[0]).toMatchObject({
        Client: 'Client 1',
        'Client name': 'Zelda Quimby',
        Code: 'ZQ001',
        Description: 'A relaxed linen shirt, worn twice.',
      });
      expect(items[3]).toMatchObject({ Client: 'My own', 'Client name': '' });
      for (const name of ['Sales.csv', 'Client money.csv', 'Pickups.csv']) {
        expect(readSheet(fileNamed(files, name))[0]?.['Client name'], name).toBe('Zelda Quimby');
      }
      expect(fileNamed(files, 'Read me.txt').content).toContain(
        'Listora does not\r\nknow that password and cannot recover it',
      );
    });

    it('lists the photos of the items still here, in folders named by number and code', async () => {
      const backup = await full();
      const paths = backup.body.photos.map((entry) => entry.path);
      expect(paths[0]).toBe('Photos/Client 1/ZQ001/1.jpg');
      expect(paths[1]).toBe('Photos/Client 1/ZQ001/2.jpg');
      expect(paths[2]).toMatch(
        /^Photos\/My own\/Invented denim jacket Big E 1970s [0-9a-f]{6}\/1\.jpg$/,
      );
      // The sold coat's photo is not in it.
      expect(paths).toHaveLength(3);
      expect(backup.body.photoCount).toBe(3);
      // A locked zip still shows its file names, so no path names a person.
      for (const personal of PERSONAL) expect(paths.join('\n')).not.toContain(personal);

      // An item's row names the folder its photos are in; an item without photos names none.
      const items = readSheet(fileNamed(backup.body.files, 'Items.csv'));
      expect(items[0]?.['Photos']).toBe('Photos/Client 1/ZQ001');
      expect(`${items[3]?.['Photos'] ?? ''}/1.jpg`).toBe(paths[2]);
      expect(items[1]?.['Photos']).toBe('');
      expect(items[5]?.['Photos']).toBe('');
      expect(fileNamed(backup.body.files, 'Read me.txt').content).toContain(
        '- Photos: 3 photos of the items you still have',
      );
    });

    it('gives each photo a URL that answers with exactly the bytes it names', async () => {
      const backup = await full();
      for (const entry of backup.body.photos) {
        const response = await api.app.inject({ method: 'GET', url: new URL(entry.url).pathname });
        expect(response.statusCode, entry.path).toBe(200);
        expect(response.rawPayload.length).toBe(entry.byteSize);
        expect(sha256Hex(response.rawPayload)).toBe(entry.sha256);
        expect(response.headers['content-type']).toBe('image/jpeg');
      }
    });

    it('leaves out a photo that is still being processed', async () => {
      await photo(soldCoatId);
      const shirt = await api.db
        .selectFrom('inventory_item')
        .select('id')
        .where('client_code', '=', 'ZQ001')
        .executeTakeFirstOrThrow();
      await photo(shirt.id);
      expect((await full()).body.photos).toHaveLength(3);
      await api.photoJobs.runAll();
      const after = await full();
      expect(after.body.photos.map((entry) => entry.path).slice(0, 3)).toEqual([
        'Photos/Client 1/ZQ001/1.jpg',
        'Photos/Client 1/ZQ001/2.jpg',
        'Photos/Client 1/ZQ001/3.jpg',
      ]);
      expect(after.body.photoCount).toBe(4);
    });
  });

  describe("the clients' signed agreements", () => {
    /** A small whole PDF file, invented. */
    const pdf = (words: string): Uint8Array =>
      new TextEncoder().encode(`%PDF-1.4\n1 0 obj\n<< /Title (${words}) >>\nendobj\n%%EOF\n`);

    async function page(clientId: string, bytes: Uint8Array) {
      const added = await api.call('addClientAgreementPage', {
        token,
        params: { clientId },
        body: { dataBase64: Buffer.from(bytes).toString('base64') },
      });
      expect(added.status).toBe(201);
      return added.body;
    }

    it('are in the full backup only: named by client number, each read signed in, and never in the small one', async () => {
      const before = await full();
      expect(before.body.agreementPages).toEqual([]);
      expect(fileNamed(before.body.files, 'Read me.txt').content).not.toContain('Agreements');

      const first = await page(zeldaId, await jpeg(200));
      const second = await page(zeldaId, pdf('invented agreement, page two'));
      const saved = await api.call('replaceClientAgreement', {
        token,
        params: { clientId: zeldaId },
        body: { pageIds: [first.id, second.id] },
      });
      expect(saved.status).toBe(200);
      // A page uploaded and never saved is no part of an agreement, so of no backup.
      const otto = (await api.call('listClients', { token })).body.data[1];
      const unsaved = await page(otto?.id ?? '', pdf('never saved'));

      const backup = await full();
      expect(backup.body.agreementPages).toEqual([
        {
          path: 'Agreements/Client 1/Page 1.jpg',
          clientId: zeldaId,
          pageId: first.id,
          byteSize: first.byteSize,
          sha256: first.sha256,
        },
        {
          path: 'Agreements/Client 1/Page 2.pdf',
          clientId: zeldaId,
          pageId: second.id,
          byteSize: second.byteSize,
          sha256: second.sha256,
        },
      ]);
      expect(fileNamed(backup.body.files, 'Read me.txt').content).toContain(
        "- Agreements: 2 pages of your clients' signed agreements, one folder per client.",
      );
      // The photos are as they were: an agreement page is never one of them, and has no URL.
      expect(backup.body.photos).toEqual((await full()).body.photos);
      expect(JSON.stringify(backup.body.agreementPages)).not.toContain('http');
      for (const personal of PERSONAL) {
        expect(JSON.stringify(backup.body.agreementPages)).not.toContain(personal);
      }

      // Each page is read as the signed-in seller, and is exactly the file the backup names.
      for (const entry of backup.body.agreementPages) {
        const params = { clientId: entry.clientId, agreementPageId: entry.pageId };
        const file = await api.call('getClientAgreementPage', { token, params });
        expect(file.status, entry.path).toBe(200);
        const bytes = Buffer.from(file.body.dataBase64, 'base64');
        expect(bytes.byteLength).toBe(entry.byteSize);
        expect(sha256Hex(bytes)).toBe(entry.sha256);
        expect((await api.call('getClientAgreementPage', { params })).status).toBe(401);
        expect(
          (await api.call('getClientAgreementPage', { token: strangerToken, params })).status,
        ).toBe(404);
      }

      // The small backup, made to email, holds none of it.
      const emailed = await small();
      expect(emailed.body.agreementPages).toEqual([]);
      const words = everyWord(emailed.body);
      for (const secret of [
        'Agreements',
        'agreement, page two',
        first.id,
        second.id,
        unsaved.id,
        first.sha256,
        second.sha256,
      ]) {
        expect(words).not.toContain(secret);
      }
      expect((await full(strangerToken)).body.agreementPages).toEqual([]);
    });
  });

  describe('every backup', () => {
    it('is sheets a spreadsheet app reads: a header, and rows as long as it', async () => {
      for (const backup of [await small(), await full()]) {
        for (const file of backup.body.files.filter((candidate) =>
          candidate.name.endsWith('.csv'),
        )) {
          const rows = readCsv(file.content);
          expect(rows.length, file.name).toBe(file.rowCount + 1);
          expect(
            rows[0]?.every((title) => title !== ''),
            file.name,
          ).toBe(true);
        }
      }
    });

    it("holds nothing of another account, and an empty account's sheets keep their headers", async () => {
      for (const backup of [await small(strangerToken), await full(strangerToken)]) {
        expect(backup.status).toBe(200);
        const words = everyWord(backup.body);
        for (const word of [...PERSONAL, 'ZQ001', 'OM001', 'Invented']) {
          expect(words).not.toContain(word);
        }
        expect(backup.body.photos).toEqual([]);
        for (const file of backup.body.files.filter((candidate) =>
          candidate.name.endsWith('.csv'),
        )) {
          // The deal is the standard one until the seller records their own.
          expect(file.rowCount, file.name).toBe(file.name === 'Deal.csv' ? 1 : 0);
          expect(sheetHeader(file).length, file.name).toBeGreaterThanOrEqual(3);
        }
      }
      const emptyItems = sheetHeader(
        fileNamed((await full(strangerToken)).body.files, 'Items.csv'),
      );
      expect(emptyItems).toEqual(sheetHeader(fileNamed((await full()).body.files, 'Items.csv')));
      const emptySmall = sheetHeader(
        fileNamed((await small(strangerToken)).body.files, 'Clients.csv'),
      );
      expect(emptySmall).toEqual(sheetHeader(fileNamed((await small()).body.files, 'Clients.csv')));
    });

    it('needs a sign-in and a time zone the server knows', async () => {
      expect((await api.call('getSmallBackup', { query: ZONE })).status).toBe(401);
      expect((await api.call('getFullBackup', { query: ZONE })).status).toBe(401);
      for (const backup of [
        await small(token, { timeZone: 'Mars/Olympus' }),
        await full(token, { timeZone: 'Mars/Olympus' }),
      ]) {
        expect(backup.status).toBe(422);
        expect(fieldsOf(backup)).toEqual(['timeZone']);
      }
      expect((await api.call('getSmallBackup', { token })).status).toBe(422);
    });

    it('writes nothing about a client to the log', async () => {
      await full();
      await small();
      const logged = JSON.stringify(api.logLines);
      for (const personal of PERSONAL) expect(logged).not.toContain(personal);
    });
  });
});
