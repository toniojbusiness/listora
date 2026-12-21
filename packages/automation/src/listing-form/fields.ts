/**
 * A shop's listing form as Listora fills it (docs/features/failed-posts.md): each field in the
 * form's own order, under the form's own name, with the value the scripts give it. The values
 * come from the same payload the scripts fill (`buildDepopAutomationPayload`,
 * `buildPoshmarkPayload`), so what a seller checks after a listing did not go through is what
 * the shop was given, never a second reading of the item.
 *
 * Each field says whose it is to change (`owner`): the item's (every shop's listing follows it),
 * this listing's own words for the shop, or the item's photos; and which fields of Listora's
 * own check (`ValidationIssue.field`) are about it, so a refusal can be shown on the field it
 * names.
 */
import type { Marketplace } from '@listora/db';
import { photosInOrder, type ListingContent } from '@listora/marketplaces';
import { assertNever } from '@listora/shared';

import {
  buildDepopAutomationPayload,
  depopListingText,
  depopPriceField,
} from '../depop/payload.ts';
import { buildPoshmarkPayload } from '../poshmark/payload.ts';

/** `detail` is one of a form's smaller pickers (Depop's body fit, length, style): its label says which. */
export type ListingFormFieldKey =
  | 'photos'
  | 'title'
  | 'description'
  | 'category'
  | 'size'
  | 'brand'
  | 'condition'
  | 'colors'
  | 'material'
  | 'detail'
  | 'original_price'
  | 'price';

/** Whose a field is to change. */
export type ListingFormFieldOwner = 'item' | 'listing' | 'photos';

export interface ListingFormField {
  key: ListingFormFieldKey;
  /** The field as the shop's form names it ("Category", "Colours"). */
  label: string;
  /** What the form gets, as it shows it; `null` when Listora fills nothing there. */
  value: string | null;
  /** The photos in posting order, the cover first; only on the `photos` field. */
  photos?: { photoId: string; url: string }[];
  owner: ListingFormFieldOwner;
  /** The fields Listora's own check names (`item.sizeLabel`) that are this one. */
  issuePaths: string[];
}

/**
 * The listing's form on `marketplace`, filled from `content`. `reference` is the code the
 * scripts write into a Depop listing's text (the listing's `external_sku`, else its id).
 */
export function listingFormFields(
  marketplace: Marketplace,
  content: ListingContent,
  reference: string,
): ListingFormField[] {
  switch (marketplace) {
    case 'depop':
      return depopFields(content, reference);
    case 'poshmark':
      return poshmarkFields(content);
    case 'ebay':
    case 'mercari':
    case 'vinted':
      // The fields every shop's form takes, as Listora holds them.
      return plainFields(content);
    default:
      return assertNever(marketplace, 'marketplace');
  }
}

function photosField(content: ListingContent): ListingFormField {
  const photos = photosInOrder(content.item).map(({ photoId, url }) => ({ photoId, url }));
  return {
    key: 'photos',
    label: 'Photos',
    value:
      photos.length === 0
        ? null
        : photos.length === 1
          ? '1 photo'
          : `${String(photos.length)} photos`,
    photos,
    owner: 'photos',
    issuePaths: ['item.photos'],
  };
}

const text = (value: string | null | undefined): string | null => {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
};

const listed = (values: readonly string[]): string | null =>
  values.length === 0 ? null : values.join(', ');

/** `$45.00`. */
function dollarsAndCents(cents: number): string {
  return `$${depopPriceField(cents)}`;
}

/** The labels of Depop's smaller pickers, by the picker's id (depop/attributes.ts). */
const DEPOP_DETAIL_LABELS: Readonly<Record<string, string>> = {
  'attributes.body-fit': 'Body fit',
  'attributes.dress-length': 'Length',
  'attributes.dress-type': 'Type',
  'attributes.bottom-style': 'Fit',
  'attributes.bottom-fit': 'Type',
  style: 'Style',
};

/**
 * Depop's sell form, in the order the script fills it (depop/pages/listing-form.ts): the
 * photos, the description (the whole listing text: Depop listings have no title), the category,
 * size, brand, condition, colours and material, its smaller pickers, and the price.
 */
function depopFields(content: ListingContent, reference: string): ListingFormField[] {
  const payload = buildDepopAutomationPayload(content.item, content.variant);
  const details = payload.details ?? [];
  const picked = (field: string) => details.find((pick) => pick.field === field)?.values ?? [];
  const fields: ListingFormField[] = [
    photosField(content),
    {
      key: 'description',
      label: 'Description',
      value: text(payload.description) === null ? null : depopListingText(payload, reference),
      owner: 'listing',
      issuePaths: ['variant.description', 'variant.hashtags'],
    },
    {
      key: 'category',
      label: 'Category',
      value: payload.category === null ? null : payload.category.join(' > '),
      owner: 'listing',
      issuePaths: ['variant.categoryRef'],
    },
  ];
  if (payload.sized) {
    fields.push({
      key: 'size',
      label: 'Size',
      value: payload.size,
      owner: 'item',
      issuePaths: ['item.sizeLabel'],
    });
  }
  fields.push(
    {
      key: 'brand',
      label: 'Brand',
      value: payload.brand,
      owner: 'item',
      issuePaths: ['item.brand'],
    },
    {
      key: 'condition',
      label: 'Condition',
      value: payload.condition?.label ?? null,
      owner: 'item',
      issuePaths: ['item.condition'],
    },
    {
      key: 'colors',
      label: 'Colours',
      value: listed(picked('colour')),
      owner: 'item',
      issuePaths: ['item.colors'],
    },
  );
  const material = picked('attributes.material');
  if (material.length > 0) {
    fields.push({
      key: 'material',
      label: 'Material',
      value: listed(material),
      owner: 'item',
      issuePaths: ['item.materials'],
    });
  }
  for (const pick of details) {
    const label = DEPOP_DETAIL_LABELS[pick.field];
    if (label === undefined) continue;
    // Read from the listing's own name and hashtags, so they change with those.
    fields.push({
      key: 'detail',
      label,
      value: listed(pick.values),
      owner: 'listing',
      issuePaths: [],
    });
  }
  fields.push({
    key: 'price',
    label: 'Price',
    value: dollarsAndCents(payload.price.amountCents),
    owner: 'listing',
    issuePaths: ['variant.price'],
  });
  return fields;
}

/**
 * Poshmark's listing form, top to bottom (poshmark/pages/listing-form.ts): the photos, title,
 * description, category, size, condition, brand, colours, what it cost new, and the price, which
 * Poshmark takes in whole dollars.
 */
function poshmarkFields(content: ListingContent): ListingFormField[] {
  const payload = buildPoshmarkPayload(content.item, content.variant);
  const { catalog } = payload;
  const wholeDollars = (cents: number) =>
    cents % 100 === 0 ? `$${String(cents / 100)}` : dollarsAndCents(cents);
  return [
    photosField(content),
    {
      key: 'title',
      label: 'Title',
      value: text(payload.title),
      owner: 'listing',
      issuePaths: ['variant.title'],
    },
    {
      key: 'description',
      label: 'Description',
      value: text(payload.description),
      owner: 'listing',
      issuePaths: ['variant.description'],
    },
    {
      key: 'category',
      label: 'Category',
      value:
        catalog === null
          ? null
          : [
              catalog.department,
              catalog.category,
              ...(catalog.subcategory === null ? [] : [catalog.subcategory]),
            ].join(' > '),
      owner: 'listing',
      issuePaths: ['variant.categoryRef'],
    },
    {
      key: 'size',
      label: 'Size',
      value: payload.size?.chosen ?? null,
      owner: 'item',
      issuePaths: ['item.sizeLabel'],
    },
    {
      key: 'condition',
      label: 'Condition',
      value: payload.condition?.label ?? null,
      owner: 'item',
      issuePaths: ['item.condition'],
    },
    {
      key: 'brand',
      label: 'Brand',
      value: text(payload.brand),
      owner: 'item',
      issuePaths: ['item.brand'],
    },
    {
      key: 'colors',
      label: 'Colors',
      value: listed(payload.colors),
      owner: 'item',
      issuePaths: ['item.colors'],
    },
    {
      key: 'original_price',
      label: 'Original price',
      value:
        payload.originalPrice === null ? null : wholeDollars(payload.originalPrice.amountCents),
      owner: 'listing',
      issuePaths: [],
    },
    {
      key: 'price',
      label: 'Listing price',
      value: wholeDollars(payload.price.amountCents),
      owner: 'listing',
      issuePaths: ['variant.price'],
    },
  ];
}

function plainFields(content: ListingContent): ListingFormField[] {
  const { item, variant } = content;
  return [
    photosField(content),
    {
      key: 'title',
      label: 'Title',
      value: text(variant.title),
      owner: 'listing',
      issuePaths: ['variant.title'],
    },
    {
      key: 'description',
      label: 'Description',
      value: text(variant.description),
      owner: 'listing',
      issuePaths: ['variant.description'],
    },
    {
      key: 'size',
      label: 'Size',
      value: text(item.sizeLabel),
      owner: 'item',
      issuePaths: ['item.sizeLabel'],
    },
    {
      key: 'brand',
      label: 'Brand',
      value: text(item.brand),
      owner: 'item',
      issuePaths: ['item.brand'],
    },
    {
      key: 'price',
      label: 'Price',
      value: dollarsAndCents(variant.price.amountCents),
      owner: 'listing',
      issuePaths: ['variant.price'],
    },
  ];
}
