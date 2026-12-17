import { describe, expect, it } from 'vitest';

import { describeItem, describeOrder } from './describe.ts';
import { stickerCode, stickerSku } from './sticker.ts';
import { ago, scanVerdict, verdictWords, type ScanFacts, type VerdictOrder } from './verdict.ts';

const tee: VerdictOrder = {
  saleId: 'sale-tee',
  description: 'the black Shaka Wear tee, 2XL',
  skus: ['AJ-000184'],
  pulled: false,
};
const dress: VerdictOrder = {
  saleId: 'sale-dress',
  description: 'the Free People dress, S',
  skus: ['AJ-000185'],
  pulled: false,
};
const NOW = new Date('2026-10-27T18:00:00Z');

function facts(overrides: Partial<ScanFacts>): ScanFacts {
  return {
    label: '9400111899223197428490',
    labelUnreadable: false,
    labelIsSticker: false,
    stickerSku: null,
    expected: tee,
    labelOrders: [tee],
    packed: null,
    stickerOrder: null,
    usePulls: false,
    ...overrides,
  };
}

describe('scanVerdict', () => {
  it("is green for the order's own label", () => {
    const verdict = scanVerdict(facts({}));
    expect(verdict).toEqual({ verdict: 'match', order: tee, matchedBy: 'label' });
    expect(verdictWords(verdict, NOW)).toMatchObject({
      tone: 'success',
      headline: 'This label is for the black Shaka Wear tee, 2XL.',
    });
  });

  it('makes the match exact with the item sticker', () => {
    expect(scanVerdict(facts({ stickerSku: 'AJ-000184', stickerOrder: tee }))).toEqual({
      verdict: 'match',
      order: tee,
      matchedBy: 'sticker',
    });
  });

  describe('an order whose items were all pulled from the shelf', () => {
    const pulledTee = { ...tee, pulled: true };

    it('is packed with its label alone by a client that says it packs pulled orders so', () => {
      const verdict = scanVerdict(
        facts({ expected: pulledTee, labelOrders: [pulledTee], usePulls: true }),
      );
      expect(verdict).toEqual({ verdict: 'match', order: pulledTee, matchedBy: 'pull' });
      expect(verdictWords(verdict, NOW)).toEqual({
        tone: 'success',
        headline: 'This label is for the black Shaka Wear tee, 2XL.',
        detail:
          'The label matches this order, and you pulled its item from the shelf for it. Tap Packed.',
      });
      const three = { ...pulledTee, skus: ['AJ-000184', 'AJ-000190', 'AJ-000191'] };
      expect(
        verdictWords(
          scanVerdict(facts({ expected: three, labelOrders: [three], usePulls: true })),
          NOW,
        ).detail,
      ).toBe(
        'The label matches this order, and you pulled all 3 of its items from the shelf for it. Tap Packed.',
      );
    });

    it('is answered as before for a client that does not say so (the installed app)', () => {
      const verdict = scanVerdict(facts({ expected: pulledTee, labelOrders: [pulledTee] }));
      expect(verdict).toEqual({ verdict: 'match', order: pulledTee, matchedBy: 'label' });
      expect(verdictWords(verdict, NOW).detail).toBe(
        'The label matches this order. Check the item against the photo, then tap Packed.',
      );
    });

    it('still matches by the sticker when one is scanned, and still stops a wrong one', () => {
      expect(
        scanVerdict(
          facts({
            expected: pulledTee,
            labelOrders: [pulledTee],
            usePulls: true,
            stickerSku: 'AJ-000184',
            stickerOrder: pulledTee,
          }),
        ),
      ).toEqual({ verdict: 'match', order: pulledTee, matchedBy: 'sticker' });
      expect(
        scanVerdict(
          facts({
            expected: pulledTee,
            labelOrders: [pulledTee],
            usePulls: true,
            stickerSku: 'AJ-000185',
            stickerOrder: dress,
          }),
        ).verdict,
      ).toBe('sticker_mismatch');
    });

    it('never makes a pull of some items a match by the pull, and never a wrong label right', () => {
      expect(scanVerdict(facts({ usePulls: true }))).toEqual({
        verdict: 'match',
        order: tee,
        matchedBy: 'label',
      });
      expect(
        scanVerdict(facts({ expected: pulledTee, labelOrders: [dress], usePulls: true })).verdict,
      ).toBe('wrong_order');
      expect(
        scanVerdict(
          facts({
            expected: pulledTee,
            labelOrders: [pulledTee],
            usePulls: true,
            packed: { order: dress, packedAt: NOW },
          }),
        ).verdict,
      ).toBe('already_packed');
      expect(
        scanVerdict(facts({ expected: pulledTee, labelOrders: [], usePulls: true })).verdict,
      ).toBe('unknown_label');
    });
  });

  it("is a red stop for another order's label", () => {
    const verdict = scanVerdict(facts({ labelOrders: [dress] }));
    expect(verdict).toEqual({ verdict: 'wrong_order', order: dress, expected: tee });
    expect(verdictWords(verdict, NOW)).toEqual({
      tone: 'failed',
      headline: 'This label is for the Free People dress, S.',
      detail: 'Do not use it on this package. This package is for the black Shaka Wear tee, 2XL.',
    });
  });

  it("stops a label with another item's sticker", () => {
    const verdict = scanVerdict(facts({ stickerSku: 'AJ-000185', stickerOrder: dress }));
    expect(verdict).toMatchObject({ verdict: 'sticker_mismatch', order: tee, sticker: dress });
    expect(verdictWords(verdict, NOW).headline).toBe(
      'This sticker is for the Free People dress, S.',
    );
  });

  it('catches the double print: a label already on a package, with when and which', () => {
    const packedAt = new Date(NOW.getTime() - 12 * 60_000);
    const verdict = scanVerdict(
      facts({ expected: dress, labelOrders: [tee], packed: { order: tee, packedAt } }),
    );
    expect(verdict).toEqual({
      verdict: 'already_packed',
      packed: { order: tee, packedAt },
      expected: dress,
    });
    expect(verdictWords(verdict, NOW)).toEqual({
      tone: 'failed',
      headline: 'This label was already used.',
      detail:
        'It went on the package for the black Shaka Wear tee, 2XL 12 minutes ago. If your printer printed it twice, throw this copy away.',
    });
  });

  it('says so when the same order is scanned again after packing', () => {
    const verdict = scanVerdict(facts({ packed: { order: tee, packedAt: NOW } }));
    expect(verdictWords(verdict, NOW).headline).toBe(
      'This order is already packed with this label.',
    );
  });

  it("leaves a label Listora doesn't know to the photo check", () => {
    const verdict = scanVerdict(facts({ labelOrders: [] }));
    expect(verdict).toEqual({ verdict: 'unknown_label', expected: tee });
    expect(verdictWords(verdict, NOW).tone).toBe('action_needed');
  });

  it('finds the order of a label with no order chosen', () => {
    expect(scanVerdict(facts({ expected: null, labelOrders: [dress] }))).toEqual({
      verdict: 'found',
      order: dress,
      matchedBy: 'label',
    });
    expect(
      scanVerdict(
        facts({ expected: null, label: null, stickerSku: 'AJ-000185', stickerOrder: dress }),
      ),
    ).toEqual({ verdict: 'found', order: dress, matchedBy: 'sticker' });
  });

  it('tells a sticker and a non-label apart from a label', () => {
    expect(scanVerdict(facts({ label: null, labelIsSticker: true, stickerOrder: tee }))).toEqual({
      verdict: 'sticker_scanned',
      order: tee,
    });
    expect(scanVerdict(facts({ label: null, labelUnreadable: true }))).toEqual({
      verdict: 'not_a_label',
    });
  });
});

describe('describeItem', () => {
  it('names an item by color, brand, kind, and size', () => {
    expect(
      describeItem({
        title: 'Shaka Wear Max Heavyweight Tee',
        sku: 'AJ-000184',
        clientCode: null,
        brand: 'Shaka Wear',
        category: 'clothing/tops/t_shirts',
        sizeLabel: '2XL',
        colors: ['Black'],
      }),
    ).toBe('black Shaka Wear tee, 2XL');
  });

  it('falls back to the title, then the code the seller sees, never the system code', () => {
    const item = {
      title: 'Vintage lamp',
      sku: 'AJ-000001',
      clientCode: null,
      brand: null,
      category: null,
      sizeLabel: null,
      colors: [],
    };
    expect(describeItem(item)).toBe('Vintage lamp');
    expect(describeItem({ ...item, title: null })).toBe('untitled item');
    expect(describeItem({ ...item, title: null, clientCode: 'JR044' })).toBe('item JR044');
    expect(describeOrder([{ ...item, title: ' ', clientCode: 'JR044' }])).toBe('the item JR044');
    expect(describeOrder([item, item])).toBe('2 items: Vintage lamp; Vintage lamp');
  });
});

describe('stickers', () => {
  it('round-trips a SKU and refuses other codes', () => {
    expect(stickerCode('AJ-000184')).toBe('LISTORA:AJ-000184');
    expect(stickerSku('LISTORA:AJ-000184')).toBe('AJ-000184');
    expect(stickerSku('aj-000184')).toBe('AJ-000184');
    expect(stickerSku('9400111899223197428490')).toBeNull();
  });

  it('reads the link a newly printed sticker holds, as an app from before the link sends it', () => {
    expect(stickerSku('listora://item/AJ-000184')).toBe('AJ-000184');
    expect(stickerSku(' LISTORA://ITEM/aj-000184 ')).toBe('AJ-000184');
    expect(stickerSku('listora://item/')).toBeNull();
    expect(stickerSku('listora://invite/K7QD3M9PXW2TH8RA')).toBeNull();
    expect(stickerSku('https://example.com/item/AJ-000184')).toBeNull();
  });
});

describe('ago', () => {
  it('words a time without a time zone', () => {
    expect(ago(NOW, NOW)).toBe('just now');
    expect(ago(new Date(NOW.getTime() - 3 * 3_600_000), NOW)).toBe('3 hours ago');
    expect(ago(new Date(NOW.getTime() - 30 * 3_600_000), NOW)).toBe('yesterday');
  });
});
