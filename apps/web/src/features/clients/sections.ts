// What the other features hand the clients' screens: the sections of a client's page, and the
// item's own page when a feature has one. The frame finds every feature by folder
// (frame/features.ts); these screens read that set when they are drawn, never when this file
// loads, since the set includes this feature.
import type { ClientSection } from '../../frame/feature.ts';
import { discoverFeatures } from '../../frame/features.ts';

/** The section ids under which a feature draws a client's items in place of this feature's. */
export const ITEMS_SECTION_IDS: readonly string[] = ['items', 'inventory'];

/** The path of an item's own page, as the items feature claims it. */
const ITEM_ROUTE = 'items/:itemId';

/** The sections of a client's page, top to bottom, as every feature handed them over. */
export function clientSections(): readonly ClientSection[] {
  return discoverFeatures().clientSections;
}

/** Where an item's own page is (photos, details, listings); undefined when no feature has one. */
export function itemPagePath(itemId: string): string | undefined {
  return discoverFeatures().routes.some((route) => route.path === ITEM_ROUTE)
    ? `/items/${encodeURIComponent(itemId)}`
    : undefined;
}
