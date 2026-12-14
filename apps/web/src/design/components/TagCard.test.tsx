import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { tagEyeletHole, tagOutline } from '../tag-shape.ts';
import { TagCard } from './TagCard.tsx';

/** The page a test draws on has no layout: this makes every element this size. */
function cardSize(width: number, height: number): void {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width,
    height,
    top: 0,
    left: 0,
    right: width,
    bottom: height,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('draws its content with no tag until its size is known', () => {
  const { container } = render(
    <TagCard>
      <h3>Ship the striped top</h3>
    </TagCard>,
  );
  // The page a test draws on has no size: the words are there, the drawing is not.
  expect(screen.getByRole('heading', { name: 'Ship the striped top' })).toBeDefined();
  expect(container.querySelector('svg')).toBeNull();
  expect(container.querySelector('.ds-tag-card')?.className).toBe('ds-tag-card ds-tag-card-pad-md');
});

it('draws the tag to its own size: the stock with its eyelet punched, the stitching, the ring', () => {
  cardSize(600, 120);
  const { container } = render(
    <TagCard padding="lg">
      <p>Sold on Depop</p>
    </TagCard>,
  );
  const shape = container.querySelector('svg');
  // Decoration: the card's words say everything.
  expect(shape?.getAttribute('aria-hidden')).toBe('true');
  expect(shape?.getAttribute('viewBox')).toBe('0 0 600 120');
  const stock = shape?.querySelector('.ds-tag-card-stock');
  expect(stock?.getAttribute('d')).toBe(`${tagOutline(600, 120)} ${tagEyeletHole(120)}`);
  // The hole is cut out, so what is behind the tag shows through it.
  expect(stock?.getAttribute('fill-rule')).toBe('evenodd');
  expect(shape?.querySelector('.ds-tag-card-stitch')?.getAttribute('d')).toBe(
    tagOutline(600, 120, 5),
  );
  const ring = shape?.querySelector('.ds-tag-card-eyelet');
  expect([ring?.getAttribute('cx'), ring?.getAttribute('cy')]).toEqual(['13', '60']);
  // From the hole's edge (4.5) to the ring's (8).
  expect([ring?.getAttribute('r'), ring?.getAttribute('stroke-width')]).toEqual(['6.25', '3.5']);
  expect(screen.getByText('Sold on Depop')).toBeDefined();
});

it('follows its content when its size changes, and stops watching when it goes', () => {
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
  cardSize(600, 120);
  const { container, unmount } = render(<TagCard>One line</TagCard>);
  cardSize(320, 200);
  act(() => {
    resized?.();
  });
  expect(container.querySelector('svg')?.getAttribute('viewBox')).toBe('0 0 320 200');
  unmount();
  expect(resized).toBeUndefined();
});
