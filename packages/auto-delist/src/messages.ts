/**
 * The push notifications auto-delist sends (docs/features/auto-delist.md). Each names the item
 * and says what is left and who does it: Listora (API and automated listings), the seller's
 * iPhone (automated listings that run there), or the seller (assisted ones).
 * They are time-sensitive, grouped per item on the device, and open the item when tapped.
 */
import type { Marketplace } from '@listora/db';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';
import type { PushNotification } from '@listora/push';

import { listNames, type DelistResult } from './results.ts';

const LABEL_MAX_LENGTH = 60;

/**
 * The item as the seller knows it: its title. One without a title is named by the code the seller
 * sees (docs/features/clients.md), never by the system code.
 */
export function itemLabel(item: { title: string | null; client_code: string | null }): string {
  const title = item.title?.trim() ?? '';
  if (title === '') return item.client_code === null ? 'An item' : `Item ${item.client_code}`;
  return title.length <= LABEL_MAX_LENGTH ? title : `${title.slice(0, LABEL_MAX_LENGTH - 3)}...`;
}

interface PushContext {
  accountId: string;
  itemId: string;
  saleId: string;
  label: string;
  soldOn: Marketplace;
}

function push(
  context: PushContext,
  category: string,
  title: string,
  body: string,
  data: Record<string, string>,
): PushNotification {
  return {
    accountId: context.accountId,
    category,
    title,
    body,
    urgency: 'time_sensitive',
    threadId: `item:${context.itemId}`,
    data: { itemId: context.itemId, saleId: context.saleId, ...data },
  };
}

/**
 * Right after the sale: what Listora delists itself, what it delists from the seller's iPhone
 * once the notification is tapped (docs/features/phone-execution.md), and what the seller has
 * to. With delists on the phone it also tries to wake the app at once, which iOS may not do.
 */
export function soldNotification(
  context: PushContext & { delistRunId: string },
  targets: {
    listora: readonly Marketplace[];
    phone?: readonly Marketplace[];
    seller: readonly Marketplace[];
  },
): PushNotification {
  const phone = targets.phone ?? [];
  const parts = [`${context.label} sold on ${MARKETPLACE_NAMES[context.soldOn]}.`];
  if (targets.listora.length > 0) {
    parts.push(`Listora is ending its listing on ${listNames(targets.listora)}.`);
  }
  if (phone.length > 0)
    parts.push(`Tap to open Listora, so it can end the listing on ${listNames(phone)}.`);
  if (targets.seller.length > 0)
    parts.push(`End its listing on ${listNames(targets.seller)} now, before it sells twice.`);
  const notification = push(
    context,
    'item_sold',
    `Sold on ${MARKETPLACE_NAMES[context.soldOn]}`,
    parts.join(' '),
    { delistRunId: context.delistRunId },
  );
  return phone.length > 0 ? { ...notification, wakesApp: true } : notification;
}

/** What is still open, by who has to act. */
function openParts(results: readonly DelistResult[]): string[] {
  const where = (states: readonly DelistResult['state'][]) =>
    results.filter((result) => states.includes(result.state)).map((result) => result.marketplace);
  const parts: string[] = [];
  const action = where(['needs_user_action']);
  if (action.length > 0)
    parts.push(`End its listing on ${listNames(action)} now, before it sells twice.`);
  const failed = where(['failed']);
  if (failed.length > 0) {
    parts.push(
      `Listora couldn't end its listing on ${listNames(failed)}. Open Listora and tap Retry.`,
    );
  }
  const open = results.filter(
    (result) => result.state === 'pending' || result.state === 'verifying',
  );
  const onPhone = open
    .filter((result) => result.operation.phoneWait?.running === false)
    .map((result) => result.marketplace);
  if (onPhone.length > 0) {
    parts.push(`Open Listora, so it can end the listing on ${listNames(onPhone)}.`);
  }
  const pending = open
    .filter((result) => result.operation.phoneWait?.running !== false)
    .map((result) => result.marketplace);
  if (pending.length > 0)
    parts.push(`Listora is still ending its listing on ${listNames(pending)}.`);
  return parts;
}

/** Ten minutes after the sale, anything not delisted or confirmed yet. */
export function reminderNotification(
  context: PushContext & { delistRunId: string },
  open: readonly DelistResult[],
): PushNotification {
  return wakeForPhone(
    open,
    push(
      context,
      'delist_reminder',
      `Still for sale: ${context.label}`,
      [`It sold on ${MARKETPLACE_NAMES[context.soldOn]} 10 minutes ago.`, ...openParts(open)].join(
        ' ',
      ),
      { delistRunId: context.delistRunId },
    ),
  );
}

/** Thirty minutes after the sale: the same, now as a double-sale risk. */
export function escalationNotification(
  context: PushContext & { delistRunId: string },
  open: readonly DelistResult[],
): PushNotification {
  return wakeForPhone(
    open,
    push(
      context,
      'delist_escalation',
      `It could sell twice: ${context.label}`,
      [
        `It sold on ${MARKETPLACE_NAMES[context.soldOn]} 30 minutes ago and is still for sale on ${listNames(open.map((result) => result.marketplace))}.`,
        ...openParts(open),
      ].join(' '),
      { delistRunId: context.delistRunId },
    ),
  );
}

/** An alert about delists that may wait for the seller's iPhone also tries to wake the app. */
function wakeForPhone(
  open: readonly DelistResult[],
  notification: PushNotification,
): PushNotification {
  return open.some((result) => result.mode === 'automation')
    ? { ...notification, wakesApp: true }
    : notification;
}

/** An item that had sold sold again: one of the orders must be canceled. */
export function doubleSaleNotification(
  context: PushContext & { taskId: string; earlierSoldOn: Marketplace },
): PushNotification {
  const again =
    context.earlierSoldOn === context.soldOn
      ? `again on ${MARKETPLACE_NAMES[context.soldOn]}`
      : `on ${MARKETPLACE_NAMES[context.soldOn]} after it sold on ${MARKETPLACE_NAMES[context.earlierSoldOn]}`;
  return push(
    context,
    'double_sale',
    `Sold twice: ${context.label}`,
    `It sold ${again}. One of the two orders has to be canceled. Open Listora for the steps.`,
    { taskId: context.taskId },
  );
}
