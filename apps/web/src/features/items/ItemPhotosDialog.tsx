// Edit photos: a saved item's photos, as Edit on the iPad changes them. Which one is the cover,
// their order, and removing one. Unlike the item's details, a change here is made at once, since
// each is its own step on the server; the dialog says so and its only way out is Done. Removing
// asks first, with the typed word. Nothing here reaches a shop: a listing that is already there
// keeps the photos it has.
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useId, useState } from 'react';

import { TYPED_REMOVAL } from '../../api/client.ts';
import { problemWords, unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import {
  Banner,
  BrightTag,
  Button,
  Dialog,
  RemovalDialog,
  Stack,
  Thumbnail,
} from '../../design/index.ts';
import {
  canMove,
  canRemove,
  coverFirst,
  moved,
  photoPlace,
  photosNote,
  removePhotoQuestion,
} from './photo-edits.ts';
import type { Item } from './words.ts';

type Photo = Item['photos'][number];

export function ItemPhotosDialog({
  item,
  open,
  onClose,
}: {
  /** The item as last read: its photos in order, the cover first. */
  readonly item: Item;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const api = useApi();
  const queryClient = useQueryClient();
  const { photos } = item;
  const nameId = useId();
  const order = photos.map((photo) => photo.id);
  /** The photo she is asked about before it is removed. */
  const [asking, setAsking] = useState<string | undefined>(undefined);

  /** The page shows the photos as the server now has them; every other read is asked again. */
  const show = (next: readonly Photo[]): void => {
    queryClient.setQueryData<Item>(['items', 'item', item.id], (current) =>
      current === undefined ? current : { ...current, photos: [...next] },
    );
    void queryClient.invalidateQueries({ queryKey: ['items'] });
  };

  const reorder = useMutation({
    mutationFn: async (photoIds: readonly string[]) =>
      unwrap(
        await api.PUT('/v1/items/{itemId}/photo-order', {
          params: { path: { itemId: item.id } },
          body: { photoIds: [...photoIds] },
        }),
      ),
    onSuccess: (answer) => {
      show(answer.data);
    },
  });

  const remove = useMutation({
    mutationFn: async (photoId: string) => {
      unwrap(
        await api.DELETE('/v1/items/{itemId}/photos/{photoId}', {
          params: { path: { itemId: item.id, photoId } },
          // The word she typed in the question.
          headers: TYPED_REMOVAL,
        }),
      );
      return photoId;
    },
    onSuccess: (photoId) => {
      show(photos.filter((photo) => photo.id !== photoId));
    },
    onSettled: () => {
      setAsking(undefined);
    },
  });

  const working = reorder.isPending || remove.isPending;
  const problem = reorder.error ?? remove.error;
  /** Sends a new order, unless it is the order the photos already have. */
  const change = (next: readonly string[]): void => {
    if (working || next === order) return;
    remove.reset();
    reorder.mutate(next);
  };

  const asked = asking === undefined ? -1 : order.indexOf(asking);
  const question = removePhotoQuestion(asked === 0);
  const removable = canRemove(photos.length);
  return (
    <>
      <RemovalDialog
        open={open && asked !== -1}
        title={question.title}
        message={question.message}
        confirmLabel={question.confirmLabel}
        keepLabel={question.keepLabel}
        busy={remove.isPending}
        onConfirm={() => {
          if (asking === undefined || working) return;
          reorder.reset();
          remove.mutate(asking);
        }}
        onCancel={() => {
          setAsking(undefined);
        }}
      />
      <Dialog
        open={open}
        onClose={onClose}
        title="Edit photos"
        size="large"
        busy={working}
        actions={
          <Button variant="primary" onClick={onClose} disabled={working}>
            Done
          </Button>
        }
      >
        <Stack gap="md">
          <p className="items-note">{photosNote(photos.length)}</p>
          {problem === null ? null : (
            <Banner tone="danger" title="Not changed">
              {problemWords(problem).message}
            </Banner>
          )}
          {photos.length === 0 ? null : (
            <ol className="items-photo-edits" aria-label="Photos" aria-busy={working}>
              {photos.map((photo, index) => {
                // Each button says what it does; which photo it does it to is its description.
                const name = `${nameId}-${photo.id}`;
                return (
                  <li key={photo.id} className="items-photo-edit">
                    <span className="items-photo-edit-photo">
                      <Thumbnail src={photo.urls?.thumbnail} />
                    </span>
                    <div className="items-photo-edit-name">
                      <span className="ds-type-emphasis" id={name}>
                        {photoPlace(index, photos.length)}
                      </span>
                      {index === 0 ? <BrightTag>Cover</BrightTag> : null}
                    </div>
                    {photos.length < 2 ? null : (
                      <div className="items-photo-edit-actions">
                        {index === 0 ? null : (
                          <Button
                            size="compact"
                            aria-describedby={name}
                            disabled={working}
                            onClick={() => {
                              change(coverFirst(order, photo.id));
                            }}
                          >
                            Make cover
                          </Button>
                        )}
                        {canMove(order, photo.id, -1) ? (
                          <Button
                            size="compact"
                            aria-describedby={name}
                            disabled={working}
                            onClick={() => {
                              change(moved(order, photo.id, -1));
                            }}
                          >
                            Move earlier
                          </Button>
                        ) : null}
                        {canMove(order, photo.id, 1) ? (
                          <Button
                            size="compact"
                            aria-describedby={name}
                            disabled={working}
                            onClick={() => {
                              change(moved(order, photo.id, 1));
                            }}
                          >
                            Move later
                          </Button>
                        ) : null}
                        {removable ? (
                          <Button
                            size="compact"
                            variant="destructiveText"
                            aria-describedby={name}
                            disabled={working}
                            onClick={() => {
                              setAsking(photo.id);
                            }}
                          >
                            Remove photo
                          </Button>
                        ) : null}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </Stack>
      </Dialog>
    </>
  );
}
