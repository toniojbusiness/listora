// An item's photos: the chosen one large, and every photo as a small button under it. The
// design language has no gallery yet, so this one is the items feature's own.
import { useState } from 'react';

import { Icon } from '../../design/index.ts';
import type { Item } from './words.ts';

type Photo = Item['photos'][number];

const ROLES: Readonly<Record<string, string | undefined>> = {
  front: 'Front',
  back: 'Back',
  tag: 'Tag',
  flaw: 'Flaw',
  detail: 'Detail',
};

/** "Photo 2 of 5, back": what a photo is called for a screen reader. */
function photoName(photo: Photo, index: number, count: number): string {
  const role = Object.hasOwn(ROLES, photo.role) ? ROLES[photo.role] : undefined;
  const place = `Photo ${String(index + 1)} of ${String(count)}`;
  return role === undefined ? place : `${place}, ${role.toLowerCase()}`;
}

/** A photo that is not ready says why instead of drawing: still processing, or not usable. */
function photoNote(photo: Photo): string | null {
  if (photo.urls !== undefined) return null;
  if ((photo.status as string) === 'failed') {
    return photo.failureReason ?? "This photo can't be shown.";
  }
  return 'This photo is still being prepared.';
}

export function ItemPhotos({ photos }: { readonly photos: readonly Photo[] }) {
  const [chosenId, setChosenId] = useState<string | undefined>(undefined);
  const [failed, setFailed] = useState<string | undefined>(undefined);
  if (photos.length === 0) {
    return (
      <div className="items-photos-empty">
        <Icon name="noPhoto" size={32} />
        <p>No photos yet</p>
      </div>
    );
  }
  const index = Math.max(
    0,
    photos.findIndex((photo) => photo.id === chosenId),
  );
  const chosen = photos[index];
  if (chosen === undefined) return null;
  const note = photoNote(chosen);
  const address = chosen.urls?.listing;
  return (
    <div className="items-photos">
      <div className="items-photo-main">
        {address === undefined || failed === address ? (
          <div className="items-photo-missing">
            <Icon name="noPhoto" size={32} />
            <p>{note ?? "This photo can't be shown."}</p>
          </div>
        ) : (
          <img
            src={address}
            alt={photoName(chosen, index, photos.length)}
            width={chosen.width}
            height={chosen.height}
            decoding="async"
            onError={() => {
              setFailed(address);
            }}
          />
        )}
      </div>
      {photos.length < 2 ? null : (
        <ul className="items-photo-strip" aria-label="Photos">
          {photos.map((photo, position) => (
            <li key={photo.id}>
              <button
                type="button"
                className="items-photo-pick"
                aria-label={photoName(photo, position, photos.length)}
                aria-pressed={photo.id === chosen.id}
                onClick={() => {
                  setChosenId(photo.id);
                }}
              >
                {photo.urls === undefined ? (
                  <Icon name="noPhoto" size={18} />
                ) : (
                  <img src={photo.urls.thumbnail} alt="" loading="lazy" decoding="async" />
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
