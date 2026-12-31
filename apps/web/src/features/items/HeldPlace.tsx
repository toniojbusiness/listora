// Keeps what she is looking at where it is when items are added, removed, or changed above it: the
// list is read again in place while she is far down it (inventory-list.ts), and a new item at its
// top must not push the page down under her (docs/features/inventory.md, "A long list").
import { Component, createRef, type ReactNode } from 'react';

import { itemLinks } from './inventory-list.ts';
import type { ItemSummary } from './words.ts';

interface HeldPlaceProps {
  readonly items: readonly ItemSummary[];
  readonly children: ReactNode;
}

/** An item on screen, and how far its card or row is under the window's top edge. */
interface Held {
  readonly id: string;
  readonly top: number;
}

/**
 * A class for the one thing only a class can do: look at the page right before React changes it
 * (`getSnapshotBeforeUpdate`), so the item's place is read once for a change, not at every scroll.
 */
export class HeldPlace extends Component<HeldPlaceProps, object, readonly Held[] | null> {
  private readonly element = createRef<HTMLDivElement>();

  /** The items on screen that she sees from their top; none at the top of the list. */
  override getSnapshotBeforeUpdate(before: HeldPlaceProps): readonly Held[] | null {
    if (before.items === this.props.items || this.element.current === null) return null;
    const held: Held[] = [];
    for (const { id, box } of itemLinks(this.element.current)) {
      if (box.height === 0 || box.top < 0 || box.top >= window.innerHeight) continue;
      // The first item is on screen: a new one is shown over it, not kept out of sight.
      if (id === before.items[0]?.id) return null;
      held.push({ id, top: box.top });
    }
    return held.sort((left, right) => left.top - right.top);
  }

  override componentDidUpdate(
    _before: HeldPlaceProps,
    _state: object,
    held: readonly Held[] | null,
  ) {
    if (held === null || held.length === 0 || this.element.current === null) return;
    const now = new Map(
      [...itemLinks(this.element.current)].map(({ id, box }) => [id, box.top] as const),
    );
    // The topmost that is still in the list; another list altogether has none of them.
    for (const { id, top } of held) {
      const there = now.get(id);
      if (there === undefined) continue;
      if (Math.abs(there - top) >= 1) window.scrollBy(0, there - top);
      return;
    }
  }

  override render() {
    return (
      <div className="items-held" ref={this.element}>
        {this.props.children}
      </div>
    );
  }
}
