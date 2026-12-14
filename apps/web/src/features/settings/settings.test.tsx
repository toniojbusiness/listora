import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';

import { dismissToasts } from '../../design/index.ts';
import { errorResponse, testApp } from '../../testing/app.tsx';
import { drawSignedIn, routes, SELLER_EMAIL } from '../today/testing/app.ts';
import { feature } from './feature.ts';

const DEFAULT_LAYOUT = 'A title line with the size, then an enthusiastic paragraph.';
const DETAILS_LAYOUT = 'A short title, then a list of details.';

const STYLE = {
  depop: DEFAULT_LAYOUT,
  depopIsDefault: true,
  layouts: [
    {
      id: 'default',
      name: 'Listora default',
      summary: 'A paragraph and hashtags.',
      depop: DEFAULT_LAYOUT,
    },
    {
      id: 'details_list',
      name: 'Details list',
      summary: 'A list of details.',
      depop: DETAILS_LAYOUT,
    },
  ],
};

const CONNECTIONS = {
  data: [
    {
      marketplace: 'depop',
      mode: 'api',
      status: 'connected',
      statusDisplay: {
        tone: 'success',
        label: 'Connected',
        detail: 'Signed in as practice_closet.',
      },
      capabilities: {},
      availableActions: ['check'],
      displayName: 'practice_closet',
    },
    {
      marketplace: 'ebay',
      mode: 'assisted',
      status: 'reauth_required',
      statusDisplay: {
        tone: 'action_needed',
        label: 'Reconnect needed',
        detail: "eBay stopped accepting Listora's access.",
      },
      capabilities: {},
      availableActions: ['reconnect'],
    },
  ],
};

beforeEach(() => {
  window.history.pushState({}, '', '/settings');
});

afterEach(() => {
  dismissToasts();
});

test('Settings shows who is signed in, the rows, and the marketplaces line', async () => {
  const app = testApp({
    features: [feature],
    handler: routes({
      'GET /v1/account/profile': () =>
        Response.json({ email: SELLER_EMAIL, businessName: 'Second Spin Vintage' }),
      'GET /v1/connections': () => Response.json(CONNECTIONS),
    }),
  });
  await drawSignedIn(app);

  const main = screen.getByRole('main');
  expect(await within(main).findByRole('heading', { level: 1, name: 'Settings' })).toBeDefined();
  expect(await within(main).findByText('Second Spin Vintage')).toBeDefined();
  expect(within(main).getByText(SELLER_EMAIL)).toBeDefined();
  expect(within(main).getByRole('link', { name: 'Edit profile' }).getAttribute('href')).toBe(
    '/settings/profile',
  );
  expect(within(main).getByRole('link', { name: 'Listing layout' }).getAttribute('href')).toBe(
    '/settings/listing-layout',
  );
  expect(within(main).getByRole('link', { name: 'Linked marketplaces' }).getAttribute('href')).toBe(
    '/settings/marketplaces',
  );
  expect(await within(main).findByText('1 needs attention')).toBeDefined();
  expect(within(main).getByText('Needs attention')).toBeDefined();

  const side = screen.getByRole('navigation', { name: 'Listora' });
  expect(within(side).getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe(
    '/settings',
  );
});

test('the profile is saved: both names trimmed, a name emptied left out, and the answer shown', async () => {
  window.history.pushState({}, '', '/settings/profile');
  const saved: unknown[] = [];
  let profile: Record<string, string> = { email: SELLER_EMAIL, displayName: 'Sam' };
  const app = testApp({
    features: [feature],
    handler: routes({
      'GET /v1/account/profile': () => Response.json(profile),
      'PUT /v1/account/profile': async (request) => {
        const body = (await request.json()) as Record<string, string>;
        saved.push(body);
        profile = { email: SELLER_EMAIL, ...body };
        return Response.json(profile);
      },
      'GET /v1/connections': () => Response.json({ data: [] }),
    }),
  });
  const user = await drawSignedIn(app);

  const name = await screen.findByLabelText('Your name');
  expect((name as HTMLInputElement).value).toBe('Sam');
  expect(screen.getByText('How Listora greets you.')).toBeDefined();
  expect(screen.getByText('You sign in with this email.')).toBeDefined();
  const save = screen.getByRole('button', { name: 'Save' });
  // Nothing changed yet: nothing to save.
  expect((save as HTMLButtonElement).disabled).toBe(true);

  await user.clear(name);
  await user.type(screen.getByLabelText('Business name'), '  Second Spin Vintage ');
  await user.click(save);

  // Back on Settings, which shows the saved profile without asking for it again.
  expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeDefined();
  expect(saved).toEqual([{ businessName: 'Second Spin Vintage' }]);
  expect(within(screen.getByRole('main')).getByText('Second Spin Vintage')).toBeDefined();
  expect(await screen.findByText('Profile saved')).toBeDefined();
});

test("a profile the API refuses stays on the page, with the API's words on the field", async () => {
  window.history.pushState({}, '', '/settings/profile');
  const app = testApp({
    features: [feature],
    handler: routes({
      'GET /v1/account/profile': () => Response.json({ email: SELLER_EMAIL }),
      'PUT /v1/account/profile': () =>
        errorResponse(422, 'validation_failed', 'Check the highlighted fields.', {
          fieldErrors: [{ field: 'businessName', message: 'A business name cannot be blank.' }],
        }),
    }),
  });
  const user = await drawSignedIn(app);
  await user.type(await screen.findByLabelText('Business name'), 'Second Spin');
  await user.click(screen.getByRole('button', { name: 'Save' }));

  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain("Your profile wasn't saved");
  expect(alert.textContent).toContain('Check the highlighted fields.');
  expect(screen.getByText('A business name cannot be blank.')).toBeDefined();
  expect(screen.getByRole('heading', { level: 1, name: 'Profile' })).toBeDefined();
  // What she typed is still there to fix.
  expect(screen.getByLabelText<HTMLInputElement>('Business name').value).toBe('Second Spin');
});

test('the listing layout: start from an offered layout, make it her own, and save it', async () => {
  window.history.pushState({}, '', '/settings/listing-layout');
  const saved: unknown[] = [];
  const app = testApp({
    features: [feature],
    handler: routes({
      'GET /v1/account/description-style': () => Response.json(STYLE),
      'PUT /v1/account/description-style': async (request) => {
        const body = (await request.json()) as { depop: string };
        saved.push(body);
        return Response.json({ ...STYLE, depop: body.depop, depopIsDefault: false });
      },
      'GET /v1/account/profile': () => Response.json({ email: SELLER_EMAIL }),
      'GET /v1/connections': () => Response.json({ data: [] }),
    }),
  });
  const user = await drawSignedIn(app);

  const text = await screen.findByLabelText('Instructions');
  expect((text as HTMLTextAreaElement).value).toBe(DEFAULT_LAYOUT);
  expect(screen.getByText(`${String(DEFAULT_LAYOUT.length)} of 4000 characters`)).toBeDefined();
  const save = screen.getByRole('button', { name: 'Save' });
  expect((save as HTMLButtonElement).disabled).toBe(true);

  // The layout in use is marked; the other can be started from.
  const layouts = screen.getByRole('list', { name: 'Layouts to start from' });
  expect(within(layouts).getByRole('img', { name: 'Chosen' })).toBeDefined();
  await user.click(within(layouts).getByRole('button', { name: 'Use Details list' }));
  expect((text as HTMLTextAreaElement).value).toBe(DETAILS_LAYOUT);
  expect(screen.queryByText('Your own words')).toBeNull();

  await user.type(text, ' End with five hashtags.  ');
  expect(screen.getByText('Your own words')).toBeDefined();
  await user.click(save);

  expect(await screen.findByRole('heading', { level: 1, name: 'Settings' })).toBeDefined();
  expect(saved).toEqual([{ depop: `${DETAILS_LAYOUT} End with five hashtags.` }]);
  expect(await screen.findByText('Listing layout saved')).toBeDefined();
});

test("a layout the API refuses stays on the page with the API's words", async () => {
  window.history.pushState({}, '', '/settings/listing-layout');
  const app = testApp({
    features: [feature],
    handler: routes({
      'GET /v1/account/description-style': () => Response.json(STYLE),
      'PUT /v1/account/description-style': () =>
        errorResponse(403, 'forbidden', "Only the account's owner can change the listing layout."),
    }),
  });
  const user = await drawSignedIn(app);
  await user.type(await screen.findByLabelText('Instructions'), ' More.');
  await user.click(screen.getByRole('button', { name: 'Save' }));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain("Your layout wasn't saved");
  expect(alert.textContent).toContain("Only the account's owner can change the listing layout.");
  expect(screen.getByLabelText<HTMLTextAreaElement>('Instructions').value).toBe(
    `${DEFAULT_LAYOUT} More.`,
  );
});

test("the marketplaces are read only: each with the server's status, and nothing to press", async () => {
  window.history.pushState({}, '', '/settings/marketplaces');
  const app = testApp({
    features: [feature],
    handler: routes({ 'GET /v1/connections': () => Response.json(CONNECTIONS) }),
  });
  await drawSignedIn(app);

  const main = screen.getByRole('main');
  expect(await within(main).findByRole('heading', { name: 'Depop' })).toBeDefined();
  expect(within(main).getByText('Connected')).toBeDefined();
  // Who is signed in is the status's own detail, shown once.
  expect(within(main).getAllByText('Signed in as practice_closet.')).toHaveLength(1);
  expect(within(main).getByRole('heading', { name: 'eBay' })).toBeDefined();
  expect(within(main).getByText('Reconnect needed')).toBeDefined();
  expect(within(main).getByText("eBay stopped accepting Listora's access.")).toBeDefined();
  expect(within(main).getByText('Marketplaces are linked on your iPad or iPhone')).toBeDefined();
  // The web links, reconnects, and checks nothing.
  expect(within(main).queryAllByRole('button')).toEqual([]);
  expect(app.requests.every((request) => request.method === 'GET')).toBe(true);
});

test('Sign out in Settings ends the session everywhere it is kept', async () => {
  const app = testApp({
    features: [feature],
    handler: routes({
      'GET /v1/account/profile': () => Response.json({ email: SELLER_EMAIL }),
      'GET /v1/connections': () => Response.json({ data: [] }),
    }),
  });
  const user = await drawSignedIn(app);
  const main = screen.getByRole('main');
  await within(main).findByText(SELLER_EMAIL);
  const kept = app.store.kept?.refreshToken;
  expect(kept).toBeDefined();
  expect(app.services.queryClient.getQueryCache().getAll().length).toBeGreaterThan(0);

  await user.click(within(main).getByRole('button', { name: 'Sign out' }));

  expect(await screen.findByLabelText('Email')).toBeDefined();
  expect(screen.queryByRole('navigation')).toBeNull();
  expect(app.services.session.getState().status).toBe('signed_out');
  // The tab keeps nothing, every cached answer is gone, and the pool no longer takes the token.
  expect(app.store.kept).toBeUndefined();
  expect(app.services.queryClient.getQueryCache().getAll()).toEqual([]);
  await waitFor(() => {
    expect(app.driver.revoked).toEqual([kept]);
  });
});
