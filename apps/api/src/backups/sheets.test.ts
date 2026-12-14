import type { PaidLine } from '@listora/consignment';
import { STANDARD_TERMS } from '@listora/consignment';
import { describe, expect, it } from 'vitest';

import type { BackupItemRow } from './repository.ts';
import { backupFileName, backupFiles, type BackupData } from './sheets.ts';
import { fileNamed, readSheet, sheetHeader } from './test-support.ts';

const CLIENT = 'client-1';

function item(values: Partial<BackupItemRow>): BackupItemRow {
  return {
    id: '019b1f2e-7c3a-7d4e-9f10-a1b2c3d4e5f6',
    ownership: 'own',
    clientId: null,
    clientCode: null,
    title: null,
    brand: null,
    category: null,
    sizeLabel: null,
    condition: null,
    status: 'listed',
    quantity: 1,
    listedOn: [],
    listPriceCents: null,
    costCents: null,
    addedOn: '2026-11-02',
    pickedUpOn: null,
    returnedOn: null,
    binCode: null,
    binLabel: null,
    description: null,
    ...values,
  };
}

function line(values: Partial<PaidLine>): PaidLine {
  return {
    statementId: 'statement-1',
    kind: 'sale',
    clientId: CLIENT,
    saleId: 'sale-1',
    saleItemId: 'sale-item-1',
    itemId: 'item-1',
    occurredOn: '2026-11-10',
    marketplace: 'depop',
    clientCode: 'ZQ001',
    title: 'Invented coat',
    salePriceCents: 100_00,
    shippingChargedCents: 0,
    feesCents: 10_00,
    shippingCents: 0,
    netCents: 90_00,
    clientShareBasisPoints: 4000,
    clientShareCents: 36_00,
    sellerShareCents: 54_00,
    basis: 'marketplace',
    ...values,
  };
}

function data(values: Partial<BackupData> = {}): BackupData {
  return {
    madeOn: '2026-12-13',
    timeZone: 'America/New_York',
    month: '2026-12',
    clients: [
      {
        id: CLIENT,
        number: 1,
        codeLetters: 'ZQ',
        color: 'coral',
        updateCadence: 'weekly',
        itemCount: 1,
      },
    ],
    pickups: [],
    items: [],
    sales: [],
    paidStatements: [],
    paidLines: [],
    openLines: [],
    terms: [STANDARD_TERMS],
    expenses: [],
    takeHome: [],
    details: null,
    payouts: null,
    photos: null,
    agreementPages: null,
    ...values,
  };
}

const DETAILS = new Map([
  [
    CLIENT,
    {
      name: 'Zelda Quimby',
      phone: '+1 (555) 010-0199',
      email: 'zelda.quimby@example.com',
      payoutLabel: 'Venmo',
      payoutHandle: '@zelda-q',
    },
  ],
]);

describe("a backup's sheets", () => {
  it('names the zip for what it is and the day', () => {
    expect(backupFileName('small', '2026-12-13')).toBe('Listora records 2026-12-13.zip');
    expect(backupFileName('full', '2026-12-13')).toBe('Listora full backup 2026-12-13.zip');
  });

  it('gives the small backup no personal column, even when handed the details', () => {
    const files = backupFiles(
      'small',
      data({
        details: DETAILS,
        payouts: new Map([
          ['statement-1', { methodLabel: 'Venmo', methodHandle: '@zelda-q', note: 'for Zelda' }],
        ]),
        paidStatements: [
          {
            id: 'statement-1',
            clientId: CLIENT,
            month: '2026-11',
            paidOn: '2026-12-01',
            amountCents: 36_00,
          },
        ],
        paidLines: [line({})],
        items: [
          item({
            ownership: 'client',
            clientId: CLIENT,
            clientCode: 'ZQ001',
            description: 'Zelda wore it',
          }),
        ],
      }),
    );
    const words = JSON.stringify(files);
    for (const personal of ['Zelda', 'Quimby', '010-0199', 'zelda.quimby', '@zelda-q']) {
      expect(words).not.toContain(personal);
    }
    expect(sheetHeader(fileNamed(files, 'Items.csv'))).not.toContain('Description');
    for (const file of files.filter((candidate) => candidate.name.endsWith('.csv'))) {
      for (const title of [
        'Client name',
        'Phone',
        'Email',
        'Paid by',
        'Payout handle',
        'Note',
        'Photos',
      ]) {
        expect(sheetHeader(file), file.name).not.toContain(title);
      }
    }
  });

  it('takes a return off: a negative line on the statement that carries it', () => {
    const files = backupFiles(
      'small',
      data({
        paidStatements: [
          {
            id: 'statement-1',
            clientId: CLIENT,
            month: '2026-11',
            paidOn: '2026-12-01',
            amountCents: 36_00,
          },
        ],
        paidLines: [line({})],
        openLines: [
          line({
            kind: 'return',
            occurredOn: '2026-12-04',
            salePriceCents: -100_00,
            feesCents: -10_00,
            netCents: -90_00,
            clientShareCents: -36_00,
            sellerShareCents: -54_00,
          }),
        ],
      }),
    );
    const money = readSheet(fileNamed(files, 'Client money.csv'));
    expect(
      money.map((row) => [row['What'], row['Day'], row['Client share'], row['Statement']]),
    ).toEqual([
      ['Sale', '2026-11-10', '36.00', '2026-11'],
      ['Return', '2026-12-04', '-36.00', ''],
    ]);
    const statements = readSheet(fileNamed(files, 'Statements.csv'));
    expect(statements.map((row) => [row['Month'], row['Status'], row['Client total']])).toEqual([
      ['2026-11', 'Paid', '36.00'],
      ['2026-12', 'Not paid yet', '-36.00'],
    ]);
  });

  it("shows an item's bin, and keeps a title that looks like a formula as text", () => {
    const files = backupFiles(
      'small',
      data({
        items: [
          item({
            title: '=HYPERLINK("http://example.com")',
            binCode: 'A1',
            binLabel: 'Closet, top shelf',
          }),
          item({ binCode: 'B2', returnedOn: '2026-12-01', status: 'archived' }),
        ],
      }),
    );
    const rows = readSheet(fileNamed(files, 'Items.csv'));
    expect(rows[0]).toMatchObject({
      Title: '\'=HYPERLINK("http://example.com")',
      Bin: 'A1 (Closet, top shelf)',
      Client: 'My own',
    });
    expect(rows[1]).toMatchObject({ Bin: 'B2', 'Returned on': '2026-12-01', Status: 'Archived' });
  });

  it('writes a share that is not a whole percent as it is', () => {
    const files = backupFiles(
      'small',
      data({
        terms: [
          STANDARD_TERMS,
          {
            id: 'terms-2',
            effectiveFrom: '2027-01-01',
            clientShareBasisPoints: 3750,
            highValueThresholdCents: 200_00,
            highValueClientShareBasisPoints: 5000,
            returnAfterPayout: 'seller_covers',
          },
        ],
      }),
    );
    expect(readSheet(fileNamed(files, 'Deal.csv'))[1]).toEqual({
      'In effect from': '2027-01-01',
      'Client share %': '37.5',
      'Higher share for items over': '200.00',
      'Client share % over that': '50',
      'A return after payout': 'You cover it',
    });
  });

  it('leaves the client blank for a line whose client is gone', () => {
    const files = backupFiles(
      'full',
      data({ details: DETAILS, openLines: [line({ clientId: 'gone' })] }),
    );
    expect(readSheet(fileNamed(files, 'Client money.csv'))[0]).toMatchObject({
      Client: '',
      'Client name': '',
      Code: 'ZQ001',
    });
  });

  it("says in the full backup's note how many photos it holds, and when some are left out", () => {
    const note = (listed: number, total: number) =>
      fileNamed(
        backupFiles(
          'full',
          data({
            details: DETAILS,
            payouts: new Map(),
            photos: { total, listed, perItem: new Map() },
          }),
        ),
        'Read me.txt',
      ).content;
    expect(note(1, 1)).toContain('- Photos: 1 photo of the items you still have');
    expect(note(1, 1)).not.toContain('more than one backup holds');
    expect(note(20_000, 20_412)).toContain('- Photos: 20,000 photos of the items you still have');
    expect(note(20_000, 20_412)).toContain('You have 20,412 photos, more than one backup holds');
  });

  it("names the clients' signed agreements in the full backup's note only when it holds any", () => {
    const note = (kind: 'small' | 'full', agreementPages: number | null) =>
      fileNamed(
        backupFiles(
          kind,
          data(
            kind === 'full'
              ? { details: DETAILS, payouts: new Map(), agreementPages }
              : { agreementPages },
          ),
        ),
        'Read me.txt',
      ).content;
    expect(note('full', 1)).toContain("- Agreements: 1 page of your clients' signed agreements");
    expect(note('full', 7)).toContain("- Agreements: 7 pages of your clients' signed agreements");
    expect(note('full', 0)).not.toContain('Agreements');
    expect(note('small', null)).not.toContain('Agreements');
  });
});
