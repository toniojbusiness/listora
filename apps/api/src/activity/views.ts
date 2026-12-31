import type {
  ActivityEntry as ContractEntry,
  SaleExplanation as ContractExplanation,
} from '@listora/api-contract';
import type { ActivityEntry, RemovalCursor, SaleExplanation } from '@listora/activity';

import { ApiError } from '../errors.ts';

/** Where each package photo is read from: its signed read URL, by key (`packPhotoUrls`). */
export interface ActivityUrls {
  photoUrls: ReadonlyMap<string, string>;
}

/**
 * The contract's `ActivityEntry` as the seller sees it: absent instead of null, words within
 * their limits, and none of Listora's diagnostics (step timings, error codes, run references).
 */
export function activityEntryView(entry: ActivityEntry, urls: ActivityUrls): ContractEntry {
  const photoUrl = entry.photoKey === null ? undefined : urls.photoUrls.get(entry.photoKey);
  return {
    id: entry.id,
    at: entry.at.toISOString(),
    kind: entry.kind,
    source: entry.source,
    outcome: entry.outcome,
    ...(entry.marketplace === null ? {} : { marketplace: entry.marketplace }),
    title: entry.title.slice(0, 300),
    ...(entry.detail === null ? {} : { detail: entry.detail.slice(0, 1000) }),
    ...(entry.itemId === null ? {} : { itemId: entry.itemId }),
    ...(entry.listingId === null ? {} : { listingId: entry.listingId }),
    ...(entry.operationId === null ? {} : { operationId: entry.operationId }),
    ...(entry.saleId === null ? {} : { saleId: entry.saleId }),
    ...(photoUrl === undefined ? {} : { photoUrl }),
  };
}

export function saleExplanationView(
  explanation: SaleExplanation,
  urls: ActivityUrls,
): ContractExplanation {
  return {
    saleId: explanation.saleId,
    marketplace: explanation.marketplace,
    ...(explanation.externalOrderId === null
      ? {}
      : { externalOrderId: explanation.externalOrderId }),
    soldAt: explanation.soldAt.toISOString(),
    recordedAt: explanation.recordedAt.toISOString(),
    detectionSource: explanation.detectionSource,
    detection: explanation.detection,
    ...(explanation.reportedAt === null
      ? {}
      : { reportedAt: explanation.reportedAt.toISOString() }),
    delists: explanation.delists.map((delist) => ({
      itemId: delist.itemId,
      marketplace: delist.marketplace,
      ...(delist.listingId === null ? {} : { listingId: delist.listingId }),
      ...(delist.operationId === null ? {} : { operationId: delist.operationId }),
      ...(delist.taskId === null ? {} : { taskId: delist.taskId }),
      status: delist.status,
      result: delist.result.slice(0, 1000),
      startedAt: delist.startedAt.toISOString(),
      ...(delist.settledAt === null ? {} : { settledAt: delist.settledAt.toISOString() }),
    })),
    entries: explanation.entries.map((entry) => activityEntryView(entry, urls)),
  };
}

const CURSOR_VERSION = 't1';

/** A page cursor: the time of the page's last (oldest) entry; the next page is older. */
export function encodeActivityCursor(at: Date): string {
  return Buffer.from(`${CURSOR_VERSION}:${String(at.getTime())}`).toString('base64url');
}

/** The time a cursor continues before; `400 invalid_request` for one this server did not issue. */
export function decodeActivityCursor(cursor: string): Date {
  const [version, ms] = Buffer.from(cursor, 'base64url').toString('utf8').split(':');
  const time = Number(ms);
  if (version !== CURSOR_VERSION || ms === undefined || !/^\d{1,15}$/.test(ms)) throw lostPlace();
  return new Date(time);
}

const REMOVAL_CURSOR = /^r1:(\d{1,15}):([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/;

/** A page cursor of the removals: the last entry's time and its operation. */
export function encodeRemovalCursor(after: RemovalCursor): string {
  return Buffer.from(`r1:${String(after.atMs)}:${after.operationId}`).toString('base64url');
}

/** Where a removals cursor continues; `400 invalid_request` for one this server did not issue. */
export function decodeRemovalCursor(cursor: string): RemovalCursor {
  const [, ms, operationId] =
    REMOVAL_CURSOR.exec(Buffer.from(cursor, 'base64url').toString('utf8')) ?? [];
  if (ms === undefined || operationId === undefined) throw lostPlace();
  return { atMs: Number(ms), operationId };
}

function lostPlace(): ApiError {
  return new ApiError(
    'invalid_request',
    'Listora lost its place in this list. Pull down to load it again from the top.',
  );
}
