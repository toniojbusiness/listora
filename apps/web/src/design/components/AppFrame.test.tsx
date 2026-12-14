import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter } from 'react-router';
import { expect, it } from 'vitest';

import { Wordmark } from '../brand/Brand.tsx';
import { icons } from '../icons.tsx';
import { AppFrame, SideNavList, SideNavRow, SideNavSection } from './AppFrame.tsx';
import { ClientMark } from './status.tsx';

function frame(at: string) {
  return (
    <MemoryRouter initialEntries={[at]}>
      <AppFrame
        brand={
          <Link to="/">
            <Wordmark />
          </Link>
        }
        nav={
          <>
            <SideNavList>
              <SideNavRow to="/" end label="Today" icon="today" />
              <SideNavRow
                to="/inventory"
                label="Inventory"
                icon={icons.inventory}
                badge={{ count: 2, label: 'need you' }}
              />
              <SideNavRow
                to="/money"
                label="Money"
                icon="money"
                badge={{ count: 0, label: 'due' }}
              />
            </SideNavList>
            <SideNavSection title="Clients">
              <SideNavRow
                to="/clients/c1"
                label="Client 1"
                mark={<ClientMark color="coral" letters="JR" size="row" />}
                trailing="JR"
              />
            </SideNavSection>
          </>
        }
        foot={<span>seller@listora.test</span>}
      >
        <h1>The page</h1>
      </AppFrame>
    </MemoryRouter>
  );
}

it('is the side list as a named navigation, and the screen as the page’s main part', () => {
  render(frame('/inventory'));
  const nav = screen.getByRole('navigation', { name: 'Listora' });
  // The wordmark home first, then the rows: the whole side column is the navigation.
  expect(
    within(nav)
      .getAllByRole('link')
      .map((link) => link.getAttribute('href')),
  ).toEqual(['/', '/', '/inventory', '/money', '/clients/c1']);
  expect(within(nav).getAllByRole('link')[0]?.textContent).toBe('Listora');
  expect(within(nav).getByText('seller@listora.test')).toBeDefined();
  expect(within(nav).getByRole('heading', { level: 2 }).textContent).toBe('Clients');
  const main = screen.getByRole('main');
  expect(main.id).toBe('main');
  expect(within(main).getByRole('heading', { level: 1 }).textContent).toBe('The page');
  expect(screen.getByRole('link', { name: 'Skip to the page' }).getAttribute('href')).toBe('#main');
  expect(screen.getByRole('link', { name: 'Listora' }).getAttribute('href')).toBe('/');
  expect(screen.getByText('seller@listora.test')).toBeDefined();
});

it('says which row is the page being shown, in words as well as in color', () => {
  render(frame('/inventory'));
  const current = screen.getAllByRole('link').filter((link) => link.getAttribute('aria-current'));
  expect(current.map((link) => link.getAttribute('href'))).toEqual(['/inventory']);
});

it('marks the home row only on the home page itself', () => {
  render(frame('/clients/c1'));
  const current = screen.getAllByRole('link').filter((link) => link.getAttribute('aria-current'));
  expect(current.map((link) => link.getAttribute('href'))).toEqual(['/clients/c1']);
});

it('reads a row’s count with what it counts, and draws no empty count', () => {
  render(frame('/'));
  expect(screen.getByRole('link', { name: 'Inventory, 2 need you' })).toBeDefined();
  expect(screen.getByRole('link', { name: 'Money' })).toBeDefined();
  // A client's row is named by its number; the mark and the letters only decorate it.
  expect(screen.getByRole('link', { name: 'Client 1 JR' })).toBeDefined();
});

it('folds the side list under a Menu button, and folds it again when a row is chosen', async () => {
  const { container } = render(frame('/'));
  const side = container.querySelector('.ds-frame-side');
  const menu = screen.getByRole('button', { name: 'Menu' });
  expect(menu.getAttribute('aria-expanded')).toBe('false');
  expect(document.getElementById(menu.getAttribute('aria-controls') ?? '')).toBe(
    container.querySelector('.ds-frame-fold'),
  );
  await userEvent.click(menu);
  expect(menu.getAttribute('aria-expanded')).toBe('true');
  expect(side?.hasAttribute('data-open')).toBe(true);
  await userEvent.click(screen.getByRole('link', { name: 'Money' }));
  expect(menu.getAttribute('aria-expanded')).toBe('false');
  expect(side?.hasAttribute('data-open')).toBe(false);
});
