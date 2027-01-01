/**
 * The contract's `UserTask`: what the user does by hand on a marketplace, worded for the task
 * inbox. The copy-assist comes from the task's payload, which the assisted adapter wrote when
 * the step became the user's (title, description, price, photos in posting order); photos are
 * served as the contract's `Photo`, with the URLs they have now.
 */
import type {
  CopyField,
  Offer,
  Photo,
  UserTask,
  UserTaskItem,
  UserTaskSaleEmail,
  UserTaskStatus,
} from '@listora/api-contract';
import type {
  CodeLineTaskPayload,
  DbExecutor,
  Marketplace,
  OperationKind,
  UserTaskStatus as TaskStatus,
} from '@listora/db';
import { codeLineTaskOf, MARKETPLACES } from '@listora/db';
import { emailSaleOfTask, type EmailSaleTaskPayload } from '@listora/email-sales';
import { MARKETPLACE_NAMES } from '@listora/marketplaces';
import { stillForSaleOf, type SkuCheck, type StillForSalePayload } from '@listora/operations';
import { isTimeZone } from '@listora/shared';
import { loadSummarySettings } from '@listora/today';

import { offerViews } from '../offers/views.ts';
import { photoFromRow, type PhotoRow, type PublicUrls } from '../photos/mapping.ts';
import type { Tenant } from '../tenancy.ts';
import { coverPhotoRows, itemSummaryRows, photoRowsById, type TaskRow } from './repository.ts';

/** The contract's task statuses and the database's: a confirmed task is `done` in the table. */
export const STATUS_TO_DB = {
  open: 'open',
  completed: 'done',
  dismissed: 'dismissed',
} as const satisfies Record<UserTaskStatus, TaskStatus>;

const STATUS_FROM_DB = {
  open: 'open',
  done: 'completed',
  dismissed: 'dismissed',
} as const satisfies Record<TaskStatus, UserTaskStatus>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** What an assisted step's payload holds (`AssistedAdapter` in @listora/marketplaces). */
interface CopyAssistPayload {
  title?: string;
  description?: string;
  price?: { amountCents: number; currency: string };
  photos?: { photoId: string; url: string }[];
}

/** The task views of rows, loading the photos they show in two queries. */
export async function taskViews(
  db: DbExecutor,
  tenant: Tenant,
  rows: readonly TaskRow[],
  urls: PublicUrls,
  now: Date = new Date(),
): Promise<UserTask[]> {
  const copyAssists = rows.map((row) => copyAssistOf(row));
  const photoIds = copyAssists.flatMap((copy) =>
    (copy?.photos ?? []).map(({ photoId }) => photoId).filter((id) => UUID.test(id)),
  );
  const emails = rows.map((row) => emailOf(row));
  const candidateIds = emails.flatMap((email) => email?.emailSale.candidateItemIds ?? []);
  const itemIds = [
    ...new Set([
      ...rows.flatMap((row) => (row.item_id === null ? [] : [row.item_id])),
      ...candidateIds,
    ]),
  ];
  const offerIds = rows.flatMap((row) => (row.offer_id === null ? [] : [row.offer_id]));
  const [photos, covers, candidates, offers] = await Promise.all([
    photoRowsById(db, tenant, [...new Set(photoIds)]),
    coverPhotoRows(db, tenant, itemIds),
    itemSummaryRows(db, tenant, [...new Set(candidateIds)]),
    offerViews(db, tenant, offerIds, now),
  ]);
  // A task that names the day a garment sold says it on the seller's own calendar.
  const namesADay = rows.some((row) => typeof stillForSaleOf(row.payload)?.soldAt === 'string');
  const zone = namesADay ? (await loadSummarySettings(db, tenant.accountId)).timeZone : null;
  const timeZone = zone !== null && isTimeZone(zone) ? zone : 'UTC';
  const photoById = new Map(photos.map((photo) => [photo.id, photo]));
  const coverByItem = new Map(covers.map((photo) => [photo.item_id, photo]));
  const itemById = new Map(candidates.map((item) => [item.id, item]));
  return rows.map((row, index) =>
    taskView(
      row,
      copyAssists[index],
      emails[index],
      row.offer_id === null ? undefined : offers.get(row.offer_id),
      { photoById, coverByItem, itemById, urls, timeZone },
    ),
  );
}

interface PhotoLookup {
  /** The seller's time zone, for a day a task names. */
  timeZone: string;
  photoById: Map<string, PhotoRow>;
  coverByItem: Map<string, PhotoRow>;
  /** A sale email's candidate items. */
  itemById: Map<
    string,
    { id: string; sku: string; client_code: string | null; title: string | null }
  >;
  urls: PublicUrls;
}

/** The sale email a confirm or review task was made from, if it was. */
function emailOf(row: TaskRow): EmailSaleTaskPayload | undefined {
  return row.kind === 'confirm_sale' || row.kind === 'review_match'
    ? emailSaleOfTask(row.payload)
    : undefined;
}

function taskView(
  row: TaskRow,
  copy: CopyAssistPayload | undefined,
  email: EmailSaleTaskPayload | undefined,
  offer: Offer | undefined,
  photos: PhotoLookup,
): UserTask {
  const marketplace =
    marketplaceOf(row) ?? MARKETPLACES.find((known) => known === offer?.marketplace) ?? undefined;
  const cover = row.item_id === null ? undefined : photos.coverByItem.get(row.item_id);
  const { title, instructions } =
    email !== undefined
      ? emailWording(row, email)
      : offer !== undefined
        ? offerWording(offer)
        : wording(row, photos.timeZone);
  const copyAssist = copy === undefined ? undefined : copyAssistView(copy, photos);
  return {
    id: row.id,
    kind: row.kind,
    status: STATUS_FROM_DB[row.status],
    urgency: row.urgency === 'urgent' ? 'urgent' : 'normal',
    title,
    instructions,
    ...(marketplace === undefined ? {} : { marketplace }),
    ...(row.item_id === null ? {} : { itemId: row.item_id }),
    ...(row.item_id === null || row.item_sku === null
      ? {}
      : {
          item: {
            id: row.item_id,
            sku: row.item_sku,
            ...(row.item_client_code === null ? {} : { clientCode: row.item_client_code }),
            ...(row.item_title === null ? {} : { title: row.item_title }),
            ...(cover === undefined ? {} : { coverPhoto: photoFromRow(cover, photos.urls) }),
          },
        }),
    ...(row.listing_id === null ? {} : { listingId: row.listing_id }),
    ...(row.operation_id === null ? {} : { operationId: row.operation_id }),
    ...(row.sale_id === null ? {} : { saleId: row.sale_id }),
    ...(row.deep_link === null ? {} : { deepLink: row.deep_link }),
    ...(copyAssist === undefined ? {} : { copyAssist }),
    ...(email === undefined ? {} : { saleEmail: saleEmailView(email, photos) }),
    ...(offer === undefined ? {} : { offer }),
    createdAt: row.created_at.toISOString(),
    ...(row.completed_at === null ? {} : { completedAt: row.completed_at.toISOString() }),
  };
}

function payloadObject(row: TaskRow): Record<string, unknown> {
  const payload = row.payload;
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload) ? payload : {};
}

/** The listing's marketplace, or for a task without a listing the one its payload names. */
function marketplaceOf(row: TaskRow): Marketplace | null {
  if (row.marketplace !== null) return row.marketplace;
  const named = payloadObject(row)['marketplace'];
  return MARKETPLACES.find((marketplace) => marketplace === named) ?? null;
}

function copyAssistOf(row: TaskRow): CopyAssistPayload | undefined {
  const copy = payloadObject(row)['copyAssist'];
  if (typeof copy !== 'object' || copy === null || Array.isArray(copy)) return undefined;
  return copy;
}

/**
 * One-tap copy fields in the order the marketplace's form asks for them, and the photos in
 * posting order. A photo deleted since the task was made is left out.
 */
function copyAssistView(copy: CopyAssistPayload, photos: PhotoLookup): UserTask['copyAssist'] {
  const fields: CopyField[] = [];
  if (copy.title !== undefined) fields.push({ label: 'Title', value: copy.title });
  if (copy.description !== undefined && copy.description !== '') {
    fields.push({ label: 'Description', value: copy.description });
  }
  if (copy.price !== undefined) fields.push({ label: 'Price', value: amount(copy.price) });
  const ordered: Photo[] = (copy.photos ?? []).flatMap(({ photoId }) => {
    const row = photos.photoById.get(photoId);
    return row?.status === 'ready' ? [photoFromRow(row, photos.urls)] : [];
  });
  return { fields, photos: ordered };
}

/** "39.00": what the user types into a marketplace's price field (USD only for now). */
function amount(price: { amountCents: number }): string {
  const cents = Math.abs(price.amountCents);
  return `${String(Math.floor(cents / 100))}.${String(cents % 100).padStart(2, '0')}`;
}

/** The task's title and instructions, by its kind and the step it finishes. */
function wording(row: TaskRow, timeZone: string): { title: string; instructions: string } {
  const marketplace = marketplaceOf(row);
  const name = marketplace === null ? 'the shop' : MARKETPLACE_NAMES[marketplace];
  const still = row.operation_id === null ? stillForSaleOf(row.payload) : undefined;
  if (row.kind === 'delist_manually' && still !== undefined) {
    return stillForSaleWording(still, name, timeZone);
  }
  const line = row.operation_id === null ? codeLineTaskOf(row.payload) : undefined;
  if (row.kind === 'edit_manually' && line !== undefined) return codeLineWording(line, name);
  switch (row.kind) {
    case 'list_manually':
      return listWording(row.operation_kind, name);
    case 'edit_manually':
      return row.operation_kind === 'price'
        ? {
            title: `Change the price on ${name}`,
            instructions: `Open the listing in the ${name} app, set the new price, and save it. Then tap Done.`,
          }
        : {
            title: `Update the listing on ${name}`,
            instructions: `Open the listing in the ${name} app, paste in the new details, and save it. Then tap Done.`,
          };
    case 'delist_manually':
      return {
        title: delistTitle(row.sold_on, name),
        instructions:
          row.sold_on === null
            ? `Listora can't end this listing for you. Open it in the ${name} app and delete it or mark it sold there. Then tap Done.`
            : `It sold on ${MARKETPLACE_NAMES[row.sold_on]}, so it has to come off ${name} before it sells twice. Open the listing in the ${name} app and delete it or mark it sold there. Then tap Done.`,
      };
    case 'confirm_sale':
      return {
        title: `Confirm a sale on ${name}`,
        instructions: 'Check that the sale is right, then confirm it.',
      };
    case 'reconnect':
      return {
        title: `Link ${name} again`,
        instructions: `Listora is signed out of ${name}, so it can't check your sales or update your listings there. Open Marketplaces in Settings and link ${name} again. Then tap Done.`,
      };
    case 'resolve_double_sale': {
      // The auto-delist orchestrator wrote the marketplace's own cancel steps (orderCancelGuide).
      const payload = payloadObject(row);
      const title =
        typeof payload['title'] === 'string'
          ? payload['title']
          : `Sold twice - cancel the ${name} order`;
      const steps = Array.isArray(payload['steps'])
        ? payload['steps'].filter((step): step is string => typeof step === 'string')
        : [];
      return {
        title,
        instructions: [
          `This item sold twice. Cancel the second order on ${name}, then tap Done.`,
          ...steps.map((step, index) => `${String(index + 1)}. ${step}`),
        ].join('\n'),
      };
    }
    case 'answer_offer':
      // An offer's task without its offer (the offer was deleted with its connection).
      return {
        title: `An offer on ${name}`,
        instructions: `Open ${name} to see the offer.`,
      };
    case 'review_match':
      return {
        title: `Check a ${name} listing`,
        instructions:
          'Listora found a listing that may be one of your items. Check whether it matches.',
      };
    default:
      return {
        title: `Something to do on ${name}`,
        instructions: 'Update the Listora app to finish this task.',
      };
  }
}

/**
 * A listing whose description on its shop still shows the code its item had before
 * (docs/features/clients.md, "When an item's code changes"): which shop, which code it shows,
 * which code the item has now, and what to change. Listora changes nothing on the shop; the
 * task closes by itself once Listora reads the listing and the old code is gone from it.
 */
function codeLineWording(
  line: CodeLineTaskPayload,
  name: string,
): { title: string; instructions: string } {
  const change =
    line.code === null
      ? `This item has no code now. Open the listing in the ${name} app and take ${line.shows} out of the description.`
      : `This item's code is ${line.code} now. Open the listing in the ${name} app and change ${line.shows} to ${line.code} in the description.`;
  return {
    title: `Change the code on ${name}`,
    instructions:
      `The description of this ${name} listing still shows the code ${line.shows}. ${change} ` +
      `Until then ${line.shows} is not given to another item. Listora changes nothing on ${name}, ` +
      'and this task closes by itself once the description shows the change.',
  };
}

/**
 * A listing still for sale while the same garment, as far as Listora knows, sold on another
 * shop (docs/features/shop-removal.md): where it is for sale, where and when the garment sold,
 * and what each of the app's two buttons does. Nothing changes until she taps.
 */
function stillForSaleWording(
  still: StillForSalePayload,
  name: string,
  timeZone: string,
): { title: string; instructions: string } {
  const where = still.soldOn === null ? '' : ` on ${MARKETPLACE_NAMES[still.soldOn]}`;
  const when =
    still.soldAt === null
      ? ''
      : ` on ${new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', timeZone }).format(new Date(still.soldAt))}`;
  return {
    title: `Still for sale on ${name}: end the listing?`,
    instructions:
      `This listing is still for sale on ${name}. Listora has the same garment as sold${where}${when}. ${whyAsked(still.sku)}` +
      `If it is the same garment, tap Done: Listora ends the listing on ${name}, and does nothing more if you ended it already. ` +
      `If it is another garment, tap Dismiss task: the listing stays for sale. Nothing changes until you tap.`,
  };
}

/**
 * After a sale, why Listora asks instead of ending the listing itself: the codes of the two
 * listings do not prove that they are one garment. Nothing to say for a task asked for another
 * reason.
 */
function whyAsked(sku: SkuCheck | undefined): string {
  if (sku === undefined) return '';
  const { sold, listed, duplicate } = sku;
  switch (sku.result) {
    case 'match':
      return '';
    case 'duplicated':
      return `Another of your items has the code ${duplicate ?? listed ?? ''} too, so Listora asks you first. `;
    case 'own_codes':
    case 'different':
      return `This listing has the code ${listed ?? ''} and the one that sold has ${sold ?? ''}, so Listora asks you first. `;
    case 'missing':
      return listed === null
        ? 'This listing shows no code, so Listora asks you first. '
        : 'The listing that sold shows no code, so Listora asks you first. ';
  }
}

function saleEmailView(email: EmailSaleTaskPayload, photos: PhotoLookup): UserTaskSaleEmail {
  const { emailSale } = email;
  const candidates: UserTaskItem[] = emailSale.candidateItemIds.flatMap((id) => {
    const item = photos.itemById.get(id);
    if (item === undefined) return [];
    const cover = photos.coverByItem.get(id);
    return [
      {
        id,
        sku: item.sku,
        ...(item.client_code === null ? {} : { clientCode: item.client_code }),
        ...(item.title === null ? {} : { title: item.title }),
        ...(cover === undefined ? {} : { coverPhoto: photoFromRow(cover, photos.urls) }),
      },
    ];
  });
  return {
    reason: emailSale.reason,
    receivedAt: emailSale.receivedAt,
    excerpt: emailSale.excerpt,
    ...(emailSale.title === null ? {} : { title: emailSale.title }),
    ...(emailSale.priceCents === null
      ? {}
      : { salePrice: { amountCents: emailSale.priceCents, currency: 'USD' } }),
    soldAt: emailSale.soldAt,
    ...(emailSale.orderNumber === null ? {} : { orderNumber: emailSale.orderNumber }),
    candidates,
  };
}

/** A sale email's task: what the email said, and what the user's answer does. */
function emailWording(
  row: TaskRow,
  email: EmailSaleTaskPayload,
): { title: string; instructions: string } {
  const name = MARKETPLACE_NAMES[email.marketplace];
  const { emailSale } = email;
  const what = emailSale.title ?? 'an item';
  const price =
    emailSale.priceCents === null ? '' : ` for $${amount({ amountCents: emailSale.priceCents })}`;
  if (row.kind === 'confirm_sale') {
    return {
      title: `Did this sell on ${name}?`,
      instructions: `An email from ${name} says ${what} sold${price}. If that's right, tap Confirm: Listora records the sale and ends its listings on your other shops. If it didn't sell, tap Dismiss task.`,
    };
  }
  return emailSale.reason === 'unknown_format'
    ? {
        title: `Which item sold on ${name}?`,
        instructions: `Listora got a sale email from ${name} that it couldn't read. Check the ${name} app. If one of your items sold, open that item in Listora and tap Mark as sold, so Listora ends its listings on your other shops. Then tap Done.`,
      }
    : {
        title: `Which item sold on ${name}?`,
        instructions: `An email from ${name} says ${what} sold${price}, and more than one of your items matches. Pick the one that sold: Listora records the sale and ends its listings on your other shops.`,
      };
}

/** An offer's task: the amount and the listing, and what the seller can do. */
function offerWording(offer: Offer): { title: string; instructions: string } {
  const known = MARKETPLACES.find((marketplace) => marketplace === offer.marketplace);
  const name = known === undefined ? 'the shop' : MARKETPLACE_NAMES[known];
  return {
    title: `$${amount(offer.amount)} offer on ${name}`,
    instructions: `A buyer offered $${amount(offer.amount)}. Accept, decline, or counter it here, or open it in ${name}.`,
  };
}

function listWording(kind: OperationKind | null, name: string) {
  return {
    title: kind === 'relist' ? `Put back for sale on ${name}` : `List on ${name}`,
    instructions: `Save the photos, copy the details into the ${name} app, and post the listing. Then paste the listing's link here and tap Done.`,
  };
}

function delistTitle(soldOn: Marketplace | null, name: string): string {
  return soldOn === null
    ? `End the listing on ${name}`
    : `Sold on ${MARKETPLACE_NAMES[soldOn]}: end the listing on ${name}`;
}
