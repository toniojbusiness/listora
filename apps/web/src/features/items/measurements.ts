// An item's measurements as its page lists them under its size, the same as on the iPad
// (apps/ios/Packages/Core/Sources/Core/Measurements/ItemMeasurement.swift): each by its name in
// words with its value as a listing writes it, in the order a buyer reads them for the item's
// category. Nothing here changes a measurement; they are the seller's, set on the iPad.
import type { components } from '@listora/api-contract/types';

type Measurement = components['schemas']['Measurement'];

/** The measurements the iPad's review asks for, by their name in the item's `measurements`. */
const KINDS = ['pit_to_pit', 'length', 'waist', 'inseam', 'rise'] as const;
type Kind = (typeof KINDS)[number];

const TITLES: Readonly<Record<Kind, string>> = {
  pit_to_pit: 'Pit to pit',
  length: 'Length',
  waist: 'Waist',
  inseam: 'Inseam',
  rise: 'Rise',
};

const TOP: readonly Kind[] = ['pit_to_pit', 'length'];
const BOTTOM: readonly Kind[] = ['waist', 'inseam', 'rise', 'length'];
const WHOLE: readonly Kind[] = ['pit_to_pit', 'waist', 'inseam', 'rise', 'length'];

interface Fitting {
  readonly kinds: readonly Kind[];
  readonly subcategories?: Readonly<Record<string, readonly Kind[] | undefined>>;
}

/** Each clothing category's measurements, and its subcategories that differ. */
const BY_CATEGORY: Readonly<Record<string, Fitting | undefined>> = {
  tops: { kinds: TOP },
  outerwear: { kinds: TOP },
  bottoms: { kinds: BOTTOM, subcategories: { skirts: ['waist', 'length'] } },
  dresses: {
    kinds: ['pit_to_pit', 'waist', 'length'],
    subcategories: { jumpsuits_rompers: WHOLE },
  },
  activewear: {
    kinds: WHOLE,
    subcategories: { tops: TOP, bottoms: BOTTOM, sports_bras: ['pit_to_pit'] },
  },
  swimwear: {
    kinds: [],
    subcategories: { swim_trunks: ['waist', 'inseam', 'length'], cover_ups: TOP },
  },
  sleep_lounge: { kinds: WHOLE },
  suits_sets: { kinds: WHOLE },
};

function own<T>(record: Readonly<Record<string, T | undefined>>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

function isKind(name: string): name is Kind {
  return (KINDS as readonly string[]).includes(name);
}

/**
 * The measurements that fit an item of `category` (a path such as `clothing/bottoms/jeans`), in
 * the order a buyer reads them; none for what is not clothing and while the category is unknown.
 */
function fitting(category: string | undefined): readonly Kind[] {
  const [root, group, subcategory] = category?.split('/') ?? [];
  if (root !== 'clothing' || group === undefined) return [];
  const fit = own(BY_CATEGORY, group);
  if (fit === undefined) return [];
  if (subcategory === undefined || fit.subcategories === undefined) return fit.kinds;
  return own(fit.subcategories, subcategory) ?? fit.kinds;
}

/** "Pit to pit"; the name in words for a measurement the iPad does not ask for. */
export function measurementTitle(name: string): string {
  if (isKind(name)) return TITLES[name];
  const words = name.replaceAll('_', ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** `21"`, `27.5"`, `53 cm`: at most two decimals, no trailing zeros, the unit as listings write it. */
export function measurementValue({ value, unit }: Pick<Measurement, 'value' | 'unit'>): string {
  const number = String(Math.round(value * 100) / 100);
  return unit === 'cm' ? `${number} cm` : `${number}"`;
}

/**
 * `measurements` in the order a buyer reads them for an item of `category`: the ones that fit
 * it, then the iPad's other kinds, then any other, each group in the order it was saved.
 */
export function orderedMeasurements(
  measurements: readonly Measurement[] | undefined,
  category: string | undefined,
): readonly Measurement[] {
  const fit = fitting(category);
  const order: readonly string[] = [...fit, ...KINDS.filter((kind) => !fit.includes(kind))];
  const place = (name: string) => (order.includes(name) ? order.indexOf(name) : order.length);
  return (measurements ?? [])
    .map((measurement, saved) => ({ measurement, saved }))
    .sort((a, b) => place(a.measurement.name) - place(b.measurement.name) || a.saved - b.saved)
    .map(({ measurement }) => measurement);
}
