// What the Today and Settings component tests share: the app signed in through the screen, and
// invented answers of the API.
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import type { ApiHandler, TestApp } from '../../../testing/app.tsx';
import type { TodayCard } from '../card-content.ts';
import type { TodayOrder } from '../OrderSections.tsx';

export const SELLER_EMAIL = 'seller@example.com';

/** Draws the app and signs in with the fake sign-in service's code. */
export async function drawSignedIn(app: TestApp): Promise<ReturnType<typeof userEvent.setup>> {
  const user = userEvent.setup();
  app.draw();
  await app.services.session.restore();
  await user.type(await screen.findByLabelText('Email'), SELLER_EMAIL);
  await user.click(screen.getByRole('button', { name: 'Email me a code' }));
  await user.type(await screen.findByLabelText('Code from the email'), '123456');
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  await screen.findByRole('navigation', { name: 'Listora' });
  return user;
}

/** An API that answers each path with what `routes` holds for `METHOD /path`. */
export function routes(
  table: Readonly<Record<string, (request: Request) => Response | Promise<Response>>>,
): ApiHandler {
  return (request) => {
    const path = new URL(request.url).pathname;
    if (path === '/v1/clients') {
      return Response.json({ data: [], unsortedItemCount: 0, ownItemCount: 0 });
    }
    return table[`${request.method} ${path}`]?.(request);
  };
}

export const usd = (amountCents: number) => ({ amountCents, currency: 'USD' }) as const;

/** A week with no sale. */
export const QUIET_WEEK = {
  start: '2026-12-07T00:00:00Z',
  end: '2026-12-14T00:00:00Z',
  sales: 0,
  itemsSold: 0,
  salesTotal: usd(0),
  profitPendingSales: 0,
} as const;

/** A card about a client's pickup whose 90 days ended, as the server writes it. */
export const GIVE_BACK_CARD: TodayCard = {
  id: 'give_back:pickup-1',
  kind: 'give_back',
  urgency: 'high',
  title: 'Give back 4 items to Client 1',
  detail:
    'Their 90 days ended yesterday. Mark each one returned when you hand it back, and its listing comes down.',
  action: { label: 'Open Give back list', destination: 'pickups', clientId: 'client-1' },
  pickup: {
    pickupId: 'pickup-1',
    clientId: 'client-1',
    clientNumber: 1,
    clientColor: 'coral',
    pickedUpOn: '2026-09-14',
    finishListingBy: '2026-09-28',
    goesBackOn: '2026-12-13',
    daysLeft: 0,
    itemCount: 4,
  },
};

/** A sold item to ship, with a ship-by date and a bin. */
export const SHIP_CARD: TodayCard = {
  id: 'ship:sale-item-1',
  kind: 'ship',
  urgency: 'urgent',
  title: 'Ship Lululemon Align pant',
  detail: 'Sold on eBay',
  action: { label: 'Open sale', destination: 'sale', saleId: 'sale-1', itemId: 'item-1' },
  item: { id: 'item-1', sku: 'LST-000001', title: 'Lululemon Align pant' },
  shipment: {
    saleId: 'sale-1',
    marketplace: 'ebay',
    soldAt: '2026-12-12T15:00:00Z',
    shipBy: '2026-12-18T15:00:00Z',
    location: { code: 'B-12', label: 'Garage shelf 3' },
  },
};

/** A sold order as the server answers it. */
export function orderFixture(
  id: string,
  title: string,
  stage: 'to_pack' | 'to_ship' | 'completed' = 'to_pack',
): TodayOrder {
  return {
    saleId: `sale-${id}`,
    marketplace: 'depop',
    soldAt: '2026-12-12T18:00:00Z',
    salePrice: usd(4500),
    items: [
      {
        id: `item-${id}`,
        sku: `LST-00000${id}`,
        clientCode: `JR00${id}`,
        title,
        sizeLabel: 'M',
        location: { code: 'B-12' },
      },
    ],
    fulfillment: {
      stage,
      statusDisplay: {
        tone: stage === 'to_pack' ? 'neutral' : 'success',
        label:
          stage === 'to_pack'
            ? 'To pack'
            : stage === 'to_ship'
              ? 'Packed just now'
              : 'Shipped just now',
      },
      canPack: stage === 'to_pack',
      canShip: stage !== 'completed',
      canUndoPack: stage === 'to_ship',
      canUndoShip: stage === 'completed',
    },
  };
}
