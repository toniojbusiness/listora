// What the other features hand the clients' screens (frame/features.ts, `useFeatures`): the
// sections of a client's page, the sections of Everyone, and the item's own page when a feature
// has one.
import type { ClientSection, EveryoneSection } from '../../frame/feature.ts';
import { useFeatures } from '../../frame/features.ts';

/** The section ids under which a feature draws a client's items in place of this feature's. */
export const ITEMS_SECTION_IDS: readonly string[] = ['items', 'inventory'];

/** The path of an item's own page, as the items feature claims it. */
const ITEM_ROUTE = 'items/:itemId';

/** The sections of a client's page, top to bottom, as every feature handed them over. */
export function useClientSections(): readonly ClientSection[] {
  return useFeatures().clientSections;
}

/** The sections of Everyone, top to bottom, as every feature handed them over. */
export function useEveryoneSections(): readonly EveryoneSection[] {
  return useFeatures().everyoneSections;
}

/** Where an item's own page is (photos, details, listings); undefined when no feature has one. */
export function useItemPagePath(itemId: string): string | undefined {
  return useFeatures().routes.some((route) => route.path === ITEM_ROUTE)
    ? `/items/${encodeURIComponent(itemId)}`
    : undefined;
}
