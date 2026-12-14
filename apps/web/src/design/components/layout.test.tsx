import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import { Button } from './Button.tsx';
import { Card, LinkCard, Page, Row, Section, Stack } from './layout.tsx';

it('gives a page its one main heading, its subtitle, its actions, and the tab’s name', () => {
  render(
    <MemoryRouter>
      <Page
        title="Client 1 - Jane Roe - JR"
        subtitle="10 items"
        actions={<Button>Edit client</Button>}
        back={{ to: '/clients', label: 'Everyone' }}
      >
        <p>The page</p>
      </Page>
    </MemoryRouter>,
  );
  expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Client 1 - Jane Roe - JR');
  expect(screen.getByText('10 items')).toBeDefined();
  expect(screen.getByRole('button', { name: 'Edit client' })).toBeDefined();
  expect(screen.getByRole('link', { name: 'Everyone' }).getAttribute('href')).toBe('/clients');
  expect(document.title).toBe('Client 1 - Jane Roe - JR - Listora');
});

it('draws no back link or actions a page does not have', () => {
  const { container } = render(
    <MemoryRouter>
      <Page title="Money" width="readable" />
    </MemoryRouter>,
  );
  expect(screen.queryByRole('link')).toBeNull();
  expect(container.querySelector('.ds-page-actions')).toBeNull();
  expect(container.querySelector('.ds-page')?.className).toBe('ds-page ds-page-readable');
});

it('names a section by its heading, with what it is and one action', () => {
  render(
    <Section title="Items" detail="Everything of this client’s." action={<Button>List</Button>}>
      <p>The items</p>
    </Section>,
  );
  const section = screen.getByRole('region', { name: 'Items' });
  expect(within(section).getByRole('heading', { level: 2 }).textContent).toBe('Items');
  expect(within(section).getByText('Everything of this client’s.')).toBeDefined();
  expect(within(section).getByRole('button', { name: 'List' })).toBeDefined();
});

it('draws a card elevated, flat, ruled, or tinted with a tone', () => {
  const { container, rerender } = render(<Card>One</Card>);
  const card = (): Element | null => container.querySelector('.ds-card');
  expect(card()?.className).toBe('ds-card ds-card-elevated ds-card-pad-md');
  rerender(
    <Card variant="flat" padding="none">
      One
    </Card>,
  );
  expect(card()?.className).toBe('ds-card ds-card-flat');
  rerender(
    <Card variant="ruled" tone="warning" padding="lg">
      One
    </Card>,
  );
  expect(card()?.className).toBe('ds-card ds-card-ruled ds-card-pad-lg ds-card-tinted');
  expect(card()?.getAttribute('data-tone')).toBe('warning');
});

it('lays children out in a column or a row, a step of the spacing scale apart', () => {
  const { container } = render(
    <Stack gap="lg">
      <Row justify="between" align="baseline">
        <span>One</span>
        <span>Two</span>
      </Row>
    </Stack>,
  );
  expect(container.querySelector('.ds-stack')?.className).toBe('ds-stack ds-gap-lg');
  expect(container.querySelector('.ds-row')?.className).toBe(
    'ds-row ds-gap-sm ds-align-baseline ds-justify-between',
  );
});

it('gives a section inside another section a lower heading', () => {
  render(
    <Section title="Pickups">
      <Section title="This month" headingLevel={3}>
        <p>Two pickups</p>
      </Section>
    </Section>,
  );
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Pickups');
  expect(screen.getByRole('heading', { level: 3 }).textContent).toBe('This month');
  expect(screen.getByRole('region', { name: 'This month' })).toBeDefined();
});

it('makes a card one link, named by its title, and leaves a button inside its own click', async () => {
  const onUndo = vi.fn();
  render(
    <MemoryRouter>
      <LinkCard
        to="/pickups/p1"
        title="Pickup of Dec 2"
        subtitle="Client 1 - 6 items"
        trailing={<span>62 days left</span>}
        padding="lg"
      >
        <Button onClick={onUndo}>Undo</Button>
      </LinkCard>
    </MemoryRouter>,
  );
  const card = screen.getByRole('article');
  expect(within(card).getAllByRole('link')).toHaveLength(1);
  expect(within(card).getByRole('link', { name: 'Pickup of Dec 2' }).getAttribute('href')).toBe(
    '/pickups/p1',
  );
  expect(within(card).getByText('Client 1 - 6 items')).toBeDefined();
  expect(within(card).getByText('62 days left')).toBeDefined();
  expect(card.className).toBe('ds-card ds-card-elevated ds-card-pad-lg ds-link-card');
  await userEvent.click(within(card).getByRole('button', { name: 'Undo' }));
  expect(onUndo).toHaveBeenCalledTimes(1);
});
