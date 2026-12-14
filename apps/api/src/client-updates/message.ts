/**
 * The words of a client's update (docs/features/client-updates.md): a text and an email that
 * say the same things, written here so the iPad, the iPhone, and the web app open the very same
 * message. Pure. The seller reads it, changes what they like, and sends it themselves; Listora
 * never sends it.
 *
 * It says, in this order: what sold and is not paid out yet, the client's share of it, what is
 * listed, what is not listed yet, and what is due back. A share that still rests on estimated
 * fees is written as "about", never as a final amount.
 */
import { assertNever } from '@listora/shared';

import { dollars } from '../consignment/checks.ts';
import { shortDay } from './days.ts';
import type { SoldItem, UpdateFacts } from './facts.ts';

/** A text names at most this many sold items, an email this many; the rest are counted. */
export const MAX_SOLD_IN_TEXT = 5;
export const MAX_SOLD_IN_EMAIL = 30;
/** A sold item's title is cut to this many characters in a message. */
export const MAX_TITLE_LENGTH = 60;

export interface WrittenUpdate {
  /** The update as a text message, and what Copy copies. */
  text: string;
  email: { subject: string; body: string };
}

export function writeClientUpdate(facts: UpdateFacts): WrittenUpdate {
  const closing = facts.sellerName === null ? 'Thanks!' : `Thanks,\n${facts.sellerName}`;
  return {
    text: [greeting(facts), '', ...body(facts, 'text')].join('\n'),
    email: {
      subject: `Update on your items, ${shortDay(facts.today, facts.today)}`,
      body: [greeting(facts), '', ...body(facts, 'email'), '', closing].join('\n'),
    },
  };
}

/** The line a list shows for the client: "5 listed, 2 sold, $58.20 owed". */
export function updateSummary(facts: UpdateFacts): string {
  const parts = [`${String(facts.tally.listed)} listed`, `${String(facts.sold.length)} sold`];
  if (facts.owedCents > 0) {
    parts.push(`${facts.estimated ? 'about ' : ''}${dollars(facts.owedCents)} owed`);
  }
  if (facts.tally.backNow > 0) parts.push(`${String(facts.tally.backNow)} due back`);
  return parts.join(', ');
}

type Form = 'text' | 'email';

function greeting(facts: UpdateFacts): string {
  const name = firstName(facts.clientName);
  const hello = name === '' ? 'Hi,' : `Hi ${name},`;
  switch (facts.cadence) {
    case 'weekly':
      return `${hello} here's this week's update on your items.`;
    case 'before_payday':
      return `${hello} payday is coming up, so here's where your items stand.`;
    default:
      return assertNever(facts.cadence);
  }
}

function body(facts: UpdateFacts, form: Form): string[] {
  const since = facts.lastPaidOn === null ? 'so far' : 'since your last payout';
  const lines: string[] = [];
  if (facts.sold.length === 0) {
    lines.push(
      facts.lastPaidOn === null
        ? 'Nothing has sold yet.'
        : 'Nothing has sold since your last payout.',
    );
  } else {
    lines.push(`Sold ${since}: ${String(facts.sold.length)}`);
    const max = form === 'text' ? MAX_SOLD_IN_TEXT : MAX_SOLD_IN_EMAIL;
    for (const item of facts.sold.slice(0, max)) lines.push(soldLine(item, form, facts.today));
    if (facts.sold.length > max) lines.push(`- and ${String(facts.sold.length - max)} more`);
  }
  if (facts.returnedCount > 0) {
    lines.push(`Returned by the buyer after your last payout: ${String(facts.returnedCount)}`);
  }
  if (facts.sold.length > 0 || facts.returnedCount > 0) lines.push(...shareLines(facts));
  lines.push('', `Listed now: ${String(facts.tally.listed)}`);
  if (facts.tally.toList > 0) lines.push(`Not listed yet: ${String(facts.tally.toList)}`);
  if (facts.tally.backNow > 0) {
    lines.push(
      `Due back to you now: ${items(facts.tally.backNow)} (${facts.tally.backNow === 1 ? 'its' : 'their'} 90 days are up)`,
    );
  }
  if (facts.tally.backSoon > 0 && facts.tally.backSoonFirstOn !== null) {
    const day = shortDay(facts.tally.backSoonFirstOn, facts.today);
    lines.push(
      facts.tally.backSoonSameDay
        ? `Due back soon: ${items(facts.tally.backSoon)} on ${day}`
        : `Due back soon: ${items(facts.tally.backSoon)}, the first on ${day}`,
    );
  }
  return lines;
}

function soldLine(item: SoldItem, form: Form, today: string): string {
  const price = dollars(item.salePriceCents);
  const title = shortTitle(item.title);
  if (form === 'text') {
    return `- ${title ?? (item.clientCode === null ? 'An item' : `Item ${item.clientCode}`)}, ${price}`;
  }
  const name =
    title === null
      ? item.clientCode === null
        ? 'An item'
        : `Item ${item.clientCode}`
      : item.clientCode === null
        ? title
        : `${title} (${item.clientCode})`;
  return `- ${name}, sold ${shortDay(item.soldOn, today)} for ${price}`;
}

function shareLines(facts: UpdateFacts): string[] {
  if (facts.owedCents < 0) {
    return [
      `Your share so far: $0.00 (returns come to ${dollars(-facts.owedCents)} more than what sold, which comes off your next payout)`,
    ];
  }
  if (facts.estimated) {
    return [
      `Your share so far: about ${dollars(facts.owedCents)} (final once the site's fees are in)`,
    ];
  }
  const lines = [`Your share so far: ${dollars(facts.owedCents)}`];
  if (facts.cadence === 'before_payday' && facts.owedCents > 0 && facts.payoutLabel !== null) {
    lines.push(`I'll send it by ${facts.payoutLabel}.`);
  }
  return lines;
}

function items(count: number): string {
  return count === 1 ? '1 item' : `${String(count)} items`;
}

/** The first word of the client's name. */
function firstName(name: string): string {
  return name.trim().split(/\s+/)[0] ?? '';
}

/** The title on one line, cut at a word when it is long; null for none. */
function shortTitle(title: string | null): string | null {
  const clean = title?.trim().replace(/\s+/g, ' ') ?? '';
  if (clean === '') return null;
  if (clean.length <= MAX_TITLE_LENGTH) return clean;
  const cut = clean.slice(0, MAX_TITLE_LENGTH - 3);
  const space = cut.lastIndexOf(' ');
  return `${(space > MAX_TITLE_LENGTH / 2 ? cut.slice(0, space) : cut).trimEnd()}...`;
}
