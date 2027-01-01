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
 * The default shapes the listing on Depop and on Poshmark, whose draft is made from Depop's
 * (`listingVariants`). A seller's own layout is used on every site that takes one: the Depop
 * draft, the Poshmark draft, and the item's own title and description, which a Vinted listing
 * starts from. A layout is written once, in Depop's terms (the title
 * line inside the description, hashtags named apart), and the system prompt says how each of
 * the other sites takes it (`ITEM_ANALYSIS_SYSTEM`, "Listing style"). Whatever the layout, a
 * listing is held to the listing rules (`listing-rules.ts`). The field that holds a layout is
 * still named `depop`, in the table, the contract, and here: renaming it would break the rows
 * and the apps that have it.
 */
import type { DbExecutor } from '@listora/db';

/** Characters a seller's own layout may have (the column's check). */
export const MAX_DESCRIPTION_STYLE_LENGTH = 4_000;

/**
 * Listora's default listing style: the structure measured on a working Depop shop's listings,
 * written to the listing rules (`listing-rules.ts`): every detail, searchable words worked in,
 * a lead and a styling suggestion with some life in them, the condition with every flaw, and
 * three hashtags. The example is invented (no real listing's text), and it follows every rule
 * of the system prompt: it describes only what the photos would show. It shows the layout; the
 * system prompt tells the model never to copy its sentences.
 */
export const DEFAULT_DEPOP_DESCRIPTION_STYLE = `Write the description in these parts, each separated by a blank line:
1. A title line: the brand, the key details, and the item type in title case, then the size
   ("– Size M"), then one emoji that matches the item's main color (🤍 white or cream, 🖤 black,
   💙 blue or denim, 🤎 brown or tan, ❤️ red, 💚 green, 💜 purple, 🩷 pink, 💛 yellow, ✨ metallic
   or sparkly). No hashtags on this line.
2. The lead, two or three sentences: an opening with some life in it, then the fabric, the
   cut, and the details (collar, cuffs, pockets, hems, lining, print colors) in the words a
   buyer would search for.
3. The styling, one or two sentences: a real outfit or a real place for this piece ("over a
   white tank with a slip skirt"), naming an era or aesthetic when it truly fits (Y2K, 70s,
   90s, boho, coquette, gorpcore).
4. A details list of "• " lines, in this order, each left out when the photos and tags do
   not show its value:
   "• Brand: …"
   "• Size: …" (spelled out: Small, Medium, One Size; numeric sizes as they are)
   "• Material: …" (as the tag gives it, with its percentages: "95% cotton / 5% elastane")
   "• Color: …"
   then up to three lines for facts worth a line each (the origin, "Made in USA"; a feature).
   Listora adds the seller's measurements under the size itself, so never write or guess a
   measurement.
5. The condition, in a sentence or two, said to the buyer: the condition in plain words,
   then every flaw named plainly with where it is, then a pointer to the photos ("Please
   review the photos."). With no flaw to name, say so honestly ("No flaws visible in the
   photos."). Never write that the condition is unknown, unclear, or not confirmed.
Hashtags: exactly 3, lowercase: the brand, the item type ("truckerjacket", not "jacket"), and
the style or era.
Tone: the seller telling a friend who would love this piece about it: warm, specific, a
little playful, in everyday words; never pushy, and never mention shipping, bundles, or
offers. Use "/" for alternatives ("cream
/ ivory") and "+" for "and" in colors ("navy + white"). Aim for 600 to 780 characters with the
hashtags.

Example (an invented item):
Levi's Light Wash Denim Trucker Jacket – Size M 💙

Light wash, boxy, and already broken in: the trucker jacket everyone ends up borrowing. Point collar, button front, two flap chest pockets, side hand pockets, and button tabs at the waist to wear it boxy or closer.

Throw it over a white tank and a slip skirt, or go full 90s with baggy jeans and beat-up sneakers.

• Brand: Levi's
• Size: Medium
• Material: 100% cotton
• Color: Light wash blue
• Made in USA

Good preowned condition, with light fading at the cuffs and a small mark inside the collar. Please review the photos.

Hashtags for it: levis, truckerjacket, 90sdenim`;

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
   The list ends there. Listora adds the seller's measurements under the size itself, one line
   each, so never write or guess a measurement.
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

/**
 * Texts Listora's layouts had before, each with the layout's text now. A seller who picked one
 * has it saved word for word, and theirs is still Listora's while they have not edited it: it is
 * read as the text now (`loadDescriptionStyle`), so Settings still shows the layout as chosen.
 * Their row is not touched, and an edited text is theirs and never matches.
 */
const FORMER_LAYOUT_TEXTS: ReadonlyMap<string, string> = new Map([
  [
    // Until 2026-12-31: the measurements have gone under the size since 2026-12-18.
    DETAILS_LIST_DEPOP_DESCRIPTION_STYLE.replace(
      `Listora adds the seller's measurements under the size itself, one line
   each, so never write or guess a measurement.`,
      `Listora adds the seller's measurements to the end of this list itself,
   one line each, so never write or guess a measurement.`,
    ),
    DETAILS_LIST_DEPOP_DESCRIPTION_STYLE,
  ],
]);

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
      'A title line with the size and a color emoji, a lively lead, a styling idea, a details ' +
      'list, the condition with every flaw, and 3 hashtags. Used on Depop and Poshmark.',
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
   * Vinted (the item's own copy). `null` means Listora's default, on Depop and Poshmark. The
   * name is the stored field's.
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
  if (row === undefined) return { depop: null };
  return { depop: FORMER_LAYOUT_TEXTS.get(row.depop) ?? row.depop };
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
