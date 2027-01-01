import { assertNever, parseListingUrl } from '@listora/shared';

import { validationFailed } from '../errors.ts';
import type { ListingIdentity } from './repository.ts';
import { marketplaceName } from './views.ts';

/** The marketplace and listing a shared URL names, or `422` on `field` saying why it is not one. */
export function identityFromUrl(url: string, field = 'url'): ListingIdentity {
  const parsed = parseListingUrl(url);
  switch (parsed.kind) {
    case 'listing':
      return {
        marketplace: parsed.marketplace,
        listingId: parsed.listingId,
        url: parsed.canonicalUrl,
      };
    case 'not_listing':
      throw validationFailed(
        [
          {
            field,
            message: `is a ${marketplaceName(parsed.marketplace)} page but not a single listing`,
          },
        ],
        `This link doesn't open one ${marketplaceName(parsed.marketplace)} listing. Open the listing in ${marketplaceName(parsed.marketplace)} and share that page.`,
      );
    case 'unsupported':
      throw validationFailed(
        [{ field, message: 'is not a listing on eBay, Depop, Poshmark, Mercari, or Vinted' }],
        'Listora links listings from eBay, Depop, Poshmark, Mercari, and Vinted. Share a listing from one of them.',
      );
    default:
      return assertNever(parsed);
  }
}
