/**
 * The seller's listing layout (docs/features/description-style.md; "description style" in the
 * code and the stored data, from when it shaped the Depop draft only): instructions for how the
 * item analysis writes their listing copy. Listora's default is the structure measured on a
 * working Depop shop's listings; a seller who sells differently saves their own in Settings,
 * and it replaces the default for their account. The default goes in the cached system prompt,
 * so only a seller's own layout adds tokens to a call. Settings also offers Listora's layouts
 * (`DESCRIPTION_STYLE_LAYOUTS`) as starting points: picking one other than the default saves
 * its instructions as the seller's own layout, theirs to edit from then on.
 *
 * The default shapes the Depop draft only. A seller's own layout is used on every site that
 * takes one: the Depop draft, the Poshmark draft, and the item's own title and description,
 * which a Vinted listing starts from. A layout is written once, in Depop's terms (the title
 * line inside the description, hashtags named apart), and the system prompt says how each of
 * the other sites takes it (`ITEM_ANALYSIS_SYSTEM`, "Description style"). The field that holds
 * it is still named `depop`, in the table, the contract, and here: renaming it would break the
 * rows and the apps that have it.
 */
import type { DbExecutor } from '@listora/db';

/** Characters a seller's own layout may have (the column's check). */
export const MAX_DESCRIPTION_STYLE_LENGTH = 4_000;

/**
 * Listora's default Depop style. The example is invented (no real listing's text), and it
 * follows every rule of the system prompt: it describes only what the photos would show.
 */
export const DEFAULT_DEPOP_DESCRIPTION_STYLE = `Write the description in these parts, each separated by a blank line:
1. A title line: the brand, the key details, and the item type in title case, then the size
   ("– Size M"), then one emoji that matches the item's main color (🤍 white or cream, 🖤 black,
   💙 blue or denim, 🤎 brown or tan, ❤️ red, 💚 green, 💜 purple, 🩷 pink, 💛 yellow, ✨ metallic
   or sparkly). No hashtags on this line.
2. One to three sentences that open with an enthusiastic lead ("Such a cute…", "Super soft…",
   "Cute … by <brand>"), then run through the fabric, construction, and details (collar, cuffs,
   pockets, hems, lining, print colors).
3. Optional: one or two sentences on how to style it or its vibe ("Perfect for…", "looks so cute
   with…"), naming an era or aesthetic when it fits (Y2K, 70s, 90s, boho, coquette, gorpcore).
4. A list of "• " lines: "• Brand: …" and "• Size: …" first (sizes spelled out: Small, Medium,
   One Size; numeric sizes as they are), then the color, the material as percentages ("95%
   cotton / 5% elastane"), the origin ("Made in USA"), and one feature per line.
5. A condition sentence that is hedged and points at the photos ("Preowned condition. Please
   review photos for overall condition and normal signs of wear."), naming each flaw plainly and
   where it is.
Hashtags: 4 or 5, lowercase: the brand first, then the item type and the aesthetic.
Tone: warm and upbeat, like telling a friend about it; never pushy, and never mention shipping,
bundles, or offers. Use "/" for alternatives ("cream / ivory") and "+" for "and" in colors
("navy + white"). Aim for 500 to 800 characters before the hashtags.

Example (an invented item):
Levi's Light Wash Denim Trucker Jacket – Size M 💙

Such a classic piece by Levi's in a soft light wash. Features a point collar, button front, two flap chest pockets, side hand pockets and adjustable button tabs at the waist.

Looks so cute thrown over a sundress or with matching jeans for a full 90s denim moment.

• Brand: Levi's
• Size: Medium
• Light wash blue
• 100% cotton
• Button front
• Flap chest pockets

Preowned condition with light fading at the cuffs. Please review photos for overall condition and normal signs of wear.

Hashtags for it: levis, denimjacket, truckerjacket, 90s, vintage`;

/**
 * The details-list layout: a title line, a short paragraph, a list of the facts a buyer checks
 * (brand, size, material, condition, then the measurements), and three hashtags. A seller picks
 * it in Settings as their own style, so it is saved as their words and they can edit it. The
 * example is invented, and it follows every rule of the system prompt.
 */
export const DETAILS_LIST_DEPOP_DESCRIPTION_STYLE = `Write the description in these parts, each separated by a blank line:
1. A title line: the brand, the main color, the key details, and the item type in title case,
   then the size ("Size M"). No emoji and no hashtags on this line.
2. One short paragraph of 2 or 3 sentences: what the item is, its features (fabric, cut,
   closures, pockets), and the style or occasion it suits. Plain and friendly, no hype.
3. A details list of "• " lines, in this order, each left out when the photos and tags do not
   show its value:
   "• Brand: …"
   "• Size: …" (spelled out: Small, Medium, Large, One Size; numeric sizes as they are)
   "• Material: …" (as the tag gives it, with its percentages: "100% cotton")
   "• Condition: …" (the condition in a few words, then each flaw and where it is)
   The list ends there. Listora adds the seller's measurements to the end of this list itself,
   one line each, so never write or guess a measurement.
Hashtags: exactly 3, lowercase: the brand, the item type, and the style or era.
Never write an item code or a SKU: Listora adds the item's code on its own line itself.
Tone: clear and warm; never mention shipping, bundles, or offers. Aim for 350 to 600
characters before the hashtags.

Example (an invented item):
Madewell Olive Green Button Front Utility Shirt Size S

A relaxed utility shirt in a soft olive green cotton. It has a point collar, a full button front, and two buttoned chest pockets. Easy to wear open over a tee or tucked into jeans for an everyday casual look.

• Brand: Madewell
• Size: Small
• Material: 100% cotton
• Condition: Preowned, with light fading along the collar

Hashtags for it: madewell, utilityshirt, casual`;

/** A layout Listora offers in Settings as a starting point for the seller's own. */
export interface DescriptionStyleLayout {
  /** Stable name of the layout, for the apps (`default`, `details_list`). */
  readonly id: string;
  /** What the seller reads on the choice. */
  readonly name: string;
  /** What a listing in this layout holds, and the sites it is used on. */
  readonly summary: string;
  /** The layout's instructions, which become the seller's own layout once saved. */
  readonly depop: string;
}

/** The layouts Settings offers, Listora's default first (saving it is going back to the default). */
export const DESCRIPTION_STYLE_LAYOUTS: readonly DescriptionStyleLayout[] = [
  {
    id: 'default',
    name: "Listora's default",
    summary:
      'A title line with the size and a color emoji, an upbeat paragraph, a styling note, a ' +
      'spec list, a condition sentence, and 4 or 5 hashtags. Used on Depop only.',
    depop: DEFAULT_DEPOP_DESCRIPTION_STYLE,
  },
  {
    id: 'details_list',
    name: 'Details list',
    summary:
      'A title line with the size, 2 or 3 plain sentences, a list of brand, size, material, ' +
      'condition, and your measurements, and 3 hashtags. Used on Depop, Poshmark, and Vinted.',
    depop: DETAILS_LIST_DEPOP_DESCRIPTION_STYLE,
  },
];

/** How the analysis writes one account's copy: the seller's own layout, else none. */
export interface DescriptionStyle {
  /**
   * The seller's own listing layout, written in Depop's terms and used on Depop, Poshmark, and
   * Vinted (the item's own copy). `null` means Listora's default, on Depop only. The name is
   * the stored field's.
   */
  readonly depop: string | null;
}

/** The account's listing layout; an account that never saved one has Listora's default. */
export async function loadDescriptionStyle(
  executor: DbExecutor,
  accountId: string,
): Promise<DescriptionStyle> {
  const row = await executor
    .selectFrom('description_style')
    .select('depop')
    .where('account_id', '=', accountId)
    .executeTakeFirst();
  return { depop: row?.depop ?? null };
}

/**
 * Saves the account's listing layout: a text replaces the default, `null` goes back to
 * Listora's default. The caller trims the text and checks its length.
 */
export async function saveDescriptionStyle(
  executor: DbExecutor,
  accountId: string,
  style: DescriptionStyle,
): Promise<DescriptionStyle> {
  const { depop } = style;
  if (depop === null) {
    await executor.deleteFrom('description_style').where('account_id', '=', accountId).execute();
    return { depop: null };
  }
  const row = await executor
    .insertInto('description_style')
    .values({ account_id: accountId, depop })
    .onConflict((conflict) => conflict.column('account_id').doUpdateSet({ depop }))
    .returning('depop')
    .executeTakeFirstOrThrow();
  return { depop: row.depop };
}
