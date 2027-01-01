/**
 * Depop's listing form: the sell page (`/products/create/`) for a new listing, and the same form
 * on a listing's edit page (`/products/edit/<slug>/`). Filling it changes nothing; only
 * submitting it does.
 *
 * The form, in the order the script fills it: first the photos (one file input, in posting
 * order, the first the cover), because Depop then fills the form from them itself, over what it
 * holds; then, once Depop's fill is in, the description (the whole listing text: copy,
 * Listora's SKU line, hashtags; Depop listings have no title), the category (searched for, and
 * picked in its group, headed by department and category), size (from the product type's size
 * list), brand (typed into Depop's brand search and picked from its suggestions; without an
 * exact suggestion, and without one of Depop's own from the photos, Depop's "Other", since the
 * form takes only brands from its own list and asks for one), condition, colours and material,
 * the price in dollars and cents, and Boost off.
 * Every field is then read back, and one Depop emptied or changed is filled again, until the
 * form shows them all on two looks in a row (docs/features/depop-automation.md, "Filling the
 * form"). Shipping is left as the seller set it up on Depop: the form starts with the seller's
 * own shipping choice, and a seller with none gets Depop's own message asking for one (a
 * rejection the user can fix).
 *
 * After submitting, the form either shows Depop's validation message (a rejection in Depop's own
 * words) or opens the product's page (`/products/<slug>/`, where Depop shows a new listing).
 */
import { PageChangedError } from '../../runner/errors.ts';
import type { PageDriver, UploadFile } from '../../runner/types.ts';
import { depopListingText, depopPriceField, type DepopAutomationPayload } from '../payload.ts';
import { DEPOP_PATHS, slugFromPath } from '../site.ts';
import { sizeOptionMatches } from '../sizes.ts';
import {
  absolute,
  awaitElement,
  changed,
  expectElement,
  lookAgain,
  type DepopSite,
} from './common.ts';

/**
 * Read on a real session (2026-10-26, from the evidence a stopped run logs): the sell page is
 * drawn by Depop's scripts, with the photos input `#upload-input__input`, the description
 * `textarea#description`, the price `#priceAmount__input`, and its pickers as comboboxes, each
 * an input, a toggle button, and a menu of options (`#group-` for the category, `#brand-`,
 * `#condition-`, `#colour-`, `#variants-` for the size, `#attributes.material-`, ...). Confirmed
 * on every form shape on the owner's session (2026-10-27).
 */
export const LISTING_FORM = {
  /** The form is there once its description field is. */
  form: 'textarea#description',
  photos: 'input#upload-input__input[type="file"]',
  description: 'textarea#description',
  price: 'input#priceAmount__input',
  post: 'button[type="submit"]:text-is("Post")',
  /** The edit page's submit (read on the seller's session, 2026-10-27). */
  save: 'button[type="submit"]:text-is("Save changes")',
  /** "Post and add another": checked, Depop opens a new empty form instead of the listing. */
  postAnother: 'input#post-another[type="checkbox"]',
  error: '[role="alert"]',
  /**
   * A field Depop marks as needing a fix. Each field names the element of its own message
   * (`aria-errormessage`, `error-pictureIds` for the photos), which Depop fills only sometimes.
   */
  invalid: '[aria-invalid="true"]',
  /** The photos field's own message, which a field marked for the photos names. */
  photosError: 'error-pictureIds',
  clearBrand: 'button[data-testid="brandButton__clear"]',
  clearCategory: 'button[data-testid="groupButton__clear"]',
  /**
   * Read on the captain's session (2026-10-26), and on every one of a seller's stopped posts
   * (2026-12-16 and -17): once photos are added, Depop fills in item info from them itself (a
   * category, a brand, a condition, a colour), and says so with this mark.
   */
  itemInfoAdded: '[data-testid="Item info added"]',
  /**
   * "Boost your listing" (an extra 12% fee when it sells): Listora never turns it on. Read on
   * the owner's session (2026-10-27): the form's only switch.
   */
  boost: 'input[data-testid="switch"][type="checkbox"]',
  /**
   * An added photo, once Depop has it: its preview from Depop's own image server (read on the
   * owner's session, 2026-10-27, about 3 seconds after adding three).
   */
  photoPreview: 'div[role="button"] > img[src]',
} as const;

/** Depop's Done page after a post: under the sell page's path, with one more segment. */
const DONE_PAGE = /^\/products\/create\/([^/]+)\/?$/;

/** How long Depop gets to answer a Post (its photos upload first), and how often it is looked at. */
const ANSWER_MS = 45_000;
/**
 * How long a field Depop marks after a submit stays marked, the page still the form, before it
 * counts as Depop's answer: a submit Depop then takes goes on to the next page meanwhile.
 */
export const MARK_SETTLE_MS = 2_000;
// A look only reads the page (no action, so no pacing): a short interval loses less time
// after the element appears.
const LOOK_EVERY_MS = 150;

/**
 * One of Depop's combobox pickers (`group` is the category, `variants` the size). Its menu keeps
 * its options while closed and shows them through a style variable (`--display: block`), so
 * options are only clicked in an open menu.
 */
function combo(name: string) {
  // By attribute: item specifics' ids have a dot (`attributes.material-menu`).
  const open = `ul[id="${name}-menu"][style*="--display: block"]`;
  return {
    input: `input[id="${name}-input"]`,
    toggle: `button[id="${name}-toggle-button"]`,
    open,
    option: (text: string) => `${open} [role="option"]:text-is("${text.replaceAll('"', '\\"')}")`,
    anyOption: `${open} [role="option"]`,
    /** A multi-value picker's picked values, each shown with its own "Remove <value>". */
    picked: `div:has(> input[id="${name}-input"]) button[aria-label^="Remove "]`,
    unpick: (text: string) =>
      `div:has(> input[id="${name}-input"]) button[aria-label="Remove ${text.replaceAll('"', '\\"')}"]`,
  } as const;
}

const FORM = 'listing form';

/** Opens the sell page's empty form. */
export async function openSellForm(page: PageDriver, site: DepopSite): Promise<void> {
  await page.goto(absolute(site, DEPOP_PATHS.sell));
  // Drawn by the site's own scripts once the document is ready.
  await awaitElement(page, LISTING_FORM.form, 'sell page', FORM);
}

/** A field of the form Listora fills. */
export type FilledField =
  'description' | 'category' | 'size' | 'brand' | 'condition' | 'details' | 'price' | 'boost';

const EVERY_FIELD: readonly FilledField[] = [
  'description',
  'category',
  'size',
  'brand',
  'condition',
  'details',
  'price',
  'boost',
];

/** What Listora filled in, as the form has to show it until it is submitted. */
export interface Filled {
  payload: DepopAutomationPayload;
  /** The whole listing text: the copy, the SKU line, the hashtags, exactly as Listora holds them. */
  text: string;
  /**
   * The brand the form shows for Listora's: its own, Depop's from the photos put back, or
   * Depop's "Other" (`NO_BRAND`); `''` when the box is left as it is (Depop's own from the
   * photos, or nothing Depop's list offers); `null` while it isn't picked.
   */
  brand: string | null;
  /** A new listing: Depop fills its form from the photos, and a brand of Depop's own may stay. */
  fresh: boolean;
}

/** How long the fill waits for Depop; shorter in tests only. */
export interface FillWaits {
  /** How long Depop gets to show the photos as added (`PHOTOS_MS`). */
  photosMs?: number;
  /** How long Depop gets to fill the form from the photos (`ITEM_INFO_MS`). */
  itemInfoMs?: number;
  /** How long the form is left alone between two looks at it (`SETTLE_MS`). */
  settleMs?: number;
}

/** How long Depop gets to take the photos (it uploads them to its image server first). */
export const PHOTOS_MS = 30_000;
/**
 * How long Depop gets, once the photos show as added, to fill the form from them ("Item info
 * added") before Listora fills it anyway; a fill that lands later is found by the read-back.
 */
export const ITEM_INFO_MS = 15_000;
/**
 * How long the form is left alone between two looks at it: before a field Depop changed is
 * filled again (its fill gets to finish), and before the look that confirms the form kept
 * everything.
 */
export const SETTLE_MS = 1_500;
/** How many times the form is filled in one step: once, and twice more for what Depop changed. */
export const FILLS = 3;

/**
 * Fills the whole form from the payload, with the SKU line in the text, and returns what it
 * filled. `photos` are uploaded in the order given; `null` leaves the listing's photos as they
 * are (an edit).
 *
 * The photos come first. Depop fills the form from them itself (its mark "Item info added": a
 * category, a brand, a condition, a colour), a while after they show as added and over what
 * the form holds; on every one of a seller's 22 stopped posts (2026-12-16 and -17) the mark was
 * there a moment after the photos, which then went last. (Those posts stopped at "no longer
 * shows the category" for another reason, the Category box's words: `namesCategory`.) And the
 * form loses what it is given before it is ready: on 8 of 18 recorded real
 * forms the description, filled first as the form was drawn, was empty the moment after
 * (2026-10-27), which Depop refuses at Post ("Description: This field is required",
 * 2026-11-07). So Listora fills the form after Depop's fill, reads every field back, and fills
 * again what the form emptied or changed since, until two looks in a row show them all.
 */
export async function fillListing(
  page: PageDriver,
  payload: DepopAutomationPayload,
  sku: string,
  photos: readonly UploadFile[] | null,
  waits: FillWaits = {},
): Promise<Filled> {
  await awaitElement(page, LISTING_FORM.form, FORM, FORM);
  if (photos !== null) {
    // Drawn with the rest of the form, a moment after its description field.
    await awaitElement(page, LISTING_FORM.photos, FORM, 'photo input');
    await page.upload(LISTING_FORM.photos, photos);
    await photosAdded(page, photos.length, waits.photosMs ?? PHOTOS_MS);
    await appears(page, LISTING_FORM.itemInfoAdded, waits.itemInfoMs ?? ITEM_INFO_MS);
  }
  const filled: Filled = {
    payload,
    text: depopListingText(payload, sku),
    brand: null,
    fresh: photos !== null,
  };
  await keepFilled(page, filled, EVERY_FIELD, waits.settleMs ?? SETTLE_MS);
  await expectComplete(page);
  return filled;
}

/**
 * Fills again, on a form Depop marked after a Post and sent nothing of, every field it marked
 * and every field it no longer shows as Listora filled it, so the same run can post once more.
 */
export async function refillListing(
  page: PageDriver,
  filled: Filled,
  marked: readonly MarkedField[],
  photos: number,
  waits: FillWaits = {},
): Promise<void> {
  // Still the form: a Post Depop took after all opened another page.
  await expectElement(page, LISTING_FORM.form, FORM, FORM);
  // Depop marks the photos while it is still taking them.
  await photosAdded(page, photos, waits.photosMs ?? PHOTOS_MS);
  const again = new Set<FilledField>(await notKept(page, filled));
  for (const field of marked) {
    const own = field.id === null ? undefined : MARKED_FIELDS[field.id];
    if (own !== undefined) again.add(own);
  }
  // A marked field that still shows Listora's value is emptied first: a field set to what it
  // already shows tells Depop's form nothing.
  if (again.has('description')) await page.fill(LISTING_FORM.description, '');
  if (again.has('price')) await page.fill(LISTING_FORM.price, '');
  await keepFilled(
    page,
    filled,
    EVERY_FIELD.filter((field) => again.has(field)),
    waits.settleMs ?? SETTLE_MS,
  );
}

/** The fields Listora fills, by the id of the element Depop marks for each. */
const MARKED_FIELDS: Readonly<Record<string, FilledField>> = {
  description: 'description',
  'group-input': 'category',
  'variants-input': 'size',
  'brand-input': 'brand',
  'condition-input': 'condition',
  priceAmount__input: 'price',
};

/**
 * The form never showed every photo as added in time (`PHOTOS_MS`). Nothing was sent: the script
 * opens a fresh form and adds them once more before it gives the listing to the seller
 * (2026-11-07: a seller's phone showed 0 of 6 photos after 30 seconds, and the same photos went
 * through on the next try).
 */
export class PhotosNotAddedError extends PageChangedError {
  constructor(message: string) {
    super(message);
    this.name = 'PhotosNotAddedError';
  }
}

/**
 * Depop changed fields Listora filled each time they were filled again (`FILLS`). Nothing was
 * sent, and the form itself is as Listora knows it, so a later try can go through.
 */
export class FieldsNotKeptError extends PageChangedError {
  readonly fields: readonly FilledField[];
  /** What the script saw at each look that found a field changed (`FormSeen`). */
  readonly seen: FormSeen;

  constructor(filled: Filled, fields: readonly FilledField[], seen: FormSeen) {
    super(
      `Depop's ${FORM} no longer shows ${fields.map((field) => shownAs(filled, field)).join(', ')}.`,
    );
    this.name = 'FieldsNotKeptError';
    this.fields = fields;
    this.seen = seen;
  }
}

/**
 * What the script saw of a form that did not keep what it filled, for the failed run's record
 * (`ScriptSeen`, adapter/script-call.ts) and an operator's read of it: Depop's own category
 * labels and the state of its Category box, never the listing's text, price, or photos. A
 * `form_not_kept` is the script's own answer, so the run keeps no page evidence for it; on a
 * seller's five posts of 2026-12-18 the record held neither the category Listora picked nor
 * what the box showed instead.
 *
 * A type, not an interface: it travels as a script's notes (`ScriptSeen`, any JSON object).
 */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type FormSeen = {
  /** The category Listora picked, department first, as the form names it. */
  category: string[];
  /** One look for each read-back that found a field changed, in order. */
  looks: FormLook[];
};

/** The form at one read-back that found a field changed (a type, as `FormSeen` is). */
// eslint-disable-next-line @typescript-eslint/consistent-type-definitions
export type FormLook = {
  /** The fill this look followed: 1 to `FILLS`. */
  fill: number;
  /**
   * The fields filled since the look before, in order, so the last is the pick just before this
   * look; none when the form changed while it was only left alone (`SETTLE_MS`).
   */
  filled: FilledField[];
  /**
   * In a fill made again: the Category box's words right after each of its picks, so a pick
   * that changes the box (the category's own, or the size's after it) shows.
   */
  boxAfter: { field: FilledField; box: string }[];
  /** The fields the form did not show as Listora filled them. */
  changed: FilledField[];
  /** The Category box's words. */
  box: string;
  /** A category is set: the box has its clear button. */
  set: boolean;
  /** The category menu: `No option` (nothing searched since it was drawn), or its groups. */
  menu: string;
  /** The options the menu marks as picked. */
  picked: string[];
  /** Depop's mark "Item info added": its own fill from the photos has run. */
  itemInfoAdded: boolean;
};

/** The Category box's words, as the read-back reads them. */
async function categoryBox(page: PageDriver): Promise<string> {
  return (await page.value(combo('group').input))?.trim() ?? '';
}

/** Depop's labels are short; one that is not is cut, so a look stays small. */
const LABEL_MAX = 80;

/** The form at a read-back that found `changed` (`FormLook`). Only reads. */
async function lookAt(
  page: PageDriver,
  fill: number,
  filled: readonly FilledField[],
  boxAfter: readonly { field: FilledField; box: string }[],
  changed: readonly FilledField[],
): Promise<FormLook> {
  const menu = (await page.texts(CATEGORY_MENU_ENTRIES)).map((entry) =>
    entry.replace(/\s+/g, ' ').trim(),
  );
  return {
    fill,
    filled: [...filled],
    boxAfter: [...boxAfter],
    changed: [...changed],
    box: (await categoryBox(page)).slice(0, LABEL_MAX),
    set: await page.exists(LISTING_FORM.clearCategory),
    menu:
      menu.length === 1 && menu[0] === NO_OPTION
        ? NO_OPTION
        : `${String(await page.count(CATEGORY_GROUPS))} group(s)`,
    picked: (await page.texts(CATEGORY_PICKED))
      .slice(0, 5)
      .map((option) => option.trim().slice(0, LABEL_MAX)),
    itemInfoAdded: await page.exists(LISTING_FORM.itemInfoAdded),
  };
}

/** A field with the value Listora filled, for a stopped run's reason (`the category "Jeans"`). */
function shownAs(filled: Filled, field: FilledField): string {
  const { payload } = filled;
  switch (field) {
    case 'description':
      return 'the description';
    case 'category':
      return `the category "${payload.category?.[2] ?? ''}"`;
    case 'size':
      return `the size "${payload.size ?? ''}"`;
    case 'brand':
      return `the brand "${filled.brand ?? payload.brand ?? ''}"`;
    case 'condition':
      return `the condition "${payload.condition?.label ?? ''}"`;
    case 'details':
      return `the ${(payload.details ?? []).map((detail) => `${detail.field} "${detail.values.join(', ')}"`).join(', ')}`;
    case 'price':
      return 'the price';
    case 'boost':
      return '"Boost your listing" off';
  }
}

/** Waits until Depop shows every photo as added: Post refuses a form whose photos are still going. */
async function photosAdded(page: PageDriver, count: number, waitMs: number): Promise<void> {
  if (!(await appears(page, `${LISTING_FORM.photoPreview} >> nth=${String(count - 1)}`, waitMs))) {
    const shown = await page.count(LISTING_FORM.photoPreview);
    throw new PhotosNotAddedError(
      `Depop's ${FORM} shows ${String(shown)} of ${String(count)} photos as added.`,
    );
  }
}

/**
 * Fills `fields`, then reads every field back and fills again any the form no longer shows as
 * Listora filled it, until two looks in a row, `settleMs` apart, show them all (an edit, which
 * Depop doesn't fill itself, needs one). A fill that stopped at a part of the form it didn't
 * find is filled again only when a field it had just filled is changed too: then Depop's own
 * fill cut it short (its category took the size list from under a pick). Otherwise the form is
 * not as Listora knows it, and the failure stands, as does the last fill's. A form never kept
 * ends with what each read-back that found a field changed saw (`FormSeen`).
 */
async function keepFilled(
  page: PageDriver,
  filled: Filled,
  fields: readonly FilledField[],
  settleMs: number,
): Promise<void> {
  let missing = fields;
  let seenKept = false;
  // What each look that found a field changed saw (`FormSeen`): only for a form never kept.
  const looks: FormLook[] = [];
  for (let fills = 0; ;) {
    // What was filled since the look before, and the box after each pick of a fill made again.
    const done: FilledField[] = [];
    const boxAfter: { field: FilledField; box: string }[] = [];
    if (missing.length > 0) {
      if (fills === FILLS) {
        throw new FieldsNotKeptError(filled, missing, {
          category: [...(filled.payload.category ?? [])],
          looks,
        });
      }
      // What changed them is Depop's own fill: it gets to finish first.
      if (fills > 0) await lookAgain(page, settleMs);
      fills += 1;
      seenKept = false;
      try {
        // The first fill is every post's: only a fill made again notes the box after each pick.
        await fillFields(page, filled, missing, done, fills > 1 ? boxAfter : null);
      } catch (thrown) {
        if (!(thrown instanceof PageChangedError) || fills === FILLS) throw thrown;
        missing = await notKept(page, filled);
        if (!done.some((field) => missing.includes(field))) throw thrown;
        looks.push(await lookAt(page, fills, done, boxAfter, missing));
        continue;
      }
    } else {
      if (seenKept || !filled.fresh) return;
      seenKept = true;
      await lookAgain(page, settleMs);
    }
    missing = await notKept(page, filled);
    if (missing.length > 0) looks.push(await lookAt(page, fills, done, boxAfter, missing));
  }
}

/**
 * Fills these fields, in the form's order, noting each one in `done` as it is filled; a new
 * category takes its size and details with it. With `boxAfter`, the Category box's words are
 * read right after each field and noted there (`FormLook`).
 */
async function fillFields(
  page: PageDriver,
  filled: Filled,
  fields: readonly FilledField[],
  done: FilledField[],
  boxAfter: { field: FilledField; box: string }[] | null,
): Promise<void> {
  const { payload } = filled;
  const has = (field: FilledField): boolean => fields.includes(field);
  const filledIn = async (field: FilledField): Promise<void> => {
    done.push(field);
    if (boxAfter !== null) {
      boxAfter.push({ field, box: (await categoryBox(page)).slice(0, LABEL_MAX) });
    }
  };
  if (has('description')) {
    await page.fill(LISTING_FORM.description, filled.text);
    await filledIn('description');
  }
  if (has('category')) {
    if (payload.category === null) {
      throw new Error('a listing without a category passed validation');
    }
    await pickCategory(page, payload.category);
    await filledIn('category');
  }
  if (payload.size !== null && (has('category') || has('size'))) {
    await pickSize(page, payload.size);
    await filledIn('size');
  }
  if (has('brand')) {
    filled.brand = await pickBrand(page, payload.brand, filled.fresh);
    await filledIn('brand');
  }
  if (has('condition')) {
    if (payload.condition === null) {
      throw new Error('a listing without a condition passed validation');
    }
    await pick(
      page,
      'condition',
      payload.condition.label,
      `condition "${payload.condition.label}"`,
    );
    await filledIn('condition');
  }
  if (has('category') || has('details')) {
    for (const detail of payload.details ?? []) await pickAll(page, detail.field, detail.values);
    await filledIn('details');
  }
  if (has('price')) {
    await fillPrice(page, payload.price.amountCents);
    await filledIn('price');
  }
  // Depop's own SKU field stays empty: Depop takes a SKU once only, even after the listing is
  // deleted (a relist under it is refused), so Listora finds its listings by the SKU line.
  if (has('boost')) {
    await noBoost(page);
    await filledIn('boost');
  }
}

/** Turns "Boost your listing" off when Depop drew it on. */
async function noBoost(page: PageDriver): Promise<void> {
  if (!(await page.exists(LISTING_FORM.boost))) return;
  if (await checked(page)) await page.check(LISTING_FORM.boost, false);
}

async function checked(page: PageDriver): Promise<boolean> {
  return page.exists(`${LISTING_FORM.boost}:checked`);
}

/** A text field's value as the form holds it: every line break as `\n`, as a page keeps them. */
function fieldText(value: string | null): string {
  return (value ?? '').replace(/\r\n?/g, '\n');
}

/**
 * The fields the form no longer shows as Listora filled them (ones Depop's own fill emptied or
 * took over), in the form's order: the description to the letter, each pick by what its picker
 * shows (the category in Depop's own words for it, `namesCategory`), the price as an amount,
 * and "Boost your listing" off.
 */
async function notKept(page: PageDriver, filled: Filled): Promise<FilledField[]> {
  const { payload } = filled;
  const shown = async (name: string) => (await page.value(combo(name).input))?.trim() ?? '';
  const missing: FilledField[] = [];
  if (fieldText(await page.value(LISTING_FORM.description)) !== fieldText(filled.text)) {
    missing.push('description');
  }
  if (payload.category !== null && !namesCategory(await shown('group'), payload.category)) {
    missing.push('category');
  }
  if (payload.size !== null && (await shown('variants')) !== payload.size) missing.push('size');
  // Without a brand of Listora's, one Depop filled in from the photos of a new listing is its
  // own suggestion, as a seller filling the form by hand gets it, and stays.
  if (
    filled.brand === null ||
    ((payload.brand !== null || !filled.fresh) && (await shown('brand')) !== filled.brand)
  ) {
    missing.push('brand');
  }
  if (payload.condition !== null && (await shown('condition')) !== payload.condition.label) {
    missing.push('condition');
  }
  for (const detail of payload.details ?? []) {
    const picked = await pickedValues(page, detail.field);
    if (picked.length !== detail.values.length || detail.values.some((v) => !picked.includes(v))) {
      missing.push('details');
      break;
    }
  }
  const price = (await page.value(LISTING_FORM.price))?.trim() ?? '';
  if (price === '' || Math.round(Number(price) * 100) !== payload.price.amountCents) {
    missing.push('price');
  }
  if ((await page.exists(LISTING_FORM.boost)) && (await checked(page))) missing.push('boost');
  return missing;
}

/**
 * Picks exactly these values in one of the form's multi-value pickers (colours, material),
 * leaving out any other value it had (one Depop filled in from the photos). Read on the
 * owner's session (2026-10-27): each picked value shows in the picker with its own "Remove
 * <value>" button, and its option in the menu no longer takes a click.
 */
async function pickAll(page: PageDriver, name: string, values: readonly string[]): Promise<void> {
  const box = combo(name);
  if (!(await page.exists(box.toggle))) throw changed(FORM, `has no ${name} picker`);
  for (const value of await pickedValues(page, name)) {
    if (!values.includes(value)) await page.click(box.unpick(value));
  }
  for (const value of values) {
    if ((await pickedValues(page, name)).includes(value)) continue;
    if (!(await page.exists(box.open))) await page.click(box.toggle);
    await awaitOptions(page, box.anyOption, `${name} options`);
    if (!(await page.exists(box.option(value)))) {
      throw changed(FORM, `offers no ${name} "${value}"`);
    }
    await page.click(box.option(value));
  }
  // Closed again, so the next picker opens on its own.
  if (await page.exists(box.open)) await page.click(box.toggle);
  const picked = await pickedValues(page, name);
  if (picked.length !== values.length || values.some((value) => !picked.includes(value))) {
    throw changed(
      FORM,
      `shows ${name} "${picked.join(', ')}" after picking "${values.join(', ')}"`,
    );
  }
}

/** The values a multi-value picker shows as picked. */
async function pickedValues(page: PageDriver, name: string): Promise<string[]> {
  return (await page.attributes(combo(name).picked, 'aria-label')).flatMap((label) =>
    label === null ? [] : [label.replace(/^Remove /, '').trim()],
  );
}

/**
 * The filled form, before anything is submitted: no field marked as needing a fix and no
 * message, so the submit sends a form Listora understands.
 */
async function expectComplete(page: PageDriver): Promise<void> {
  const invalid = await page.count(LISTING_FORM.invalid);
  if (invalid > 0) {
    throw changed(FORM, `marks ${String(invalid)} filled field(s) as needing a fix`);
  }
  if ((await messages(page)).length > 0) throw changed(FORM, 'shows a message before posting');
}

/**
 * Checks the form has its Post (sell) or Save (edit) button, before the step that submits it
 * starts: that step counts as one that may have changed the listing.
 */
export async function expectSubmit(page: PageDriver, button: 'post' | 'save'): Promise<void> {
  await expectElement(
    page,
    LISTING_FORM[button],
    FORM,
    `${button === 'post' ? 'Post' : 'Save'} button`,
  );
}

/** Fills only the price (a price change on the edit page). */
export async function fillPrice(page: PageDriver, cents: number): Promise<void> {
  await expectElement(page, LISTING_FORM.price, FORM, 'price field');
  await page.fill(LISTING_FORM.price, depopPriceField(cents));
}

/** A field Depop marked as needing a fix after a submit. */
export interface MarkedField {
  /** The marked element's id (`description`, `group-input`), when it has one. */
  id: string | null;
  /** The field's label ("Description", "Add a photo"), else its id. */
  name: string;
  /** Depop's own message for it, when it gave one. */
  words: string | null;
  /** The photos field: Depop marks it while it is still taking the photos. */
  photos: boolean;
  /** The field holds nothing now: one Listora filled was emptied by Depop. */
  empty: boolean;
}

export type Submitted =
  /** The form showed Depop's validation message; nothing was posted or saved. */
  | { type: 'refused'; message: string }
  /**
   * Depop marked fields as needing a fix and stayed on the form, with no message of its own
   * (2026-11-05 and -07: on a form Listora's check passed, whose same content Depop took a minute
   * later); nothing was posted or saved.
   */
  | { type: 'marked'; fields: MarkedField[] }
  /**
   * Depop took it: it opened the product's page, or its own Done page after a post, which
   * doesn't say the product's slug (`null`; the operation's check finds it by its SKU).
   */
  | { type: 'posted'; slug: string | null };

/**
 * Submits the form with its Post (sell) or Save (edit) button, and waits for Depop's answer:
 * the product's page, or the form again with Depop's message or a field marked as needing a
 * fix. Anything else (a page Listora doesn't know, or no answer in time) leaves the outcome
 * unknown, so the operation's check reads the listing back.
 */
export async function submitListing(page: PageDriver, button: 'post' | 'save'): Promise<Submitted> {
  const selector = LISTING_FORM[button];
  await expectElement(page, selector, FORM, `${button === 'post' ? 'Post' : 'Save'} button`);
  if (button === 'post' && (await page.exists(LISTING_FORM.postAnother))) {
    await page.check(LISTING_FORM.postAnother, false);
  }
  await page.click(selector);
  const end = Date.now() + ANSWER_MS;
  /** When Depop's marks were first seen, while they last. */
  let markedSince: number | null = null;
  for (;;) {
    const path = new URL(page.url()).pathname;
    const slug = slugFromPath(path);
    if (slug !== null) return { type: 'posted', slug };
    if (button === 'post' && DONE_PAGE.test(path)) {
      // Read on the owner's session (2026-10-26): after Post, Depop opens "Done - Depop" under
      // the sell page's path, with "List another item". It names the product in its path or
      // links to it, so the new listing is known at once.
      const named = DONE_PAGE.exec(path)?.[1];
      return {
        type: 'posted',
        slug:
          (named === undefined ? null : slugFromPath(`/products/${named}/`)) ??
          (await linkedProduct(page)),
      };
    }
    const shown = await messages(page);
    if (shown.length > 0) return { type: 'refused', message: shown.join(' ') };
    if ((await page.count(LISTING_FORM.invalid)) > 0) {
      markedSince ??= Date.now();
      // Marks that last, on a form that stays: Depop's answer.
      if (Date.now() - markedSince >= MARK_SETTLE_MS) {
        return { type: 'marked', fields: await markedFields(page) };
      }
    } else {
      markedSince = null;
    }
    if (Date.now() >= end) throw changed(FORM, 'showed no product and no message after the submit');
    await lookAgain(page, LOOK_EVERY_MS);
  }
}

/** The product a page links to (the Done page's link to the new listing), when it links one. */
async function linkedProduct(page: PageDriver): Promise<string | null> {
  for (const href of await page.attributes('a[href*="/products/"]', 'href')) {
    if (href === null || !URL.canParse(href, page.url())) continue;
    const slug = slugFromPath(new URL(href, page.url()).pathname);
    if (slug !== null) return slug;
  }
  return null;
}

/** The fields Depop marks as needing a fix, each with its label and Depop's own words for it. */
async function markedFields(page: PageDriver): Promise<MarkedField[]> {
  const ids = await page.attributes(LISTING_FORM.invalid, 'id');
  const labels = await page.attributes(LISTING_FORM.invalid, 'aria-label');
  const errors = await page.attributes(LISTING_FORM.invalid, 'aria-errormessage');
  const fields: MarkedField[] = [];
  for (const [index, id] of ids.entries()) {
    const error = errors[index] ?? null;
    const label = id === null ? null : await page.text(`label[for="${cssString(id)}"]`);
    const words = error === null ? null : await page.text(`[id="${cssString(error)}"]`);
    const value = id === null ? null : await page.value(`[id="${cssString(id)}"]`);
    fields.push({
      id,
      name: clean(label) ?? clean(labels[index] ?? null) ?? id ?? 'a field',
      words: clean(words),
      photos: id === 'upload-input__input' || error === LISTING_FORM.photosError,
      empty: id !== null && (value ?? '').trim() === '',
    });
  }
  return fields;
}

function clean(text: string | null): string | null {
  const trimmed = text?.replace(/\s+/g, ' ').trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

function cssString(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"');
}

/** Depop's messages on the form (its alerts with text). */
async function messages(page: PageDriver): Promise<string[]> {
  return (await page.texts(LISTING_FORM.error)).filter((text) => text !== '');
}

/**
 * Picks the category. Read on the owner's session (2026-10-26): the category picker is one
 * searchable list (`ul#group-menu`) of groups, each headed by its department and category
 * ("Men > Tops", "Women > Tops", "Kids > Tops", "Everything else > Home") and holding that
 * category's product types as options ("T-shirts"). The product type is searched for, then
 * picked in its group; a group the list doesn't have stops the step before anything is sent.
 */
async function pickCategory(page: PageDriver, path: readonly string[]): Promise<void> {
  const [department, category, type] = path;
  if (department === undefined || category === undefined || type === undefined) {
    throw new Error('a category path has a department, a category, and a product type');
  }
  const box = combo('group');
  // The edit form starts with the listing's category picked.
  if (await page.exists(LISTING_FORM.clearCategory)) await page.click(LISTING_FORM.clearCategory);
  await expectElement(page, box.input, FORM, 'category search');
  const group = `${FORM_DEPARTMENTS[department] ?? department} > ${category}`;
  // The search matches product types and categories: by the product type first, and by the
  // category when the product type's name is a common one ("Other").
  for (const search of [type, category]) {
    await page.fill(box.input, '');
    await page.type(box.input, search);
    await awaitOptions(page, box.anyOption, 'category options');
    const headers = (await page.texts(CATEGORY_GROUP_HEADERS)).map((text) =>
      text.replace(/\s+/g, ' ').trim(),
    );
    const index = headers.indexOf(group);
    if (index < 0) continue;
    const option = `${CATEGORY_GROUPS} >> nth=${String(index)} >> [role="option"]:text-is("${type.replaceAll('"', '\\"')}")`;
    if ((await page.count(option)) !== 1) {
      throw changed(FORM, `has no one "${type}" in the category group "${group}"`);
    }
    await page.click(option);
    return;
  }
  throw changed(FORM, `has no category group "${group}"`);
}

/**
 * Whether the Category box's words name this category (department, category, product type, as
 * the form names them). Depop words a picked category as its product type, after its
 * department since at least 2026-12-18: on its own form a pick of Jeans in the group "Women >
 * Bottoms" read "Women > Jeans" from the moment after the click, through every later pick. On
 * 2026-10-27 (the 18 recorded forms) the same box read the product type alone ("Jeans"), which
 * is what the read-back compared it with: from the change on it called every picked category
 * changed, so every post ended as "Depop kept changing the category" (a seller's 22 stopped
 * posts of 2026-12-16 and -17, and her 5 of 2026-12-18), with the form holding Listora's
 * category the whole time.
 *
 * So the words name the category when they end with its product type and what stands before
 * it, if anything, is its own department, its own category, or both in that order. Another
 * department's product type of the same name ("Men > Jeans", one Depop's own fill may set) is
 * another category.
 */
export function namesCategory(words: string, path: readonly string[]): boolean {
  const [department, category, type] = path;
  if (department === undefined || category === undefined || type === undefined) return false;
  const parts = words.split('>').map((part) => part.replace(/\s+/g, ' ').trim());
  if (parts.at(-1) !== type) return false;
  const own = [FORM_DEPARTMENTS[department] ?? department, category];
  let from = 0;
  for (const part of parts.slice(0, -1)) {
    const at = own.indexOf(part, from);
    if (at < 0) return false;
    from = at + 1;
  }
  return true;
}

/** The category picker's groups and their headers ("Men > Tops"), in the same order. */
const CATEGORY_GROUPS = 'ul#group-menu > div';
const CATEGORY_GROUP_HEADERS = 'ul#group-menu > div > div:first-child p';
/** Everything the category menu holds: its groups, or its one line `NO_OPTION`. */
const CATEGORY_MENU_ENTRIES = 'ul#group-menu > *';
/** What the category menu says before anything was searched in its box. */
const NO_OPTION = 'No option';
/** The options the category menu marks as picked. */
const CATEGORY_PICKED = 'ul#group-menu [role="option"][aria-selected="true"]';
/** Listora's department names as the category picker heads its groups. */
const FORM_DEPARTMENTS: Readonly<Record<string, string>> = {
  Menswear: 'Men',
  Womenswear: 'Women',
  Kidswear: 'Kids',
};

/** Whether `selector` is on the page within `ms` (a part Depop's scripts draw). */
async function appears(
  page: PageDriver,
  selector: string,
  ms: number,
  everyMs = 500,
): Promise<boolean> {
  const end = Date.now() + ms;
  for (;;) {
    if (await page.exists(selector)) return true;
    if (Date.now() >= end) return false;
    await lookAgain(page, everyMs);
  }
}

/** How long an open picker gets to show its options (the brand search asks Depop for them). */
const OPTIONS_MS = 10_000;

/**
 * Waits for an open picker's options, and throws `PageChangedError` naming them when they
 * don't come in `OPTIONS_MS`. Never the step's whole time (108 of its 120 seconds): a picker
 * the form redrew under Listora's pick shows none, which may be what the one stopped post
 * whose fill ran 148.8 seconds met, where the others took 22 to 32 (2026-12-16). The fill is
 * made again instead (`keepFilled`).
 */
async function awaitOptions(page: PageDriver, selector: string, what: string): Promise<void> {
  if (!(await appears(page, selector, OPTIONS_MS, LOOK_EVERY_MS))) {
    throw changed(FORM, `has no ${what} (${selector})`);
  }
}

/** Opens one of the form's comboboxes and picks the option with exactly this text. */
async function pick(page: PageDriver, name: string, text: string, what: string): Promise<void> {
  const box = combo(name);
  await expectElement(page, box.toggle, FORM, `${what} picker`);
  if (!(await page.exists(box.open))) await page.click(box.toggle);
  await awaitOptions(page, box.anyOption, `${what} options`);
  await expectElement(page, box.option(text), FORM, `${what} "${text}"`);
  await page.click(box.option(text));
}

/** How long Depop takes to draw the size picker once a category is picked. */
const SIZE_PICKER_MS = 10_000;

async function pickSize(page: PageDriver, size: string): Promise<void> {
  const box = combo('variants');
  // Depop draws the size picker for the category just picked, a moment after the pick (on the
  // phone once, after Listora had already looked, 2026-10-27).
  if (!(await appears(page, box.toggle, SIZE_PICKER_MS))) {
    throw changed(FORM, `has no size picker (${box.toggle})`);
  }
  if (!(await page.exists(box.open))) await page.click(box.toggle);
  await awaitOptions(page, box.anyOption, 'size options');
  const offered = (await page.texts(box.anyOption)).map((option) => option.trim());
  const label = offered.includes(size)
    ? size
    : offered.find((option) => sizeOptionMatches(option, size));
  if (label === undefined) throw changed(FORM, `offers no size "${size}" for this category`);
  await page.click(box.option(label));
}

/**
 * What Depop's brand list calls no brand (its web API's `unbranded`, which Listora's reads of a
 * listing already take as none). The form asks for a brand: on Depop's own sell form on
 * 2026-12-19 a Post with an empty brand box was answered by marking that box, twice, and
 * nothing was posted.
 */
export const NO_BRAND = 'Other';

/**
 * Picks the brand; the brand the form then shows for Listora's (`''` when it shows Depop's own
 * from the photos, or none). The form takes only brands from Depop's list and asks for one: so
 * Listora's own where the list has it; else, on a new listing (`fresh`), the one Depop filled
 * in from the photos, which also stays when Listora has no brand at all, as it does for a
 * seller filling the form by hand; and where the box would stay empty, Depop's own `NO_BRAND`.
 */
async function pickBrand(page: PageDriver, brand: string | null, fresh: boolean): Promise<string> {
  const box = combo('brand');
  const held = await page.exists(LISTING_FORM.clearBrand);
  if (brand === null && fresh && held) {
    await expectElement(page, box.input, FORM, 'brand search');
    return '';
  }
  const depops = fresh && held ? ((await page.value(box.input))?.trim() ?? '') : '';
  // The brand the form holds is cleared, so the listing's own is the one kept.
  if (held) await page.click(LISTING_FORM.clearBrand);
  await expectElement(page, box.input, FORM, 'brand search');
  const picked = brand === null ? '' : await searchBrand(page, brand);
  if (picked !== '') return picked;
  // Depop's list has none for Listora's: its own from the photos goes back in.
  const own = depops === '' ? '' : await searchBrand(page, depops);
  return own === '' ? searchBrand(page, NO_BRAND, 'exact') : own;
}

/**
 * Searches Depop's brand list and picks the exact brand, or leaves the brand empty (`''`).
 * `exact`: never a brand listed under a longer name (for `NO_BRAND`, whose name other brands
 * start with).
 */
async function searchBrand(page: PageDriver, brand: string, match?: 'exact'): Promise<string> {
  const box = combo('brand');
  await page.type(box.input, brand);
  await awaitOptions(page, box.anyOption, 'brand suggestions');
  const suggestions = (await page.texts(box.anyOption)).map((suggestion) => suggestion.trim());
  const own = brand.toLowerCase();
  // The brand itself, ignoring case; else the one brand Depop lists under its longer name
  // ("PSD Underwear" for PSD).
  const longer =
    match === 'exact'
      ? []
      : suggestions.filter((suggestion) => suggestion.toLowerCase().startsWith(`${own} `));
  const picked =
    suggestions.find((suggestion) => suggestion.toLowerCase() === own) ??
    (longer.length === 1 ? longer[0] : undefined);
  // Without one the listing goes without a brand: the form takes only its own.
  if (picked === undefined) {
    await page.fill(box.input, '');
    return '';
  }
  await page.click(box.option(picked));
  return picked;
}
