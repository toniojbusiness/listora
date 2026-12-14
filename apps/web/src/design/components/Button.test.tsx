import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { expect, it, vi } from 'vitest';

import { Button, ButtonLink, IconButton, Spinner, buttonClassName } from './Button.tsx';

it('is a plain button that never submits a form by chance', async () => {
  const onClick = vi.fn();
  const onSubmit = vi.fn((event: { preventDefault: () => void }) => {
    event.preventDefault();
  });
  render(
    <form onSubmit={onSubmit}>
      <Button onClick={onClick}>Edit client</Button>
      <Button type="submit" variant="primary">
        Save
      </Button>
    </form>,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Edit client' }));
  expect(onClick).toHaveBeenCalledTimes(1);
  expect(onSubmit).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

it('has the five kinds and the two sizes of the iPad’s buttons', () => {
  expect(buttonClassName()).toBe('ds-button ds-button-secondary');
  expect(buttonClassName({ variant: 'primary', size: 'large', fullWidth: true })).toBe(
    'ds-button ds-button-primary ds-button-large ds-button-full',
  );
  expect(buttonClassName({ variant: 'destructive' })).toContain('ds-button-destructive');
  expect(buttonClassName({ variant: 'tertiary' })).toContain('ds-button-tertiary');
  expect(buttonClassName({ variant: 'destructiveText' })).toContain('ds-button-destructive-text');
});

it('keeps its name, its size, and the focus while its action runs, and starts nothing twice', async () => {
  const onClick = vi.fn();
  const { rerender } = render(<Button onClick={onClick}>Mark paid</Button>);
  const button = screen.getByRole('button', { name: 'Mark paid' });
  button.focus();
  rerender(
    <Button onClick={onClick} loading>
      Mark paid
    </Button>,
  );
  // Still the same button, still named, still holding the focus: it is not `disabled`.
  expect(screen.getByRole('button', { name: 'Mark paid' })).toBe(button);
  expect(document.activeElement).toBe(button);
  expect(button.getAttribute('aria-busy')).toBe('true');
  expect(button.getAttribute('aria-disabled')).toBe('true');
  expect(button.hasAttribute('disabled')).toBe(false);
  await userEvent.click(button);
  await userEvent.keyboard('{Enter}');
  expect(onClick).not.toHaveBeenCalled();
  rerender(<Button onClick={onClick}>Mark paid</Button>);
  await userEvent.click(button);
  expect(onClick).toHaveBeenCalledTimes(1);
});

it('does nothing when disabled', async () => {
  const onClick = vi.fn();
  render(
    <Button onClick={onClick} disabled>
      Save
    </Button>,
  );
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(onClick).not.toHaveBeenCalled();
});

it('draws an icon before the words, as decoration', () => {
  render(<Button icon="plus">Add a client</Button>);
  const button = screen.getByRole('button', { name: 'Add a client' });
  expect(button.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
});

it('links to a page of the app while looking like a button', () => {
  render(
    <MemoryRouter>
      <ButtonLink to="/sales/s1" variant="secondary" fullWidth>
        Open sale
      </ButtonLink>
    </MemoryRouter>,
  );
  const link = screen.getByRole('link', { name: 'Open sale' });
  expect(link.getAttribute('href')).toBe('/sales/s1');
  expect(link.className).toBe('ds-button ds-button-secondary ds-button-full');
});

it('always names a button that is only an icon', async () => {
  const onClick = vi.fn();
  render(<IconButton icon="plus" label="Add a client" onClick={onClick} />);
  const button = screen.getByRole('button', { name: 'Add a client' });
  expect(button.getAttribute('title')).toBe('Add a client');
  expect(button.getAttribute('type')).toBe('button');
  await userEvent.click(button);
  expect(onClick).toHaveBeenCalledTimes(1);
});

it('names a spinner that stands alone, and hides one beside words', () => {
  const { container, rerender } = render(<Spinner />);
  expect(container.querySelector('.ds-spinner')?.getAttribute('aria-hidden')).toBe('true');
  expect(screen.queryByRole('status')).toBeNull();
  rerender(<Spinner label="Saving" />);
  expect(screen.getByRole('status').textContent).toBe('Saving');
});
