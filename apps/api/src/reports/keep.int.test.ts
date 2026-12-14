/**
 * What the seller keeps in Reports, against a real Postgres (docs/features/reports.md): the
 * year, each month, and each marketplace lead a seller with clients with their own figure, the
 * sales file carries the same columns so a spreadsheet adds up to the screen, a figure that is
 * not final is left out, and a seller without clients gets the report and the file as they
 * always were. Invented clients and items throughout.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { consignmentShop, usd } from '../profit/keep-test-support.ts';
import { createTestApi, type TestApi } from '../test-support.ts';

const OWNER = 'reports.keep.owner@example.com';
const SOLO = 'reports.keep.solo@example.com';
const NEW_YORK = 'America/New_York';
const YEAR = { year: 2026, timeZone: NEW_YORK };
const NOW = Date.parse('2026-12-13T20:00:00Z');

/** The file's rows keyed by column name (RFC 4180, after the byte order mark). */
function records(content: string): Record<string, string>[] {
  const lines: string[][] = [];
  let line: string[] = [];
  let cell = '';
  let quoted = false;
  const text = content.slice(1);
  for (let index = 0; index < text.length; index += 1) {
    const char = text.charAt(index);
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') {
      line.push(cell);
      cell = '';
    } else if (char === '\r' && text[index + 1] === '\n') {
      line.push(cell);
      lines.push(line);
      line = [];
      cell = '';
      index += 1;
    } else cell += char;
  }
  const [header = [], ...rows] = lines;
  return rows.map((cells) =>
    Object.fromEntries(header.map((name, index) => [name, cells[index] ?? ''])),
  );
}

/** A column's cells added up, in cents; an empty cell adds nothing. */
function columnCents(rows: Record<string, string>[], column: string): number {
  return rows.reduce((total, row) => total + Math.round(Number(row[column] ?? 0) * 100), 0);
}

describe('what the seller keeps in Reports (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  let shop: ReturnType<typeof consignmentShop>;
  let janeId: string;
  let samId: string;
  let coatSale: string;
  let bootsSale: string;

  beforeAll(async () => {
    api = await createTestApi('reports_keep');
    api.clock.now = NOW;
    token = await api.signIn(OWNER);
    shop = consignmentShop(api, token, (await api.tenantOf(OWNER)).accountId, NEW_YORK);

    janeId = (await shop.client('Jane Roe')).id;
    samId = (await shop.client('Sam Poe')).id;
    const jacket = await shop.ownItem('Invented denim jacket', 12_00);
    await shop.sold(jacket.id, '2026-11-05T15:00:00Z', 40_00, 4_00);
    const coat = await shop.clientItem(janeId, 'Invented wool coat');
    coatSale = await shop.sold(coat.id, '2026-11-10T15:00:00Z', 100_00, 10_00);
    const boots = await shop.clientItem(janeId, 'Invented boots');
    bootsSale = await shop.sold(boots.id, '2026-11-12T15:00:00Z', 200_00, 20_00, 'poshmark');
    const skirt = await shop.clientItem(samId, 'Invented skirt');
    const vest = await shop.clientItem(samId, 'Invented vest');
    await shop.sale({
      soldAt: '2026-11-20T15:00:00Z',
      lines: [
        { itemId: skirt.id, priceCents: 90_00 },
        { itemId: vest.id, priceCents: 80_00 },
      ],
      fees: [{ amountCents: 17_00 }],
    });
    const supplies = await api.call('createExpense', {
      token,
      body: { incurredOn: '2026-11-15', category: 'Supplies', amount: usd(18_75) },
    });
    expect(supplies.status).toBe(201);
  });

  afterAll(async () => {
    await api.close();
  });

  const report = async (as = token) => {
    const response = await api.call('getYearReport', { token: as, query: YEAR });
    expect(response.status).toBe(200);
    return response.body;
  };

  const salesFile = async (as = token) => {
    const response = await api.call('exportSales', { token: as, query: YEAR });
    expect(response.status).toBe(200);
    const rows = records(response.body.content);
    expect(response.body.rowCount).toBe(rows.length);
    return rows;
  };

  const month = (year: Awaited<ReturnType<typeof report>>, name: string) =>
    year.months.find((row) => row.month === name)?.totals;

  it('leads the year, each month, and each marketplace with what she keeps', async () => {
    const year = await report();
    expect(year.total).toMatchObject({
      revenue: usd(510_00),
      fees: usd(51_00),
      // Only her own jacket has a cost; a client's item is never missing one.
      costOfGoods: usd(12_00),
      missingCostCount: 0,
      netProfit: usd(447_00),
      keep: {
        label: 'You keep',
        amount: usd(259_80),
        parts: [
          { label: 'Whole shop profit', amount: usd(447_00) },
          { label: "Clients' share", amount: usd(-187_20) },
        ],
        estimated: false,
      },
    });
    expect(month(year, '2026-11')?.keep?.amount).toEqual(usd(259_80));
    // A month with no sale keeps nothing, and says so rather than leaving the figure out.
    expect(month(year, '2026-03')?.keep).toMatchObject({ amount: usd(0), estimated: false });
    expect(year.marketplaces.map((row) => [row.marketplace, row.totals.keep?.amount])).toEqual([
      ['depop', usd(169_80)],
      ['poshmark', usd(90_00)],
    ]);
    // The expenses come off what she keeps, not off the whole shop.
    expect(year.expenses.total).toEqual(usd(18_75));
    expect(year.netAfterExpenses).toEqual(usd(259_80 - 18_75));
  });

  it('writes the same columns to the sales file, each row adding up', async () => {
    const rows = await salesFile();
    expect(Object.keys(rows[0] ?? {}).slice(-6)).toEqual([
      'Cost of goods',
      'Cost basis',
      'Profit before the split',
      'Client share',
      'You keep',
      'Note',
    ]);
    const split = (row: Record<string, string> | undefined) => [
      row?.['Client'],
      row?.['Title'],
      row?.['Cost of goods'],
      row?.['Cost basis'],
      row?.['Profit before the split'],
      row?.['Client share'],
      row?.['You keep'],
      row?.['Note'],
    ];
    expect(rows.map(split)).toEqual([
      ['My own', 'Invented denim jacket', '12.00', 'Own cost', '24.00', '', '24.00', ''],
      ['Client 1', 'Invented wool coat', '0.00', "Client's item", '90.00', '36.00', '54.00', ''],
      ['Client 1', 'Invented boots', '0.00', "Client's item", '180.00', '90.00', '90.00', ''],
      ['Client 2', 'Invented skirt', '0.00', "Client's item", '81.00', '32.40', '48.60', ''],
      ['Client 2', 'Invented vest', '0.00', "Client's item", '72.00', '28.80', '43.20', ''],
    ]);
    // The spreadsheet agrees with the screen.
    const year = await report();
    expect(columnCents(rows, 'You keep')).toBe(year.total.keep?.amount?.amountCents);
    expect(columnCents(rows, 'Client share')).toBe(187_20);
    expect(columnCents(rows, 'Profit before the split')).toBe(447_00);
  });

  it('keeps a paid statement as it was paid, and gives a return after payout its own rows', async () => {
    await shop.pay(janeId, '2026-11', '2026-12-05');
    await shop.feesBecome(coatSale, 15_00);
    await shop.returned(bootsSale, '2026-12-10T15:00:00Z');

    const year = await report();
    expect(year.total).toMatchObject({
      netProfit: usd(262_00),
      keep: {
        // November's $259.80 less the $90 of the boots that came back.
        amount: usd(169_80),
        parts: [
          { label: 'Whole shop profit', amount: usd(262_00) },
          { label: "Clients' share", amount: usd(-97_20) },
          { label: 'Returns and changes after payout', amount: usd(5_00) },
        ],
      },
    });
    expect(month(year, '2026-11')?.keep?.amount).toEqual(usd(259_80));
    expect(month(year, '2026-12')).toMatchObject({ itemsSold: 0, keep: { amount: usd(-90_00) } });
    // Poshmark has no sale left in the year: it is listed for the sale paid out and its return.
    expect(year.marketplaces.map((row) => [row.marketplace, row.totals.keep?.amount])).toEqual([
      ['depop', usd(169_80)],
      ['poshmark', usd(0)],
    ]);
    expect(year.netAfterExpenses).toEqual(usd(169_80 - 18_75));

    const rows = await salesFile();
    const cells = (row: Record<string, string>) => [
      row['Sold on'],
      row['Marketplace'],
      row['Client'],
      row['Title'],
      row['Sale price'],
      row['Fees'],
      row['Fees from'],
      row['Profit before the split'],
      row['Client share'],
      row['You keep'],
      row['Note'],
    ];
    expect(rows.map(cells)).toEqual([
      [
        '2026-11-05',
        'Depop',
        'My own',
        'Invented denim jacket',
        '40.00',
        '4.00',
        'Depop',
        '24.00',
        '',
        '24.00',
        '',
      ],
      // The coat as it stands now ($15 of fees), with what Jane was paid.
      [
        '2026-11-10',
        'Depop',
        'Client 1',
        'Invented wool coat',
        '100.00',
        '15.00',
        'Depop',
        '85.00',
        '36.00',
        '49.00',
        '',
      ],
      // The $5 the paid statement still holds for her.
      [
        '2026-11-10',
        'Depop',
        'Client 1',
        'Invented wool coat',
        '',
        '',
        '',
        '5.00',
        '',
        '5.00',
        'Changed after payout',
      ],
      [
        '2026-11-12',
        'Poshmark',
        'Client 1',
        'Invented boots',
        '200.00',
        '20.00',
        'Paid statement',
        '180.00',
        '90.00',
        '90.00',
        'Paid out, returned since',
      ],
      [
        '2026-11-20',
        'Depop',
        'Client 2',
        'Invented skirt',
        '90.00',
        '9.00',
        'Depop',
        '81.00',
        '32.40',
        '48.60',
        '',
      ],
      [
        '2026-11-20',
        'Depop',
        'Client 2',
        'Invented vest',
        '80.00',
        '8.00',
        'Depop',
        '72.00',
        '28.80',
        '43.20',
        '',
      ],
      [
        '2026-12-10',
        'Poshmark',
        'Client 1',
        'Invented boots',
        '-200.00',
        '-20.00',
        'Paid statement',
        '-180.00',
        '-90.00',
        '-90.00',
        'Return after payout',
      ],
    ]);
    for (const row of rows) {
      const cents = (column: string) => Math.round(Number(row[column] ?? 0) * 100);
      expect(cents('Profit before the split') - cents('Client share')).toBe(cents('You keep'));
    }
    expect(columnCents(rows, 'You keep')).toBe(169_80);
    expect(columnCents(rows, 'Client share')).toBe(97_20);
    expect(columnCents(rows, 'Profit before the split')).toBe(262_00 + 5_00);
  });

  it('leaves out a figure that is not final, and says why', async () => {
    const hat = await shop.clientItem(samId, 'Invented hat');
    await shop.sale({
      soldAt: '2026-12-11T15:00:00Z',
      lines: [{ itemId: hat.id, priceCents: 50_00 }],
      fees: [{ amountCents: 5_00, estimated: true }],
    });
    const year = await report();
    const notFinal = {
      label: 'You keep',
      parts: [],
      estimated: false,
      note: 'Shown once every fee and cost is known',
    };
    expect(year.total.netProfit).toBeUndefined();
    expect(year.total.keep).toEqual(notFinal);
    expect(month(year, '2026-12')?.keep).toEqual(notFinal);
    // November's sales are all final: its figure stays.
    expect(month(year, '2026-11')?.keep?.amount).toEqual(usd(259_80));
    expect(year.netAfterExpenses).toBeUndefined();

    const rows = await salesFile();
    expect(rows.find((row) => row['Title'] === 'Invented hat')).toMatchObject({
      Fees: '',
      'Fees from': 'Estimate, not final',
      'Profit before the split': '',
      'Client share': '',
      'You keep': '',
    });
  });

  it('gives a seller without clients the report and the file as they always were', async () => {
    const solo = await api.signIn(SOLO);
    const year = await report(solo);
    expect(year.total).not.toHaveProperty('keep');
    expect(year.months.every((row) => !('keep' in row.totals))).toBe(true);
    const file = await api.call('exportSales', { token: solo, query: YEAR });
    expect(file.body.content).toBe(
      '﻿Sold on,Marketplace,Order number,Client,Code,Title,Brand,Category,Sale price,' +
        'Shipping charged,Fees,Fees from,Shipping cost,Cost of goods,Cost basis,Profit\r\n',
    );
  });
});
