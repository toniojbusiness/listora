import { act, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { dismissToasts, toast } from './toast.tsx';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  act(() => {
    dismissToasts();
  });
  vi.useRealTimers();
});

/** Lets the region be drawn and the time pass. */
function pass(ms: number): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function region(): HTMLElement {
  return screen.getByRole('region', { name: 'Notifications' });
}

it('puts one announced region on the page, then the message in it', () => {
  act(() => {
    toast('Copied');
  });
  // The region is there first, empty, so a screen reader hears what is added to it.
  expect(region().getAttribute('aria-live')).toBe('polite');
  expect(region().textContent).toBe('');
  pass(100);
  expect(region().textContent).toBe('Copied');
  act(() => {
    toast('Marked as sent');
  });
  expect(screen.getAllByRole('region', { name: 'Notifications' })).toHaveLength(1);
  expect(region().textContent).toBe('CopiedMarked as sent');
});

describe('once the region is on the page', () => {
  beforeEach(() => {
    // Whichever test runs first: the region is there, and nothing is shown.
    act(() => {
      toast('Warm up')();
    });
    pass(100);
  });

  it('leaves by itself, and sooner when it offers nothing to press', () => {
    const onAction = vi.fn();
    act(() => {
      toast('Copied');
      toast('Marked as paid', { action: { label: 'Undo', onAction } });
    });
    pass(4999);
    expect(region().textContent).toBe('CopiedMarked as paidUndo');
    pass(1);
    expect(region().textContent).toBe('Marked as paidUndo');
    pass(4000);
    expect(region().textContent).toBe('');
    expect(onAction).not.toHaveBeenCalled();
  });

  it('does what its action says, once, and goes', () => {
    const onAction = vi.fn();
    act(() => {
      toast('Marked as paid', { action: { label: 'Undo', onAction } });
    });
    act(() => {
      within(region()).getByRole('button', { name: 'Undo' }).click();
    });
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(region().textContent).toBe('');
  });

  it('announces a failure at once and keeps it until it is closed', () => {
    act(() => {
      toast('The backup could not be made.', { tone: 'danger' });
    });
    pass(60_000);
    expect(within(region()).getByRole('alert').textContent).toBe('The backup could not be made.');
    act(() => {
      within(region()).getByRole('button', { name: 'Dismiss' }).click();
    });
    expect(region().textContent).toBe('');
  });

  it('can be taken away early, and all at once', () => {
    let take: () => void = () => undefined;
    act(() => {
      take = toast('Saving');
      toast('Saved', { tone: 'success' });
      toast('Copied');
    });
    act(() => {
      take();
    });
    expect(region().textContent).toBe('SavedCopied');
    act(() => {
      dismissToasts();
    });
    expect(region().textContent).toBe('');
    // One taken away before it was ever shown never appears.
    act(() => {
      toast('Late')();
    });
    pass(1000);
    expect(region().textContent).toBe('');
  });
});
