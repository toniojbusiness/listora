import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ApiProblem } from '../../api/problem.ts';
import { Button } from './Button.tsx';
import { Banner, EmptyState, ErrorState, LoadingState } from './states.tsx';

describe('LoadingState', () => {
  it('is read once, by its label, and drawn as placeholders', () => {
    const { container } = render(<LoadingState label="Loading your clients" count={4} />);
    expect(screen.getByRole('status').textContent).toBe('Loading your clients');
    expect(container.querySelectorAll('.ds-loading-row')).toHaveLength(4);
    for (const place of container.querySelectorAll('.ds-skeleton')) {
      expect(place.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('is shaped like the content to come', () => {
    const { container } = render(<LoadingState shape="wall" count={6} />);
    expect(container.querySelector('.ds-loading-wall')).not.toBeNull();
    expect(container.querySelectorAll('.ds-skeleton-block')).toHaveLength(6);
    expect(screen.getByRole('status').textContent).toBe('Loading');
  });
});

describe('EmptyState', () => {
  it('says what is not here, what would put it here, and offers one next step', () => {
    const { container } = render(
      <EmptyState
        title="No clients yet"
        detail="Add the first person you sell for."
        steps={['Add a client', 'Give them code letters', 'Add their items']}
        action={<Button variant="primary">Add a client</Button>}
        icon="everyone"
      />,
    );
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('No clients yet');
    expect(screen.getByText('Add the first person you sell for.')).toBeDefined();
    expect(screen.getAllByRole('listitem').map((step) => step.textContent)).toEqual([
      'Add a client',
      'Give them code letters',
      'Add their items',
    ]);
    expect(screen.getByRole('button', { name: 'Add a client' })).toBeDefined();
    // The art is decoration.
    expect(container.querySelector('.ds-spot')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('is the page’s main heading when the page is only this', () => {
    render(<EmptyState heading="h1" title="Nothing to sort" />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Nothing to sort');
    expect(screen.queryByRole('list')).toBeNull();
  });
});

describe('ErrorState', () => {
  it('shows the API’s own words, never a code or a number, and offers to try again', async () => {
    const onRetry = vi.fn();
    render(
      <ErrorState
        problem={
          new ApiProblem({
            status: 409,
            code: 'conflict',
            message: 'This statement changed. Read it again before you mark it paid.',
            requestId: 'r1',
          })
        }
        onRetry={onRetry}
      />,
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe(
      'This statement changed. Read it again before you mark it paid.Try again',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('says how long to wait after too many requests', () => {
    render(
      <ErrorState
        problem={
          new ApiProblem({
            status: 429,
            code: 'rate_limited',
            message: 'Too many requests.',
            retryAfterSeconds: 30,
          })
        }
      />,
    );
    expect(screen.getByRole('alert').textContent).toBe(
      'Too many requests.You can try again in 30 seconds.',
    );
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('never shows what a thrown thing says about itself', () => {
    render(<ErrorState problem={new TypeError('x is not a function at feature.tsx:12')} />);
    expect(screen.getByRole('alert').textContent).toBe(
      'Something went wrong in Listora. Try again.',
    );
  });
});

describe('Banner', () => {
  it('is a quiet status, with one action and a way to close it', async () => {
    const onDismiss = vi.fn();
    const onUndo = vi.fn();
    render(
      <Banner
        tone="success"
        title="Marked as paid"
        action={<Button onClick={onUndo}>Undo</Button>}
        onDismiss={onDismiss}
      >
        Client 1 was paid $60.80.
      </Banner>,
    );
    const banner = screen.getByRole('status');
    expect(banner.getAttribute('data-tone')).toBe('success');
    expect(banner.textContent).toContain('Marked as paid');
    expect(banner.textContent).toContain('Client 1 was paid $60.80.');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('announces a failure at once', () => {
    render(<Banner tone="danger">The payout could not be saved.</Banner>);
    expect(screen.getByRole('alert').textContent).toBe('The payout could not be saved.');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is informational by default', () => {
    render(<Banner>Fees are estimated until Depop reports them.</Banner>);
    expect(screen.getByRole('status').getAttribute('data-tone')).toBe('info');
  });
});
