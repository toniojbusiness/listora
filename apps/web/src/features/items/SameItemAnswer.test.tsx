import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';

import { dismissToasts } from '../../design/index.ts';
import { errorResponse } from '../../testing/app.tsx';
import { activityFixture, itemFixture, itemsApp, listingFixture } from './testing/fixtures.ts';
import type { Item } from './words.ts';

afterEach(dismissToasts);

const ANSWER: NonNullable<Item['sameItemAnswers']>[number] = {
  listingId: 'listing-2',
  marketplace: 'poshmark',
  words: 'You said this Poshmark listing is the same item.',
  undoLabel: "It's a different item",
  undoExplanation:
    'The Poshmark listing gets an item of its own, this item is as it was before your answer, and nothing changes on Poshmark.',
};
const DEPOP = listingFixture({ marketplace: 'depop' });
const POSHMARK = listingFixture({ id: 'listing-2', marketplace: 'poshmark' });

/** An item with one such answer; `refuse` answers the undo in the API's words. */
async function draw(refuse?: () => Response) {
  let item = itemFixture({ listings: [DEPOP, POSHMARK], sameItemAnswers: [ANSWER] });
  const sent: string[] = [];
  await itemsApp('/items/item-1', (request, url) => {
    if (url.pathname === '/v1/items/item-1/activity') {
      return Response.json({ data: [activityFixture('a1')] });
    }
    if (url.pathname === '/v1/items/item-1') return Response.json(item);
    if (request.method === 'POST') {
      sent.push(url.pathname);
      const refused = refuse?.();
      if (refused !== undefined) return refused;
      item = itemFixture({ listings: [DEPOP] });
      return Response.json({ itemId: 'item-2', listingId: 'listing-2' });
    }
    return undefined;
  });
  const shops = await screen.findByRole('list', { name: 'Marketplaces' });
  return { user: userEvent.setup(), sent, shops };
}

test('a listing she said is the same item says so on its own card, and nothing is sent until she has read what goes back', async () => {
  const { user, sent, shops } = await draw();
  const [depop, poshmark] = within(shops).getAllByRole('listitem');
  expect(depop?.textContent).not.toContain('the same item');
  expect(poshmark?.textContent).toContain(ANSWER.words);

  await user.click(within(shops).getByRole('button', { name: ANSWER.undoLabel }));
  const dialog = await screen.findByRole('dialog', { name: "It's a different item?" });
  expect(dialog.textContent).toContain(ANSWER.undoExplanation);
  await user.click(within(dialog).getByRole('button', { name: 'Keep it as the same item' }));
  await waitFor(() => {
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  expect(sent).toEqual([]);

  await user.click(within(shops).getByRole('button', { name: ANSWER.undoLabel }));
  await user.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: ANSWER.undoLabel }),
  );
  expect(await screen.findByText('The Poshmark listing is on its own item now')).toBeDefined();
  expect(sent).toEqual(['/v1/listings/listing-2/different-item']);
  await waitFor(() => {
    expect(screen.getByRole('main').textContent).not.toContain(ANSWER.words);
  });
});

test('a refusal is said in the API’s words, and the answer stays', async () => {
  const words = 'Listora is still changing this listing. Answer again in a moment.';
  const { user, shops } = await draw(() => errorResponse(409, 'invalid_state_transition', words));
  await user.click(within(shops).getByRole('button', { name: ANSWER.undoLabel }));
  const dialog = await screen.findByRole('dialog');
  await user.click(within(dialog).getByRole('button', { name: ANSWER.undoLabel }));
  expect(await within(dialog).findByText(words)).toBeDefined();
  expect(shops.textContent).toContain(ANSWER.words);
});
