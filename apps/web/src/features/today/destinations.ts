// Where a Today card's action goes. The server names a screen (`TodayDestination`); this is the
// one place that turns the name into an address of the web app. The screens belong to other
// features, so each address is written once, here.
import type { components } from '@listora/api-contract/types';

type TodayAction = components['schemas']['TodayAction'];

/** Path segments are ids from the API; encoded so one can never change the address's shape. */
const segment = (id: string): string => encodeURIComponent(id);

/** An item's page (the items feature). */
export const itemPath = (itemId: string): string => `/items/${segment(itemId)}`;

/** A sale's page (the sales feature). */
export const salePath = (saleId: string): string => `/sales/${segment(saleId)}`;

/** A client's pickups and their Give back list: the pickups section of the client's page. */
export const clientPickupsPath = (clientId: string): string =>
  `/clients/${segment(clientId)}#pickups`;

/** The marketplace connections, in Settings. */
export const MARKETPLACES_PATH = '/settings/marketplaces';

/** The drafts waiting for review: Inventory, showing the drafts. */
export const DRAFTS_PATH = '/items?status=draft';

/**
 * The address a card's action opens, or undefined for a card this build cannot open, which then
 * shows with no button. A destination added after this build opens the item when the action
 * names one, as the contract asks (`TodayDestination`).
 */
export function actionPath(action: TodayAction): string | undefined {
  const item = action.itemId === undefined ? undefined : itemPath(action.itemId);
  switch (action.destination) {
    case 'item':
      return item;
    case 'sale':
      return action.saleId === undefined ? item : salePath(action.saleId);
    case 'marketplaces':
      return MARKETPLACES_PATH;
    case 'drafts':
      return DRAFTS_PATH;
    case 'pickups':
      return action.clientId === undefined ? undefined : clientPickupsPath(action.clientId);
    default:
      return item;
  }
}
