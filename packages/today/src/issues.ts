/**
 * The marketplace issues Today keeps apart from packing and shipping (docs/features/today.md,
 * "Marketplace issues"): one per listing that is still for sale on another shop although its item
 * sold, and that Listora could not end by itself. Each says where, why, and the one thing that
 * settles it. An issue never holds up an order, and stays, also after the order shipped, until
 * the listing is ended, the seller answers, or the sale is undone.
 */
import {
  ALERT_STATES,
  DELIST_SLA,
  type DelistResult,
  type DelistResultState,
  type DelistRunView,
} from '@listora/auto-delist';
import type { Marketplace } from '@listora/db';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';
import type { StatusDisplay } from '@listora/operations';

import type { TodayItemRef } from './cards.ts';

/** What settles an issue: Retry on the card, the task that has the steps, or the item. */
export const ISSUE_ACTIONS = ['retry', 'open_task', 'open_item'] as const;
export type IssueAction = (typeof ISSUE_ACTIONS)[number];

export interface TodayIssue {
  /** Stable while the issue lasts, so a client can animate one leaving. */
  id: string;
  item: TodayItemRef;
  saleId: string | null;
  soldOn: Marketplace | null;
  /** The listing still for sale, and its shop. */
  listingId: string;
  marketplace: Marketplace;
  title: string;
  detail: string;
  status: StatusDisplay;
  action: IssueAction;
  /** What `retry` tries again. */
  operationId: string | null;
  /** What `open_task` opens. */
  taskId: string | null;
}

/**
 * The issues of one delist run: every listing it could not end, and one still under way when the
 * run is late or the seller already asked to try it again (`retried`), so an issue she saw stays
 * until it is settled. None once the sale was canceled or returned.
 */
export function runIssues(
  run: DelistRunView,
  item: TodayItemRef,
  retried: ReadonlySet<string>,
  now: Date,
): TodayIssue[] {
  if (run.saleStatus === 'canceled' || run.saleStatus === 'returned') return [];
  const late = now.getTime() - run.startedAt.getTime() >= DELIST_SLA.realertAfterMs;
  return run.results.flatMap((result) => {
    const underWay = result.state === 'pending' || result.state === 'verifying';
    if (underWay && !late && !retried.has(result.operationId)) return [];
    if (!needsAttention(result.state)) return [];
    const shop = MARKETPLACE_NAMES[result.marketplace];
    return [
      {
        id: `issue:${result.operationId}`,
        item,
        saleId: run.saleId,
        soldOn: run.soldOn,
        listingId: result.listingId,
        marketplace: result.marketplace,
        title: `Still for sale on ${shop}`,
        detail: issueDetail(result, MARKETPLACE_NAMES[run.soldOn], shop),
        status: result.display,
        action: issueAction(result),
        operationId: result.operationId,
        taskId: result.userTaskId,
      },
    ];
  });
}

function needsAttention(state: DelistResultState): boolean {
  return state === 'canceled' || (ALERT_STATES as readonly DelistResultState[]).includes(state);
}

function issueDetail(result: DelistResult, soldOn: string, shop: string): string {
  switch (result.state) {
    case 'failed':
      return `It sold on ${soldOn}, but Listora couldn't end its ${shop} listing. ${
        result.operation.errorMessage ?? `Try again, or end it in the ${shop} app.`
      }`;
    case 'needs_user_action':
      return `It sold on ${soldOn}. Listora can't end its ${shop} listing for you, so end it there before it sells twice.`;
    case 'canceled':
      return `It sold on ${soldOn}, and Listora stopped before it ended the ${shop} listing. Check it in the ${shop} app.`;
    case 'pending':
    case 'verifying':
    case 'delisted':
    case 'user_confirmed':
      return `It sold on ${soldOn}. Listora is still ending its ${shop} listing.`;
  }
}

function issueAction(result: DelistResult): IssueAction {
  if (result.state === 'failed') return 'retry';
  return result.state === 'needs_user_action' && result.userTaskId !== null
    ? 'open_task'
    : 'open_item';
}

/** An open task that asks whether to end a listing (`askToEndListing`): hers to answer. */
export interface AskFact {
  taskId: string;
  listingId: string;
  marketplace: Marketplace;
  item: TodayItemRef;
  saleId: string | null;
  soldOn: Marketplace | null;
}

export function askIssue(ask: AskFact): TodayIssue {
  const shop = MARKETPLACE_NAMES[ask.marketplace];
  const sold = ask.soldOn === null ? 'It sold' : `It sold on ${MARKETPLACE_NAMES[ask.soldOn]}`;
  return {
    id: `issue:task:${ask.taskId}`,
    item: ask.item,
    saleId: ask.saleId,
    soldOn: ask.soldOn,
    listingId: ask.listingId,
    marketplace: ask.marketplace,
    title: `Still for sale on ${shop}: end the listing?`,
    detail: `${sold}, and Listora isn't sure this ${shop} listing is the same garment. Say whether to end it.`,
    status: { tone: 'action_needed', label: 'Waiting for your answer' },
    action: 'open_task',
    operationId: null,
    taskId: ask.taskId,
  };
}
