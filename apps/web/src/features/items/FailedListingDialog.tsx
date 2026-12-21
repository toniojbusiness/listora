// The details of a listing that did not go through (docs/features/failed-posts.md): the listing
// as its shop would get it, in the order of the shop's own form, the field the shop refused
// first with why. A field the website has a screen for opens that screen (Edit item, Edit
// photos); the listing's own text is changed in the Listora app, and says so. "Try again" is
// the listing's own retry; "Not now" closes the details and leaves the listing as it was.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';

import { problemWords, unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import {
  Banner,
  BrightTag,
  Button,
  Dialog,
  LoadingState,
  Stack,
  Thumbnail,
  toast,
} from '../../design/index.ts';
import {
  editorOf,
  FAILED_POSTS_KEY,
  newIdempotencyKey,
  readFailedPosts,
  stateWords,
  tryAgain,
  type FailedPost,
  type FailedPostField,
} from './failed-listings.ts';
import { ItemEditDialog } from './ItemEditDialog.tsx';
import { ItemPhotosDialog } from './ItemPhotosDialog.tsx';

import './items.css';

/** One field of the shop's form: its name, what the shop gets, and what the record says of it. */
function FieldRow({
  field,
  shopName,
  onEdit,
}: {
  readonly field: FailedPostField;
  readonly shopName: string;
  /** Opens the website's screen for the field; absent when it has none. */
  readonly onEdit: (() => void) | undefined;
}) {
  const state = stateWords(field, shopName);
  const editor = editorOf(field);
  return (
    <li
      className="items-failed-field"
      data-refused={field.state === 'refused' ? 'true' : undefined}
    >
      <div className="items-failed-field-head">
        <h3 className="ds-type-emphasis">{field.label}</h3>
        {state === null ? null : (
          <BrightTag tone={state.tone} {...(field.state === 'kept' ? { icon: 'check' } : {})}>
            {state.words}
          </BrightTag>
        )}
      </div>
      {field.photos === undefined || field.photos.length === 0 ? (
        <p className={field.value === undefined ? 'items-note' : 'items-failed-value'}>
          {field.value ?? 'Nothing filled in'}
        </p>
      ) : (
        <ul className="items-failed-photos" aria-label={field.value ?? 'Photos'}>
          {field.photos.map((photo) => (
            <li key={photo.id}>
              <Thumbnail src={photo.url} />
            </li>
          ))}
        </ul>
      )}
      {field.state === 'refused' && field.reason !== undefined ? (
        <p className="items-failed-reason">{field.reason}</p>
      ) : null}
      {onEdit === undefined ? null : (
        <>
          {field.alsoChanges === undefined ? null : (
            <p className="items-note">{field.alsoChanges}</p>
          )}
          <div>
            <Button icon="edit" onClick={onEdit}>
              Change {field.label.toLowerCase()}
            </Button>
          </div>
        </>
      )}
      {editor === 'app' ? (
        <p className="items-note">You can change it in the Listora app.</p>
      ) : null}
    </li>
  );
}

export function FailedListingDialog({
  listingId,
  post: known,
  open,
  onClose,
  onSent,
}: {
  readonly listingId: string;
  /** The failed listing when it is already read; it is read again while the dialog is open. */
  readonly post?: FailedPost | undefined;
  readonly open: boolean;
  /** Closes the details: Not now, or once the listing is sent again. */
  readonly onClose: () => void;
  /** Runs once the listing is sent again, before the details close: no longer one to check. */
  readonly onSent?: (() => void) | undefined;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const read = useQuery({
    queryKey: [...FAILED_POSTS_KEY, 'listing', listingId],
    queryFn: async ({ signal }) => (await readFailedPosts(api, { listingId, signal }))[0] ?? null,
    enabled: open,
    ...(known === undefined ? {} : { initialData: known }),
  });
  const post = read.data ?? undefined;
  // Each opening of an editor starts from the item as it is then.
  const [editing, setEditing] = useState<{ which: 'item' | 'photos' | null; opened: number }>({
    which: null,
    opened: 0,
  });
  const itemId = post?.item.id;
  const item = useQuery({
    queryKey: ['items', 'item', itemId],
    queryFn: async ({ signal }) =>
      unwrap(
        await api.GET('/v1/items/{itemId}', { params: { path: { itemId: itemId ?? '' } }, signal }),
      ),
    enabled: open && itemId !== undefined && editing.which !== null,
  });
  // One key for a try, sent again as it is when its answer never arrived.
  const tryKey = useRef<string | undefined>(undefined);
  const again = useMutation({
    mutationFn: async (failed: FailedPost) => {
      tryKey.current ??= newIdempotencyKey();
      await tryAgain(api, failed, tryKey.current);
    },
    onSuccess: (_done, failed) => {
      tryKey.current = undefined;
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      toast(`Trying again on ${failed.shopName}. Its item shows how it is going.`);
      onSent?.();
      onClose();
    },
    onError: (problem) => {
      // A refusal is final for this key; an answer that never arrived is sent again as is.
      if (!problemWords(problem).retryable) tryKey.current = undefined;
    },
  });

  const closeEditor = (): void => {
    setEditing((current) => ({ ...current, which: null }));
    // The details show the field as the next try sends it.
    void queryClient.invalidateQueries({ queryKey: FAILED_POSTS_KEY });
  };
  const edit = (which: 'item' | 'photos'): void => {
    setEditing((current) => ({ which, opened: current.opened + 1 }));
  };
  const busy = again.isPending;
  const canTry =
    post?.tryAgain === 'retry' || post?.tryAgain === 'publish' || post?.tryAgain === 'relist';

  return (
    <>
      <Dialog
        // One dialog at a time: the details step aside while an editor is open over them.
        open={open && (editing.which === null || item.data === undefined)}
        onClose={onClose}
        title={post === undefined ? 'Listing' : `${post.shopName} listing`}
        size="large"
        busy={busy}
        actions={
          <>
            <Button onClick={onClose} disabled={busy}>
              Not now
            </Button>
            {post === undefined || !canTry ? null : (
              <Button
                variant="primary"
                icon="refresh"
                loading={busy}
                onClick={() => {
                  again.mutate(post);
                }}
              >
                Try again
              </Button>
            )}
          </>
        }
      >
        {post === undefined ? (
          read.isPending || read.isFetching ? (
            <LoadingState label="Loading the listing" shape="cards" />
          ) : (
            <Banner tone="info" title="Nothing to check here now">
              This listing was tried again since. Its item shows how it is going.
            </Banner>
          )
        ) : (
          <Stack gap="md">
            <div className="items-failed-item">
              <Thumbnail src={post.item.thumbnailUrl} />
              <div>
                <p className="ds-type-headline">{post.item.sku}</p>
                {post.item.title === undefined ? null : (
                  <p className="items-note">{post.item.title}</p>
                )}
              </div>
            </div>
            <Banner tone="danger" title={post.title}>
              {post.message}
            </Banner>
            {again.isError ? (
              <Banner tone="danger" title={`${post.shopName} won't take it like this yet`}>
                {problemWords(again.error).message}
              </Banner>
            ) : null}
            {post.note === undefined ? null : (
              <Banner tone="info" title="It can't be changed here yet">
                {post.note}
              </Banner>
            )}
            <div>
              <h2 className="ds-type-headline">What {post.shopName} gets</h2>
              <p className="items-note">Check each one. Change what is wrong, then try again.</p>
            </div>
            <ul className="items-failed-fields" aria-label={`What ${post.shopName} gets`}>
              {post.fields.map((field, index) => {
                const editor = editorOf(field);
                return (
                  <FieldRow
                    // A form can name two of its smaller pickers alike; their place tells them apart.
                    key={`${field.key}-${String(index)}`}
                    field={field}
                    shopName={post.shopName}
                    onEdit={
                      editor === 'item' || editor === 'photos'
                        ? () => {
                            edit(editor);
                          }
                        : undefined
                    }
                  />
                );
              })}
            </ul>
          </Stack>
        )}
      </Dialog>
      {item.data === undefined ? null : (
        <>
          <ItemEditDialog
            key={`edit-${String(editing.opened)}`}
            item={item.data}
            refreshing={item.isFetching}
            open={open && editing.which === 'item'}
            onClose={closeEditor}
          />
          <ItemPhotosDialog
            key={`photos-${String(editing.opened)}`}
            item={item.data}
            open={open && editing.which === 'photos'}
            onClose={closeEditor}
          />
        </>
      )}
    </>
  );
}
