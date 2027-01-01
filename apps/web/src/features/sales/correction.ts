// Edit on a sale, as the iPad's (docs/features/sales.md, "Correcting a sale"): the form as the
// sale has it, the figures that differ from the sale (only those are sent), why a form cannot
// be saved, and the sentences that say whose a sale's figures are.
import type { components } from '@listora/api-contract/types';

import { marketplaceName, type Sale } from './words.ts';

export type SaleFigures = components['schemas']['SaleFigures'];
type KnownSaleFigure = components['schemas']['KnownSaleFigure'];
type KnownMarketplace = components['schemas']['KnownMarketplace'];

/** The shops a sale she marked sold herself can be moved to, in the order the contract names them. */
export const SHOPS: readonly KnownMarketplace[] = [
  'ebay',
  'depop',
  'poshmark',
  'mercari',
  'vinted',
];

function isShop(value: string): value is KnownMarketplace {
  return (SHOPS as readonly string[]).includes(value);
}

/** The edit form's fields; an amount is null while its field is empty. */
export interface SaleForm {
  /** What each item sold for, by item id, in cents. */
  readonly prices: Readonly<Record<string, number | null>>;
  readonly shippingCharged: number | null;
  /** The day it sold, `2026-12-14`, on the seller's calendar. */
  readonly soldOn: string;
  /** The sale's fees as one amount; empty leaves them as they are. */
  readonly fees: number | null;
  readonly labelCost: number | null;
  readonly marketplace: string;
}

const dayFormats = new Map<string, Intl.DateTimeFormat>();

/** `2026-12-14`: the day a moment falls on in a time zone. */
export function dayIn(timeZone: string, moment: Date): string {
  let format = dayFormats.get(timeZone);
  if (format === undefined) {
    // en-CA writes a day as the contract does: year, month, day, with dashes.
    format = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dayFormats.set(timeZone, format);
  }
  return format.format(moment);
}

/**
 * The sale's fees as the one amount the form opens with: its only fee line's. Null for a sale
 * with no fee line, and for one with several: the page adds no amounts up (every sum is the
 * server's), so the field then opens empty, which leaves the fees as they are.
 */
export function feesOf(sale: Sale): number | null {
  const [only, ...others] = sale.fees ?? [];
  return only === undefined || others.length > 0 ? null : only.amount.amountCents;
}

/** Whether Edit is offered: only on a sale that stands. */
export function canEdit(sale: Sale): boolean {
  return sale.status === 'detected' || sale.status === 'confirmed' || sale.status === 'shipped';
}

/** Whether where it sold can be corrected: only on a sale she marked sold herself. */
export function canChangeShop(sale: Sale): boolean {
  return sale.detectionSource === 'manual';
}

/** The form as the sale has it. */
export function formOf(sale: Sale, timeZone: string): SaleForm {
  return {
    prices: Object.fromEntries(sale.items.map((item) => [item.itemId, item.salePrice.amountCents])),
    shippingCharged: sale.shippingCharged?.amountCents ?? 0,
    soldOn: dayIn(timeZone, new Date(sale.soldAt)),
    fees: feesOf(sale),
    labelCost: sale.shippingCost?.amountCents ?? null,
    marketplace: sale.marketplace,
  };
}

/**
 * Why the form cannot be saved as typed. What depends on a sum (fees above what the buyer
 * paid) is the server's to refuse, in its own words.
 */
export function problemIn(sale: Sale, form: SaleForm, today: string): string | undefined {
  if (sale.items.some((item) => (form.prices[item.itemId] ?? null) === null)) {
    return 'Type what each item sold for.';
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.soldOn) || form.soldOn > today) {
    return 'Choose the day it sold, today or earlier.';
  }
  return undefined;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * The sale's moment on the day she picked: the same time of day on that day, and never after
 * now. Undefined when the day is the sale's own.
 */
export function movedTo(
  soldOn: string,
  soldAt: string,
  timeZone: string,
  now: Date = new Date(),
): string | undefined {
  const sold = new Date(soldAt);
  const was = dayIn(timeZone, sold);
  if (soldOn === was) return undefined;
  const days = Math.round(
    (Date.parse(`${soldOn}T00:00:00Z`) - Date.parse(`${was}T00:00:00Z`)) / DAY,
  );
  const moved = sold.getTime() + days * DAY;
  // Where the clocks changed between the two days, the same time of day is an hour off, which
  // near midnight is the day beside the one she picked.
  const onTheDay =
    [moved, moved + HOUR, moved - HOUR].find(
      (candidate) => dayIn(timeZone, new Date(candidate)) === soldOn,
    ) ?? moved;
  return new Date(Math.min(onTheDay, now.getTime())).toISOString();
}

/** Only the figures she changed; undefined when everything is as the sale has it. */
export function figuresOf(
  sale: Sale,
  form: SaleForm,
  timeZone: string,
  now: Date = new Date(),
): SaleFigures | undefined {
  const { currency } = sale.salePrice;
  const money = (amountCents: number) => ({ amountCents, currency });
  const items = sale.items.flatMap((item) => {
    const cents = form.prices[item.itemId] ?? null;
    return cents === null || cents === item.salePrice.amountCents
      ? []
      : [{ itemId: item.itemId, salePrice: money(cents) }];
  });
  const shipping = form.shippingCharged ?? 0;
  const soldAt = movedTo(form.soldOn, sale.soldAt, timeZone, now);
  const figures: SaleFigures = {
    ...(soldAt === undefined ? {} : { soldAt }),
    ...(canChangeShop(sale) && isShop(form.marketplace) && form.marketplace !== sale.marketplace
      ? { marketplace: form.marketplace }
      : {}),
    ...(items.length === 0 ? {} : { items }),
    ...(shipping === (sale.shippingCharged?.amountCents ?? 0)
      ? {}
      : { shippingCharged: money(shipping) }),
    ...(form.fees === null || form.fees === feesOf(sale) ? {} : { fees: money(form.fees) }),
    ...(form.labelCost === null || form.labelCost === sale.shippingCost?.amountCents
      ? {}
      : { shippingCost: money(form.labelCost) }),
  };
  return Object.keys(figures).length === 0 ? undefined : figures;
}

/** What Listora says about the fees as they are now, under their field. */
export function feesHint(sale: Sale): string {
  const shop = marketplaceName(sale.marketplace);
  const count = sale.fees?.length ?? 0;
  if (count === 0) return 'None recorded yet.';
  // Several fees are not added up here: the field opens empty and says what typing does.
  const several =
    count > 1
      ? ` Leave this empty to keep the ${String(count)} fees on the sale's page, or type one amount to stand for them all.`
      : '';
  if (sale.correctedFigures?.includes('fees') === true) {
    return `As you corrected them. A later read of ${shop} leaves them.${several}`;
  }
  if (sale.feesEstimated === true) {
    return `Listora's estimate. Type what ${shop} took to make it exact.${several}`;
  }
  return `As ${shop} reported them.${several}`;
}

type SaleExplanation = components['schemas']['SaleExplanation'];
export type HistoryEntry = components['schemas']['ActivityEntry'];

/**
 * The sale's history to show: the changes to the sale itself (the sale, each correction),
 * newest first as the server sends them. Empty until she corrected a figure: a sale as it was
 * recorded has no history to read beyond when it sold, which the page already says.
 */
export function historyOf(explanation: SaleExplanation, sale: Sale): readonly HistoryEntry[] {
  if ((sale.correctedFigures ?? []).length === 0) return [];
  return explanation.entries.filter((entry) => entry.kind === 'item');
}

/** Whose a fee line is, under its amount: Listora's estimate, hers once corrected, or the shop's. */
export function feeNote(fee: { readonly source: string }, sale: Sale): string {
  if (fee.source === 'estimated') return 'Estimated';
  return sale.correctedFigures?.includes('fees') === true
    ? 'Corrected by you'
    : `From ${marketplaceName(sale.marketplace)}`;
}

const FIGURES: readonly (readonly [KnownSaleFigure, string])[] = [
  ['sale_price', 'what it sold for'],
  ['sold_at', 'the day'],
  ['marketplace', 'where it sold'],
  ['shipping_charged', 'the shipping the buyer paid'],
  ['fees', 'the fees'],
  ['shipping_cost', 'the label cost'],
];

/** "the fees", "the fees and the day", "the fees, the day, and the label cost". */
function listed(parts: readonly string[]): string {
  if (parts.length <= 2) return parts.join(' and ');
  return `${parts.slice(0, -1).join(', ')}, and ${parts.at(-1) ?? ''}`;
}

/**
 * Whose the sale's figures are: "Depop reported what it sold for and the day. You corrected
 * the fees." Undefined for a sale she marked sold herself and never corrected: every figure is
 * as she typed it, which needs no saying.
 */
export function figuresNote(sale: Sale): string | undefined {
  const corrected: readonly string[] = sale.correctedFigures ?? [];
  const sentences: string[] = [];
  if (!canChangeShop(sale)) {
    const reported = FIGURES.filter(
      ([figure]) =>
        (figure === 'sale_price' || figure === 'sold_at') && !corrected.includes(figure),
    ).map(([, words]) => words);
    if (reported.length > 0) {
      sentences.push(`${marketplaceName(sale.marketplace)} reported ${listed(reported)}.`);
    }
  }
  const hers = FIGURES.filter(([figure]) => corrected.includes(figure)).map(([, words]) => words);
  if (hers.length > 0) sentences.push(`You corrected ${listed(hers)}.`);
  return sentences.length === 0 ? undefined : sentences.join(' ');
}
