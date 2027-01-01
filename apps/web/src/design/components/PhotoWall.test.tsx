import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { PhotoCard, PhotoWall } from './PhotoWall.tsx';
import { BrightTag } from './status.tsx';

interface Item {
  readonly id: string;
  readonly title: string;
  readonly ratio: number;
}

const items: Item[] = [
  { id: 'a', title: 'Jacket', ratio: 3 },
  { id: 'b', title: 'Top', ratio: 1 },
  { id: 'c', title: 'Dress', ratio: 1 },
  { id: 'd', title: 'Jeans', ratio: 1 },
];

/** The page a test draws on has no layout: this makes every element `width` pixels wide. */
function wallWidth(width: number): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width,
    height: 0,
    top: 0,
    left: 0,
    right: width,
    bottom: 0,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

function wall() {
  return (
    <PhotoWall
      label="Client 1’s items"
      items={items}
      itemKey={(item) => item.id}
      heightRatio={(item) => item.ratio}
    >
      {(item) => <PhotoCard title={item.title} />}
    </PhotoWall>
  );
}

describe('PhotoWall', () => {
  it('is a list of every card, whatever its columns', () => {
    wallWidth(522);
    render(wall());
    const list = screen.getByRole('list', { name: 'Client 1’s items' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(4);
  });

  it('has as many columns as fit its own width, and deals each card to the shortest', () => {
    wallWidth(522);
    const { container } = render(wall());
    const columns = [...container.querySelectorAll('.ds-photo-wall-column')];
    // Two columns; the tall first card has the next three beside it.
    expect(columns.map((column) => column.textContent)).toEqual(['Jacket', 'TopDressJeans']);
  });

  it('widens to more columns in a wider window, and narrows to one', () => {
    wallWidth(1054);
    const wide = render(wall());
    expect(wide.container.querySelectorAll('.ds-photo-wall-column')).toHaveLength(4);
    wide.unmount();
    wallWidth(200);
    const narrow = render(wall());
    expect(narrow.container.querySelectorAll('.ds-photo-wall-column')).toHaveLength(1);
    expect(narrow.container.querySelector('.ds-photo-wall-column')?.textContent).toBe(
      'JacketTopDressJeans',
    );
  });

  it('follows the window when it is resized', () => {
    let resized: (() => void) | undefined;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resized = callback;
        }
        observe(): void {
          // The test calls `resized` itself.
        }
        disconnect(): void {
          resized = undefined;
        }
      },
    );
    wallWidth(522);
    const { container, unmount } = render(wall());
    expect(container.querySelectorAll('.ds-photo-wall-column')).toHaveLength(2);
    wallWidth(882);
    act(() => {
      resized?.();
    });
    expect(container.querySelectorAll('.ds-photo-wall-column')).toHaveLength(3);
    // It stops watching when the wall leaves the page.
    unmount();
    expect(resized).toBeUndefined();
    vi.unstubAllGlobals();
  });
});

describe('PhotoCard', () => {
  it('keeps a button of its own apart from its link, after the title', () => {
    render(
      <MemoryRouter>
        <PhotoCard
          title="Wool coat"
          to="/items/i1"
          aspectRatio={0.75}
          action={<button type="button">Save sticker</button>}
        />
      </MemoryRouter>,
    );
    const card = screen.getByRole('article');
    const link = within(card).getByRole('link', { name: 'Wool coat' });
    const button = within(card).getByRole('button', { name: 'Save sticker' });
    expect(link.contains(button)).toBe(false);
    // The keyboard reaches the item first, then its button.
    expect(link.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Its box has the photo's shape, so the button sits in the photo's corner.
    expect(
      card
        .querySelector<HTMLElement>('.ds-photo-card-action')
        ?.style.getPropertyValue('--ds-photo-ratio'),
    ).toBe('0.75');
  });

  it('is one link named by its title, with its tags in words', () => {
    render(
      <MemoryRouter>
        <PhotoCard
          title="Madewell Blue Denim Trucker Jacket Size M"
          to="/items/i1"
          photoUrl="https://photos.listora.test/i1.jpg"
          aspectRatio={0.75}
          clientColor="coral"
          tags={
            <>
              <BrightTag client="coral">JR001</BrightTag>
              <BrightTag ink>$48.00</BrightTag>
            </>
          }
        />
      </MemoryRouter>,
    );
    const card = screen.getByRole('article');
    expect(within(card).getAllByRole('link')).toHaveLength(1);
    expect(
      within(card)
        .getByRole('link', { name: 'Madewell Blue Denim Trucker Jacket Size M' })
        .getAttribute('href'),
    ).toBe('/items/i1');
    expect(within(card).getByText('JR001')).toBeDefined();
    expect(within(card).getByText('$48.00')).toBeDefined();
    // The photo is decoration: the title names the item.
    expect(card.querySelector('img')?.getAttribute('alt')).toBe('');
    expect(card.getAttribute('data-client-color')).toBe('coral');
    expect(card.querySelector('.ds-photo-card-stripe')).not.toBeNull();
    expect(
      card
        .querySelector<HTMLElement>('.ds-photo-card-photo')
        ?.style.getPropertyValue('--ds-photo-ratio'),
    ).toBe('0.75');
  });

  it('has no stripe for an item that is no client’s, and a quiet mark with no photo', () => {
    const { container } = render(<PhotoCard title="Own stock" aspectRatio={9} />);
    expect(container.querySelector('.ds-photo-card-stripe')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.ds-photo-card-photo svg')).not.toBeNull();
    expect(screen.queryByRole('link')).toBeNull();
    // An odd photo cannot take over a column.
    expect(
      container
        .querySelector<HTMLElement>('.ds-photo-card-photo')
        ?.style.getPropertyValue('--ds-photo-ratio'),
    ).toBe('2');
  });

  it('falls back to the mark when the photo cannot be loaded', () => {
    const { container } = render(
      <PhotoCard title="Top" photoUrl="https://photos.listora.test/gone.jpg" />,
    );
    const image = container.querySelector('img');
    if (image !== null) fireEvent.error(image);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.ds-photo-card-photo svg')).not.toBeNull();
  });
});
