/**
 * Golden cases for the client code a listing carries (listing-client-code.ts), both ways: every place a
 * seller writes a code, and the ordinary listing text that only looks like one. Every listing
 * here is invented.
 */
import { describe, expect, it } from 'vitest';

import { listingClientCode, type ListingText } from './listing-client-code.ts';

function text(description: string | null, title: string | null = null, sku: string | null = null) {
  return { title, description, sku } satisfies ListingText;
}

/** The code read from a listing's text alone. */
function inText(description: string): string | null {
  return listingClientCode(text(description))?.code ?? null;
}

/** The code read from a listing's title, over a text that has none. */
function inTitle(title: string): string | null {
  return listingClientCode(text('A soft cotton tee in great condition.', title))?.code ?? null;
}

describe('a code on a line of its own', () => {
  it.each([
    ['under the text', 'Blue denim jacket\nBarely worn, no marks.\n\nJR001', 'JR001'],
    [
      'just above the hashtags',
      'Blue denim jacket\nBarely worn.\n\nTW014\n\n#denim #jacket #vintage',
      'TW014',
    ],
    [
      'on the last line, under the hashtags',
      'Blue denim jacket\nBarely worn.\n\n#denim #jacket #vintage\nJR002',
      'JR002',
    ],
    ['on the first line', 'JR003\nBlue denim jacket, barely worn.', 'JR003'],
    ['in small letters', 'Blue denim jacket\n\njr004', 'JR004'],
    ['in mixed case', 'Blue denim jacket\n\nJr005', 'JR005'],
    ['with spaces around it', 'Blue denim jacket\n\n   JR006   \n', 'JR006'],
    ['with Windows line ends', 'Blue denim jacket\r\n\r\nJR007\r\n#denim', 'JR007'],
    ['with its hashtags after it', 'Blue denim jacket\n\nJR008 #denim #jacket', 'JR008'],
    ['with its hashtags before it', 'Blue denim jacket\n\n#denim #jacket JR009', 'JR009'],
    ['after a SKU label', 'Blue denim jacket\n\nSKU: JR010\n\n#denim', 'JR010'],
    ['after a label in small letters', 'Blue denim jacket\n\nsku jr011', 'JR011'],
    ['after a Code label', 'Blue denim jacket\n\nCode - JR012', 'JR012'],
    ['after an item code label', 'Blue denim jacket\n\nItem code: JR013', 'JR013'],
    ['after a label and a number sign', 'Blue denim jacket\n\nSKU #JR014', 'JR014'],
    ['in brackets', 'Blue denim jacket\n\n(JR015)', 'JR015'],
    ['in square brackets', 'Blue denim jacket\n\n[JR016]', 'JR016'],
    ['with a full stop', 'Blue denim jacket\n\nJR017.', 'JR017'],
    ['after a dash', 'Blue denim jacket\n\n- JR018', 'JR018'],
    ['after an emoji', 'Blue denim jacket\n\n🏷️ JR019', 'JR019'],
    ['with three letters', 'Blue denim jacket\n\nJRO020', 'JRO020'],
    ['with four letters', 'Blue denim jacket\n\nJROE021', 'JROE021'],
    ['past 999', 'Blue denim jacket\n\nJR1000', 'JR1000'],
    ['with six digits', 'Blue denim jacket\n\nJR123456', 'JR123456'],
    ['written twice', 'JR022\nBlue denim jacket\n\nJR022', 'JR022'],
  ])('%s', (_where, description, code) => {
    expect(inText(description)).toBe(code);
  });

  it('gives the letters and the number with the code', () => {
    expect(listingClientCode(text('Blue denim jacket\n\ntw014'))).toEqual({
      code: 'TW014',
      letters: 'TW',
      number: 14,
    });
  });
});

describe("Listora's own SKU line", () => {
  it("reads a client's code from it", () => {
    expect(listingClientCode(text('Blue denim jacket', null, 'JR044'))?.code).toBe('JR044');
    expect(listingClientCode(text('Blue denim jacket', 'Denim jacket', 'jr044'))?.code).toBe(
      'JR044',
    );
  });

  it("reads nothing from the system code of the seller's own item or a listing id", () => {
    expect(listingClientCode(text('Blue denim jacket', null, 'AJ-000184'))).toBeNull();
    expect(
      listingClientCode(text('Blue denim jacket', null, '019a3f6e-7c1d-7b2a-9e55-2f0c8a41d7b3')),
    ).toBeNull();
  });

  it('agrees with the same code on a line of the text', () => {
    expect(listingClientCode(text('Blue denim jacket\n\nJR044', null, 'JR044'))?.code).toBe(
      'JR044',
    );
  });
});

describe('a code set apart in the title', () => {
  it.each([
    ['the whole title', 'JR030', 'JR030'],
    ['first, before a dash', "JR031 - Levi's 501 jeans", 'JR031'],
    ['first, before a colon', "JR032: Levi's 501 jeans", 'JR032'],
    ['first, before a bar', "JR033 | Levi's 501 jeans", 'JR033'],
    ['first, in brackets', "(JR034) Levi's 501 jeans", 'JR034'],
    ['last, after a dash', "Levi's 501 jeans - JR035", 'JR035'],
    ['last, after a bar', "Levi's 501 jeans | JR036", 'JR036'],
    ['last, in brackets', "Levi's 501 jeans (JR037)", 'JR037'],
    ['last, in square brackets', "Levi's 501 jeans [jr038]", 'JR038'],
    ['last, before its hashtags', "Levi's 501 jeans - JR039 #denim #y2k", 'JR039'],
  ])('%s', (_where, title, code) => {
    expect(inTitle(title)).toBe(code);
  });

  it('is read from the first line of a listing without a title (Depop)', () => {
    expect(inText("JR040 - Levi's 501 jeans #denim\nStraight leg, barely worn.")).toBe('JR040');
  });

  it('gives way to a code line in the text', () => {
    expect(listingClientCode(text('Blue jacket\n\nTW002', 'JR041 - Blue jacket'))?.code).toBe(
      'TW002',
    );
  });
});

describe('ordinary listing text is not a code', () => {
  it.each([
    // Style numbers, models, and labels, which have a code's shape.
    ['an adidas article number in a sentence', 'Adidas Samba OG in white, article GZ5896, UK 8.'],
    ['a style number after its label', 'Adidas Samba OG\n\nStyle: GZ5896'],
    ['a style code after its label', 'Nike Dunk Low\nStyle code DD1391'],
    ['a Nike style number with its colour', 'Nike Dunk Low\n\nDD1391-100'],
    ['a Nike style number and colour apart', 'Nike Dunk Low\n\nDD1391 100'],
    ['a sole number in a sentence', 'Dr. Martens 1460 boots with the AW006 sole.'],
    ['a model in a sentence', 'Asics GT2000 running shoes, worn twice.'],
    ['a watch model in a sentence', 'Casio DW5600 in black with the box.'],
    ['a label number', 'Made in USA, RN 54023, WPL 423 on the care tag.'],
    ['a label number written together in a list', 'Care tag: RN54023 / CA00123'],
    ['a season', 'From the SS2019 collection, never worn.'],
    ["a Levi's cut", "Levi's 501 jeans, W30 L32, PC9 on the tag."],
    // Sizes.
    ['a letter size with a number', 'Size XL2, fits like a 2X.'],
    ['a size on its own line', 'Blue jacket\n\nXL2'],
    ['PO2', 'Blue jacket\n\nPO2'],
    ['PO2 in a sentence', 'Petite fit, tagged PO2.'],
    ['a shoe size', 'Blue trainers\n\nUS10'],
    ['a UK size', 'Blue dress\n\nUK12'],
    ['an EU size', 'Blue dress\n\nEU38'],
    ['a waist and inseam', 'Blue jeans\n\nW30L32'],
    ['a size in digits', 'Blue jeans\n\n32x30'],
    // Measurements.
    ['a pit to pit', 'Pit to pit 21in, length 27in.'],
    ['a measurement on its own line', 'Blue jacket\n\nPTP 21'],
    ['a measurement written together', 'Blue jacket\n\nPTP21'],
    ['a bust', 'Blue dress\n\nBust 100cm'],
    ['a length', 'Blue dress\n\nLength: 120cm'],
    ['a weight', 'Blue coat\n\n450g'],
    // Hashtags.
    ['a code as a hashtag', 'Blue jacket\n\n#JR001'],
    ['a code among hashtags', 'Blue jacket\n\n#denim #JR001 #jacket'],
    ['a hashtag after a label', 'Blue jacket\n\nItem #JR001'],
    ['a hashtag in brackets', 'Blue jacket\n\n(#JR001)'],
    ['hashtags that look like codes', 'Blue jacket\n\n#y2k #nb550 #am90'],
    // A code that is not written the way Listora stores one.
    ['two digits', 'Blue jacket\n\nJR44'],
    ['a zero too many', 'Blue jacket\n\nJR0044'],
    ['a space inside', 'Blue jacket\n\nJR 044'],
    ['a dash inside', 'Blue jacket\n\nJR-044'],
    ['the number zero', 'Blue jacket\n\nJR000'],
    ['seven digits', 'Blue jacket\n\nJR1234567'],
    ['one letter', 'Blue jacket\n\nJ001'],
    ['five letters', 'Blue jacket\n\nJROEX001'],
    ['a letter after the number', 'Blue jacket\n\nJR001A'],
    ['letters that only become capitals', 'Blue jacket\n\nßt001'],
    // A code that is not on a line of its own.
    ['a code in a sentence', 'Ask about JR001 when you message me.'],
    ['a code at the end of a sentence', 'Bundle with my other listings, see JR001'],
    ['a code with a word on its line', 'Blue jacket\n\nJR001 jacket'],
    ['two codes on a line', 'Blue jacket\n\nJR001 JR002'],
    ['two different codes', 'Blue jacket\n\nJR001\nTW002'],
    ['a different code under the hashtags', 'Blue jacket\n\nJR001\n\n#denim\nJR002'],
    ['a price', 'Blue jacket\n\n$100'],
    ['an empty text', ''],
  ])('%s', (_what, description) => {
    expect(inText(description)).toBeNull();
  });

  it.each([
    ['a style number as the last word', 'Adidas Samba OG GZ5896'],
    ['a model as the first word', 'ZX750 adidas trainers in grey'],
    ['a model in the middle', 'Adidas ZX750 trainers - grey'],
    ['a style number with its colour', 'Nike Dunk Low - DD1391-100'],
    ['a code as a bare last word', "Levi's 501 jeans JR001"],
    ['a code as a bare first word', "JR001 Levi's 501 jeans"],
    ['a code as a hashtag', "Levi's 501 jeans #JR001"],
    ['a size', "Levi's 501 jeans - W30"],
    ['a size in brackets', "Levi's 501 jeans (XL2)"],
    ['two codes', "JR001 - Levi's 501 jeans - TW002"],
  ])('in a title: %s', (_what, title) => {
    expect(inTitle(title)).toBeNull();
  });

  it('reads no code from a listing with nothing in it', () => {
    expect(listingClientCode({ title: null, description: null, sku: null })).toBeNull();
  });

  it('reads none when the SKU line and the text name different codes', () => {
    expect(listingClientCode(text('Blue jacket\n\nTW002', null, 'JR001'))).toBeNull();
  });
});
