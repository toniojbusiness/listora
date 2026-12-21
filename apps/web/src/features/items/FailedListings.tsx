// What opens by itself when listings fail while the website is open
// (docs/features/failed-posts.md): the details of the one that failed, or, when several failed
// at once, one short list ("2 could not be listed on Depop") whose rows each open their own
// details. Never one dialog per failure. What had already failed when the website was opened
// is not news: it stays on its item's page, with "Check details".
//
// The inventory and an item's page draw this, the screens where a listing's state shows. It
// stays quiet: a read that fails shows nothing, and the next look waits longer.
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';

import { useApi } from '../../app-context.tsx';
import { Button, Dialog, Stack, Thumbnail } from '../../design/index.ts';
import {
  FAILED_POSTS_EVERY_MS,
  FAILED_POSTS_KEY,
  failedListTitle,
  failureKey,
  readFailedPosts,
  type FailedPost,
} from './failed-listings.ts';

import './items.css';

// The details bring the item's editors with them, so they load when a listing first fails.
const FailedListingDialog = lazy(async () => ({
  default: (await import('./FailedListingDialog.tsx')).FailedListingDialog,
}));

/**
 * The failures that are news since the look before: none at the first look, which only notes
 * what had already failed. `known` is kept between looks.
 */
export function newFailures(
  known: Set<string> | undefined,
  posts: readonly FailedPost[],
): { readonly known: Set<string>; readonly fresh: readonly FailedPost[] } {
  const keys = posts.map(failureKey);
  if (known === undefined) return { known: new Set(keys), fresh: [] };
  // The server lists the newest first; she reads them in the order they failed.
  const fresh = posts.filter((post) => !known.has(failureKey(post))).toReversed();
  return { known: new Set([...known, ...keys]), fresh };
}

export function FailedListings() {
  const api = useApi();
  const looked = useQuery({
    queryKey: [...FAILED_POSTS_KEY, 'all'],
    queryFn: async ({ signal }) => readFailedPosts(api, { signal }),
    // A look that failed is not asked again at once: the next one waits four times as long.
    refetchInterval: (query) =>
      query.state.status === 'error' ? FAILED_POSTS_EVERY_MS * 4 : FAILED_POSTS_EVERY_MS,
    retry: false,
  });
  const known = useRef<Set<string> | undefined>(undefined);
  /** What is open: the failures being shown, and the one whose details are open. */
  const [shown, setShown] = useState<readonly FailedPost[]>([]);
  const [waiting, setWaiting] = useState<readonly FailedPost[]>([]);
  const [picked, setPicked] = useState<string | undefined>(undefined);
  /** Whether what is open is the short list of several, or one listing's details alone. */
  const [listed, setListed] = useState(false);

  const posts = looked.data;
  useEffect(() => {
    if (posts === undefined) return;
    const next = newFailures(known.current, posts);
    known.current = next.known;
    if (next.fresh.length === 0) return;
    const stillFailed = new Set(posts.map(failureKey));
    setWaiting((current) => [
      ...current.filter((post) => stillFailed.has(failureKey(post))),
      ...next.fresh,
    ]);
  }, [posts]);
  // One at a time: what failed while a dialog is open waits until it is closed.
  useEffect(() => {
    if (shown.length > 0 || waiting.length === 0) return;
    setShown(waiting);
    setWaiting([]);
    setListed(waiting.length > 1);
    setPicked(waiting.length === 1 ? waiting[0]?.listingId : undefined);
  }, [shown, waiting]);

  if (shown.length === 0) return null;
  const close = (): void => {
    setShown([]);
    setPicked(undefined);
  };
  const one = shown.find((post) => post.listingId === picked);
  // A list stays a list while one of its listings is open, however many are left on it.
  const several = listed;
  return (
    <>
      <Dialog
        open={several && one === undefined}
        onClose={close}
        title={failedListTitle(shown)}
        actions={<Button onClick={close}>Not now</Button>}
      >
        <Stack gap="sm">
          <p className="items-note">Open each one to check what the shop was given.</p>
          <ul className="items-failed-list" aria-label={failedListTitle(shown)}>
            {shown.map((post) => (
              <li key={post.listingId}>
                <button
                  type="button"
                  className="items-failed-row"
                  onClick={() => {
                    setPicked(post.listingId);
                  }}
                >
                  <Thumbnail src={post.item.thumbnailUrl} size="small" />
                  <span className="items-failed-row-words">
                    <span className="ds-type-emphasis">
                      {post.item.sku}
                      {post.item.title === undefined ? '' : `, ${post.item.title}`}
                    </span>
                    <span className="items-note">{post.message}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Stack>
      </Dialog>
      {one === undefined ? null : (
        <Suspense fallback={null}>
          <FailedListingDialog
            key={one.listingId}
            listingId={one.listingId}
            post={one}
            open
            // From a list, closing one's details goes back to the others.
            onClose={
              several
                ? () => {
                    setPicked(undefined);
                  }
                : close
            }
            // Sent again: it leaves the list, which closes after the last.
            onSent={() => {
              setShown((current) => current.filter((post) => post.listingId !== one.listingId));
            }}
          />
        </Suspense>
      )}
    </>
  );
}
