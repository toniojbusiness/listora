/**
 * The update's golden cases (docs/features/client-updates.md): each message, whole, as the
 * client would read it. Every client, item, and amount is invented.
 */
import { describe, expect, it } from 'vitest';

import type { ItemTally, UpdateFacts } from './facts.ts';
import {
  MAX_SOLD_IN_EMAIL,
  MAX_SOLD_IN_TEXT,
  MAX_TITLE_LENGTH,
  updateSummary,
  writeClientUpdate,
} from './message.ts';

const TODAY = '2026-12-13';

const NOTHING: ItemTally = {
  items: 0,
  listed: 0,
  toList: 0,
  backNow: 0,
  backSoon: 0,
  backSoonFirstOn: null,
  backSoonSameDay: true,
};

function facts(
  over: Omit<Partial<UpdateFacts>, 'tally'> & { tally?: Partial<ItemTally> } = {},
): UpdateFacts {
  return {
    clientName: 'Jane Roe',
    sellerName: 'Sam Rivera',
    cadence: 'weekly',
    today: TODAY,
    sold: [],
    returnedCount: 0,
    owedCents: 0,
    estimated: false,
    lastPaidOn: null,
    payoutLabel: 'Venmo',
    ...over,
    tally: { ...NOTHING, ...over.tally },
  };
}

const JEANS = {
  title: 'Blue straight-leg jeans',
  clientCode: 'JR003',
  soldOn: '2026-12-03',
  salePriceCents: 45_00,
};
const BAG = {
  title: 'Brown leather shoulder bag',
  clientCode: 'JR007',
  soldOn: '2026-12-09',
  salePriceCents: 120_00,
};

describe("a client's update, written", () => {
  it('says what sold, the share, what is listed, and what is due back: a weekly client', () => {
    const written = writeClientUpdate(
      facts({
        sold: [JEANS, BAG],
        owedCents: 58_20,
        lastPaidOn: '2026-11-30',
        tally: {
          items: 9,
          listed: 5,
          toList: 1,
          backSoon: 1,
          backSoonFirstOn: '2026-12-27',
        },
      }),
    );
    expect(written.text).toBe(
      [
        "Hi Jane, here's this week's update on your items.",
        '',
        'Sold since your last payout: 2',
        '- Blue straight-leg jeans, $45.00',
        '- Brown leather shoulder bag, $120.00',
        'Your share so far: $58.20',
        '',
        'Listed now: 5',
        'Not listed yet: 1',
        'Due back soon: 1 item on Dec 27',
      ].join('\n'),
    );
    expect(written.email).toEqual({
      subject: 'Update on your items, Dec 13',
      body: [
        "Hi Jane, here's this week's update on your items.",
        '',
        'Sold since your last payout: 2',
        '- Blue straight-leg jeans (JR003), sold Dec 3 for $45.00',
        '- Brown leather shoulder bag (JR007), sold Dec 9 for $120.00',
        'Your share so far: $58.20',
        '',
        'Listed now: 5',
        'Not listed yet: 1',
        'Due back soon: 1 item on Dec 27',
        '',
        'Thanks,',
        'Sam Rivera',
      ].join('\n'),
    });
  });

  it('tells a before-payday client how they will be paid', () => {
    const written = writeClientUpdate(
      facts({
        cadence: 'before_payday',
        sold: [JEANS],
        owedCents: 16_20,
        tally: { items: 4, listed: 3 },
      }),
    );
    expect(written.text).toBe(
      [
        "Hi Jane, payday is coming up, so here's where your items stand.",
        '',
        'Sold so far: 1',
        '- Blue straight-leg jeans, $45.00',
        'Your share so far: $16.20',
        "I'll send it by Venmo.",
        '',
        'Listed now: 3',
      ].join('\n'),
    );
  });

  it('promises no way of paying when the profile names none, or nothing is owed', () => {
    const noMethod = writeClientUpdate(
      facts({ cadence: 'before_payday', sold: [JEANS], owedCents: 16_20, payoutLabel: null }),
    );
    expect(noMethod.text).not.toContain("I'll send it");
    const nothing = writeClientUpdate(facts({ cadence: 'before_payday', tally: { listed: 2 } }));
    expect(nothing.text).toBe(
      [
        "Hi Jane, payday is coming up, so here's where your items stand.",
        '',
        'Nothing has sold yet.',
        '',
        'Listed now: 2',
      ].join('\n'),
    );
  });

  it('writes a share from estimated fees as "about", and promises no payout of it', () => {
    const written = writeClientUpdate(
      facts({ cadence: 'before_payday', sold: [BAG], owedCents: 43_20, estimated: true }),
    );
    expect(written.text).toContain(
      "Your share so far: about $43.20 (final once the site's fees are in)",
    );
    expect(written.text).not.toContain("I'll send it");
  });

  it('says nothing sold since the last payout, without a share', () => {
    const written = writeClientUpdate(
      facts({ lastPaidOn: '2026-11-30', tally: { items: 6, listed: 6 } }),
    );
    expect(written.text).toBe(
      [
        "Hi Jane, here's this week's update on your items.",
        '',
        'Nothing has sold since your last payout.',
        '',
        'Listed now: 6',
      ].join('\n'),
    );
  });

  it('takes a return after payout off the share, and carries what is left over', () => {
    const covered = writeClientUpdate(
      facts({ sold: [BAG], returnedCount: 1, owedCents: 25_20, lastPaidOn: '2026-11-30' }),
    );
    expect(covered.text).toContain(
      [
        'Sold since your last payout: 1',
        '- Brown leather shoulder bag, $120.00',
        'Returned by the buyer after your last payout: 1',
        'Your share so far: $25.20',
      ].join('\n'),
    );
    const over = writeClientUpdate(
      facts({ returnedCount: 1, owedCents: -18_00, lastPaidOn: '2026-11-30' }),
    );
    expect(over.text).toContain(
      [
        'Nothing has sold since your last payout.',
        'Returned by the buyer after your last payout: 1',
        'Your share so far: $0.00 (returns come to $18.00 more than what sold, which comes off your next payout)',
      ].join('\n'),
    );
  });

  it('names what is due back now and what goes back soon', () => {
    const written = writeClientUpdate(
      facts({
        tally: {
          items: 8,
          listed: 4,
          backNow: 2,
          backSoon: 3,
          backSoonFirstOn: '2027-01-02',
          backSoonSameDay: false,
        },
      }),
    );
    expect(written.text).toContain(
      [
        'Listed now: 4',
        'Due back to you now: 2 items (their 90 days are up)',
        'Due back soon: 3 items, the first on Jan 2, 2027',
      ].join('\n'),
    );
    const one = writeClientUpdate(facts({ tally: { items: 1, backNow: 1 } }));
    expect(one.text).toContain('Due back to you now: 1 item (its 90 days are up)');
  });

  it('counts the sold items a text has no room for; an email names up to 30', () => {
    const sold = Array.from({ length: MAX_SOLD_IN_EMAIL + 2 }, (_, index) => ({
      title: `Invented item ${String(index + 1)}`,
      clientCode: null,
      soldOn: '2026-12-01',
      salePriceCents: 10_00,
    }));
    const written = writeClientUpdate(facts({ sold, owedCents: 100_00 }));
    const textItems = written.text.split('\n').filter((line) => line.startsWith('- '));
    expect(textItems).toHaveLength(MAX_SOLD_IN_TEXT + 1);
    expect(textItems.at(-1)).toBe(`- and ${String(sold.length - MAX_SOLD_IN_TEXT)} more`);
    const emailItems = written.email.body.split('\n').filter((line) => line.startsWith('- '));
    expect(emailItems).toHaveLength(MAX_SOLD_IN_EMAIL + 1);
    expect(emailItems.at(-1)).toBe('- and 2 more');
    expect(emailItems[0]).toBe('- Invented item 1, sold Dec 1 for $10.00');
  });

  it('names an item with no title by its code, and cuts a long title at a word', () => {
    const long = 'Vintage oversized wool blend double breasted coat with a belt and deep pockets';
    const written = writeClientUpdate(
      facts({
        sold: [
          { ...JEANS, title: null },
          { ...BAG, title: '   ', clientCode: null },
          { ...BAG, title: long },
        ],
        owedCents: 90_00,
      }),
    );
    const lines = written.text.split('\n').filter((line) => line.startsWith('- '));
    expect(lines[0]).toBe('- Item JR003, $45.00');
    expect(lines[1]).toBe('- An item, $120.00');
    expect(lines[2]).toBe('- Vintage oversized wool blend double breasted coat with a..., $120.00');
    expect((lines[2] ?? '').length).toBeLessThanOrEqual(MAX_TITLE_LENGTH + '- , $120.00'.length);
    expect(written.email.body).toContain('- Item JR003, sold Dec 3 for $45.00');
  });

  it('greets by the first name, and closes an email without one when the seller has none', () => {
    const written = writeClientUpdate(facts({ clientName: '  Alex   Q. Doe ', sellerName: null }));
    expect(written.text.startsWith('Hi Alex, ')).toBe(true);
    expect(written.email.body.endsWith('\n\nThanks!')).toBe(true);
    expect(written.text).not.toContain('Thanks');
  });

  it('holds no phone number, email address, or payout handle', () => {
    const written = writeClientUpdate(
      facts({ cadence: 'before_payday', sold: [JEANS], owedCents: 16_20 }),
    );
    const all = `${written.text}\n${written.email.subject}\n${written.email.body}`;
    expect(all).not.toMatch(/@|\+?\d{3}[-.\s]?\d{3}[-.\s]?\d{4}/);
  });
});

describe("a client's update in one line", () => {
  it('reads as the seller says it: listed, sold, owed', () => {
    expect(
      updateSummary(facts({ sold: [JEANS, BAG], owedCents: 58_20, tally: { listed: 5 } })),
    ).toBe('5 listed, 2 sold, $58.20 owed');
  });

  it('marks an estimated amount, leaves out nothing owed, and adds what is due back', () => {
    expect(
      updateSummary(
        facts({ sold: [BAG], owedCents: 43_20, estimated: true, tally: { listed: 1, backNow: 2 } }),
      ),
    ).toBe('1 listed, 1 sold, about $43.20 owed, 2 due back');
    expect(updateSummary(facts())).toBe('0 listed, 0 sold');
  });
});
