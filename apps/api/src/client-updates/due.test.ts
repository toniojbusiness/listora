/**
 * Who is due an update (docs/features/client-updates.md): weekly clients a week after their
 * last one, before-payday clients in the last week of the month until it is sent or paid.
 */
import { describe, expect, it } from 'vitest';

import { byDue, dueLabel, paydayUpdateOpens, updateDue, type DueInput } from './due.ts';

function weekly(over: Partial<DueInput>): DueInput {
  return {
    cadence: 'weekly',
    today: '2026-12-13',
    clientSince: '2026-10-01',
    lastSentOn: null,
    latestPaidMonth: null,
    hasItems: true,
    ...over,
  };
}

const payday = (over: Partial<DueInput>): DueInput => weekly({ cadence: 'before_payday', ...over });

describe('a weekly client', () => {
  it('is due a week after their last update, not a day sooner', () => {
    expect(updateDue(weekly({ lastSentOn: '2026-12-07' }))).toEqual({
      due: false,
      dueOn: '2026-12-14',
      paydayMonth: null,
    });
    expect(updateDue(weekly({ lastSentOn: '2026-12-06' }))).toEqual({
      due: true,
      dueOn: '2026-12-13',
      paydayMonth: null,
    });
  });

  it('stays due until one is sent, however long that takes', () => {
    expect(updateDue(weekly({ lastSentOn: '2026-11-01' }))).toMatchObject({
      due: true,
      dueOn: '2026-11-08',
    });
  });

  it('is first due a week after they were added', () => {
    expect(updateDue(weekly({ clientSince: '2026-12-10' }))).toMatchObject({
      due: false,
      dueOn: '2026-12-17',
    });
    expect(updateDue(weekly({ clientSince: '2026-12-06' })).due).toBe(true);
  });

  it('counts across a month end and a year end', () => {
    expect(updateDue(weekly({ today: '2027-01-02', lastSentOn: '2026-12-27' }))).toMatchObject({
      due: false,
      dueOn: '2027-01-03',
    });
  });
});

describe('a before-payday client', () => {
  it('opens in the last seven days of the month, whatever its length', () => {
    expect(paydayUpdateOpens('2026-12')).toBe('2026-12-25');
    expect(paydayUpdateOpens('2026-11')).toBe('2026-11-24');
    expect(paydayUpdateOpens('2027-02')).toBe('2027-02-22');
    expect(paydayUpdateOpens('2028-02')).toBe('2028-02-23');
  });

  it('is not due before the last week, and is due from its first day', () => {
    // November's was sent, so nothing is left over from it.
    const sent = { lastSentOn: '2026-11-26' };
    expect(updateDue(payday({ today: '2026-12-24', ...sent }))).toEqual({
      due: false,
      dueOn: '2026-12-25',
      paydayMonth: '2026-12',
    });
    expect(updateDue(payday({ today: '2026-12-25', ...sent }))).toEqual({
      due: true,
      dueOn: '2026-12-25',
      paydayMonth: '2026-12',
    });
    expect(updateDue(payday({ today: '2026-12-31', ...sent })).due).toBe(true);
  });

  it('stays due into the next month until it is sent', () => {
    const late = payday({ today: '2027-01-04', lastSentOn: '2026-11-26' });
    expect(updateDue(late)).toEqual({ due: true, dueOn: '2026-12-25', paydayMonth: '2026-12' });
    expect(updateDue({ ...late, lastSentOn: '2027-01-04' })).toEqual({
      due: false,
      dueOn: '2027-01-25',
      paydayMonth: '2027-01',
    });
  });

  it('is settled by an update sent in the last week', () => {
    expect(updateDue(payday({ today: '2026-12-28', lastSentOn: '2026-12-26' }))).toEqual({
      due: false,
      dueOn: '2027-01-25',
      paydayMonth: '2027-01',
    });
    // One sent the day before the week began was not this payday's.
    expect(updateDue(payday({ today: '2026-12-28', lastSentOn: '2026-12-24' })).due).toBe(true);
  });

  it('is no longer due once that month is paid: the payday is over', () => {
    const unsent = payday({ today: '2027-01-04', lastSentOn: null });
    expect(updateDue(unsent).due).toBe(true);
    expect(updateDue({ ...unsent, latestPaidMonth: '2026-12' })).toEqual({
      due: false,
      dueOn: '2027-01-25',
      paydayMonth: '2027-01',
    });
    // A payout of an earlier month does not settle this one.
    expect(updateDue({ ...unsent, latestPaidMonth: '2026-11' }).due).toBe(true);
    // The month paid during its own last week.
    expect(updateDue(payday({ today: '2026-12-30', latestPaidMonth: '2026-12' }))).toMatchObject({
      due: false,
      dueOn: '2027-01-25',
    });
  });

  it('owes nothing for a month that ended before the client was added', () => {
    expect(updateDue(payday({ today: '2027-01-04', clientSince: '2027-01-02' }))).toEqual({
      due: false,
      dueOn: '2027-01-25',
      paydayMonth: '2027-01',
    });
    // Added in the month's last days: its payday is theirs too.
    expect(updateDue(payday({ today: '2026-12-30', clientSince: '2026-12-29' })).due).toBe(true);
  });
});

describe('a client with no item', () => {
  it('is never due, weekly or before payday', () => {
    for (const input of [weekly({ hasItems: false }), payday({ hasItems: false })]) {
      const due = updateDue(input);
      expect(due).toEqual({ due: false, dueOn: null, paydayMonth: null });
      expect(dueLabel(due, input.today)).toBe('No items yet');
    }
  });
});

describe('the due sentence', () => {
  const on = (due: boolean, dueOn: string) => ({ due, dueOn, paydayMonth: null });

  it('counts the days an update has been due', () => {
    expect(dueLabel(on(true, '2026-12-13'), '2026-12-13')).toBe('Due today');
    expect(dueLabel(on(true, '2026-12-12'), '2026-12-13')).toBe('Due yesterday');
    expect(dueLabel(on(true, '2026-12-08'), '2026-12-13')).toBe('Due 5 days ago');
  });

  it('names the day the next one comes due', () => {
    expect(dueLabel(on(false, '2026-12-14'), '2026-12-13')).toBe('Due tomorrow');
    expect(dueLabel(on(false, '2026-12-25'), '2026-12-13')).toBe('Next due Dec 25');
    expect(dueLabel(on(false, '2027-01-25'), '2026-12-28')).toBe('Next due Jan 25, 2027');
  });
});

describe('the order of the list', () => {
  it('puts the due first, the longest due on top, then the rest by their day and number', () => {
    const row = (number: number, due: boolean, dueOn: string | null) => ({
      number,
      due: { due, dueOn, paydayMonth: null },
    });
    const rows = [
      row(1, false, '2026-12-20'),
      row(2, true, '2026-12-10'),
      row(3, false, null),
      row(4, true, '2026-12-01'),
      row(5, false, '2026-12-20'),
    ];
    expect(rows.sort(byDue).map((entry) => entry.number)).toEqual([4, 2, 1, 5, 3]);
  });
});
