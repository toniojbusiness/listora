// A listing that did not go through, on the website (docs/features/failed-posts.md): the read
// the frame and the item's page share, how Try again is sent, and the few words the server does
// not send. The sentences, the fields, and their order are the server's.
import type { components } from '@listora/api-contract/types';

import { newIdempotencyKey, type ApiClient } from '../../api/client.ts';
import { unwrap } from '../../api/problem.ts';

export type FailedPost = components['schemas']['FailedPost'];
export type FailedPostField = components['schemas']['FailedPostField'];

/** Every read of failed listings, so one change asks them all again. */
export const FAILED_POSTS_KEY = ['items', 'failed-posts'] as const;

/** How often the frame looks for a listing that failed, while its tab is the one showing. */
export const FAILED_POSTS_EVERY_MS = 30_000;

/** The listings that did not go through, newest first; one listing's own with `listingId`. */
export async function readFailedPosts(
  api: ApiClient,
  options: { readonly listingId?: string; readonly signal?: AbortSignal } = {},
): Promise<readonly FailedPost[]> {
  const answer = unwrap(
    await api.GET('/v1/failed-posts', {
      params: {
        query: {
          limit: 100,
          ...(options.listingId === undefined ? {} : { listingId: options.listingId }),
        },
      },
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    }),
  );
  // An answer that is not the contract's shape is no failed listing, never a broken page.
  const data: unknown = (answer as { data?: unknown }).data;
  return Array.isArray(data) ? data.filter(isFailedPost) : [];
}

function isFailedPost(value: unknown): value is FailedPost {
  if (typeof value !== 'object' || value === null) return false;
  const post = value as Partial<Record<keyof FailedPost, unknown>>;
  const item = post.item as { sku?: unknown } | undefined | null;
  return (
    typeof post.id === 'string' &&
    typeof post.listingId === 'string' &&
    typeof post.failedAt === 'string' &&
    typeof post.shopName === 'string' &&
    typeof post.message === 'string' &&
    typeof item === 'object' &&
    item !== null &&
    typeof item.sku === 'string' &&
    Array.isArray(post.fields)
  );
}

/** One failure of one listing: a later try that fails again is another one. */
export function failureKey(post: FailedPost): string {
  return `${post.id}|${post.failedAt}`;
}

/** "2 could not be listed on Depop", or "3 could not be listed" across several shops. */
export function failedListTitle(posts: readonly FailedPost[]): string {
  const shops = new Set(posts.map((post) => post.marketplace));
  const [first] = posts;
  const count = String(posts.length);
  return shops.size === 1 && first !== undefined
    ? `${count} could not be listed on ${first.shopName}`
    : `${count} could not be listed`;
}

/** Whether a listing's newest change is a listing or a put back for sale that failed. */
export function didNotGoThrough(listing: components['schemas']['Listing']): boolean {
  const change = listing.latestOperation;
  return change?.status === 'failed' && (change.kind === 'create' || change.kind === 'relist');
}

/** The item's own fields the website's Edit item form has. */
const ITEM_FORM_FIELDS: ReadonlySet<string> = new Set(['brand', 'size', 'condition']);

/**
 * The screen of the website that changes a field: Edit item for the item's own brand, size, and
 * condition, Edit photos for its photos. The listing's own text, and the item's colors and
 * material, are changed in the Listora app, which this says when a field is hers to change but
 * the website has no screen for it (`app`). `none` when it cannot be changed now.
 */
export function editorOf(field: FailedPostField): 'item' | 'photos' | 'app' | 'none' {
  if (field.editor === undefined) return 'none';
  if (field.editor === 'photos') return 'photos';
  if (field.editor === 'item' && ITEM_FORM_FIELDS.has(field.key)) return 'item';
  return 'app';
}

/** What the failed try's record says of a field, in a word; nothing where nothing is recorded. */
export function stateWords(
  field: FailedPostField,
  shopName: string,
): { readonly words: string; readonly tone: 'danger' | 'success' | undefined } | null {
  switch (field.state) {
    case 'refused':
      return { words: `${shopName} refused it`, tone: 'danger' };
    case 'kept':
      return { words: 'Fine', tone: 'success' };
    case 'changed':
      return { words: 'Changed, not sent yet', tone: undefined };
    case 'unknown':
    default:
      // Nothing is recorded, or a state added after this build: nothing is claimed.
      return null;
  }
}

/**
 * Sends the listing again the way the server says: its own retry, or the listing's publish or
 * put back for sale. `key` is one try's: sent again as it is when its answer never arrived.
 */
export async function tryAgain(api: ApiClient, post: FailedPost, key: string): Promise<void> {
  const header = { 'Idempotency-Key': key };
  switch (post.tryAgain) {
    case 'retry':
      unwrap(
        await api.POST('/v1/operations/{operationId}/retry', {
          params: { path: { operationId: post.id }, header },
        }),
      );
      return;
    case 'publish':
      unwrap(
        await api.POST('/v1/listings/{listingId}/publish', {
          params: { path: { listingId: post.listingId }, header },
        }),
      );
      return;
    case 'relist':
      unwrap(
        await api.POST('/v1/listings/{listingId}/relist', {
          params: { path: { listingId: post.listingId }, header },
        }),
      );
      return;
    case undefined:
    default:
      throw new Error('this listing cannot be tried again from here');
  }
}

export { newIdempotencyKey };
