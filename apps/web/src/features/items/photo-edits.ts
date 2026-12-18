// What Edit photos can do with a saved item's photos, the same as Edit on the iPad
// (apps/ios/.../ReviewFeature/ViewModels/ItemPhotosModel.swift): which one is the cover, their
// order, and removing one. The order is a list of photo ids, the cover first, as
// `reorderItemPhotos` takes it; nothing here talks to the server.

/** `order` with `photoId` first, the cover; the others keep their order. */
export function coverFirst(order: readonly string[], photoId: string): readonly string[] {
  if (!order.includes(photoId)) return order;
  return [photoId, ...order.filter((id) => id !== photoId)];
}

/** Whether the photo can move `by` places: -1 is one earlier, 1 one later. */
export function canMove(order: readonly string[], photoId: string, by: -1 | 1): boolean {
  const index = order.indexOf(photoId);
  return index !== -1 && index + by >= 0 && index + by < order.length;
}

/** `order` with `photoId` one place earlier or later; unchanged when it is at that end. */
export function moved(order: readonly string[], photoId: string, by: -1 | 1): readonly string[] {
  if (!canMove(order, photoId, by)) return order;
  const index = order.indexOf(photoId);
  const next = [...order];
  const other = next[index + by];
  if (other === undefined) return order;
  next[index + by] = photoId;
  next[index] = other;
  return next;
}

/** An item keeps at least one photo: its only one cannot be removed. */
export function canRemove(count: number): boolean {
  return count > 1;
}

/** What Edit photos says over the photos. */
export function photosNote(count: number): string {
  if (count === 0) return 'This item has no photo yet.';
  if (count === 1) return "The item's only photo, so it stays.";
  return 'The first is the cover. Moving or removing a photo is saved at once.';
}

/** "Photo 2 of 3": where a photo stands among the item's photos. */
export function photoPlace(index: number, count: number): string {
  return `Photo ${String(index + 1)} of ${String(count)}`;
}

export interface RemovalQuestion {
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly keepLabel: string;
}

/** What is asked before a photo is removed: what happens in Listora and on the shops. */
export function removePhotoQuestion(isCover: boolean): RemovalQuestion {
  const next = isCover ? ' The next photo becomes the cover.' : '';
  return {
    title: 'Remove this photo?',
    message:
      'The photo is deleted from this item in Listora, for good. The item and its other photos ' +
      `stay.${next} A listing that is already on a shop keeps the photos it has there.`,
    confirmLabel: 'Remove photo',
    keepLabel: 'Keep the photo',
  };
}
