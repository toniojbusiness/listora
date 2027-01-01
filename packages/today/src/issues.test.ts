import { DELIST_SLA, type DelistResult, type DelistRunView } from '@listora/auto-delist';
import { describe, expect, it } from 'vitest';

import { askIssue, runIssues } from './issues.ts';

const NOW = new Date('2026-12-31T20:00:00.000Z');
const ago = (ms: number) => new Date(NOW.getTime() - ms);
const item = { id: 'item-1', sku: 'AJ-000001', title: 'Denim jacket' };
const NONE: ReadonlySet<string> = new Set();

const result = (
  marketplace: DelistResult['marketplace'],
  state: DelistResult['state'],
  overrides: Partial<DelistResult> = {},
): DelistResult =>
  ({
    marketplace,
    state,
    listingId: `listing-${marketplace}`,
    operationId: `op-${marketplace}`,
    operation: { errorMessage: null },
    display: { tone: 'failed', label: state },
    userTaskId: null,
    ...overrides,
  }) as DelistResult;

const run = (
  results: DelistResult[],
  startedAt = ago(60_000),
  saleStatus: DelistRunView['saleStatus'] = 'detected',
): DelistRunView =>
  ({
    id: 'run-1',
    saleId: 'sale-1',
    soldOn: 'ebay',
    saleStatus,
    startedAt,
    results,
  }) as DelistRunView;

describe('marketplace issues', () => {
  it('has one per listing that could not be ended, each with the one thing that settles it', () => {
    const issues = runIssues(
      run([
        result('depop', 'failed', {
          operation: { errorMessage: "Depop didn't answer." } as DelistResult['operation'],
        }),
        result('poshmark', 'needs_user_action', { userTaskId: 'task-1' }),
        result('mercari', 'canceled'),
        result('vinted', 'delisted'),
      ]),
      item,
      NONE,
      NOW,
    );
    expect(issues.map((issue) => [issue.marketplace, issue.title, issue.action])).toEqual([
      ['depop', 'Still for sale on Depop', 'retry'],
      ['poshmark', 'Still for sale on Poshmark', 'open_task'],
      ['mercari', 'Still for sale on Mercari', 'open_item'],
    ]);
    expect(issues[0]).toMatchObject({
      operationId: 'op-depop',
      detail: "It sold on eBay, but Listora couldn't end its Depop listing. Depop didn't answer.",
    });
  });

  it('says nothing while Listora ends the listings, until that takes too long or she tried again', () => {
    const pending = (startedAt?: Date) => run([result('depop', 'pending')], startedAt);
    expect(runIssues(pending(), item, NONE, NOW)).toEqual([]);
    expect(runIssues(pending(ago(DELIST_SLA.realertAfterMs)), item, NONE, NOW)).toHaveLength(1);
    // After Retry it stays, with what is happening now, until the listing is ended.
    expect(runIssues(pending(), item, new Set(['op-depop']), NOW)).toHaveLength(1);
  });

  it('stays after the order shipped, and goes when the sale is undone', () => {
    const failed = [result('depop', 'failed')];
    expect(runIssues(run(failed, ago(1), 'shipped'), item, NONE, NOW)).toHaveLength(1);
    expect(runIssues(run(failed, ago(1), 'canceled'), item, NONE, NOW)).toEqual([]);
    expect(runIssues(run(failed, ago(1), 'returned'), item, NONE, NOW)).toEqual([]);
  });

  it('has the question Listora asks before it ends a listing it is not sure of', () => {
    expect(
      askIssue({
        taskId: 'task-2',
        listingId: 'listing-2',
        marketplace: 'poshmark',
        item,
        saleId: 'sale-1',
        soldOn: 'depop',
      }),
    ).toMatchObject({
      title: 'Still for sale on Poshmark: end the listing?',
      action: 'open_task',
      taskId: 'task-2',
    });
  });
});
