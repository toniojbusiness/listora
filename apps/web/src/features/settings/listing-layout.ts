// The listing layout's rules, as the iPad's `DescriptionStyleModel`.
import type { DescriptionStyle, DescriptionStyleLayout } from './queries.ts';

/** The longest layout the API takes (`DescriptionStyleReplace.depop`). */
export const MAX_LAYOUT_LENGTH = 4000;

/** How long the layout is, counted as the API counts it: by character, not by UTF-16 unit. */
export function layoutLength(draft: string): number {
  return Array.from(draft.trim()).length;
}

/** The offered layout the draft is, word for word; undefined when it is her own words. */
export function chosenLayout(
  style: DescriptionStyle,
  draft: string,
): DescriptionStyleLayout | undefined {
  const text = draft.trim();
  return style.layouts.find((layout) => layout.depop === text);
}

/** Whether the draft can be saved: changed, not blank, and within the API's length. */
export function canSaveLayout(style: DescriptionStyle, draft: string): boolean {
  const text = draft.trim();
  return text !== '' && text !== style.depop && layoutLength(draft) <= MAX_LAYOUT_LENGTH;
}

/** What the layout is for, in the iPad's words. */
export const LAYOUT_EXPLAINED =
  'How Listora writes your listings: the layout, the tone, the hashtags. A layout of your own is ' +
  'used on Depop, Poshmark, and Vinted, so a listing reads the same on each of them. Each of ' +
  "Listora's layouts below says where it is used. New drafts follow it; items already analyzed " +
  "keep their copy. Listora always names every flaw, keeps to each shop's limits, and adds your " +
  "measurements under the size and the item's code itself.";
