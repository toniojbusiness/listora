/**
 * What a backup reads that no other screen's query returns whole (docs/features/backups.md):
 * every item with where it is listed and stored, every expense, the pickups and the clients'
 * item counts, and the photos of the items the seller still has. Each takes the request's
 * `Tenant` and filters on its account. An item is named by the code the seller sees; the system
 * code only orders the rows, and is in no row.
 */
import type {
  ClientAgreementContentType,
  ClientColor,
  ClientUpdateCadence,
  DbExecutor,
  ItemOwnership,
  ItemStatus,
  JsonObject,
  Marketplace,
} from '@listora/db';
import { sql } from 'kysely';

import type { Tenant } from '../tenancy.ts';

/** The most items, expenses, and photos one backup holds; the app's limits sit far below. */
export const MAX_BACKUP_ROWS = 20_000;
export const MAX_BACKUP_PHOTOS = 20_000;

/** The statuses of an item the seller still has: only their photos go in a full backup. */
export const IN_STOCK_STATUSES = [
  'draft',
  'ready',
  'listed',
] as const satisfies readonly ItemStatus[];

/** One item, with what its row in `Items.csv` shows. */
export interface BackupItemRow {
  id: string;
  ownership: ItemOwnership;
  clientId: string | null;
  clientCode: string | null;
  title: string | null;
  brand: string | null;
  category: string | null;
  sizeLabel: string | null;
  condition: string | null;
  status: ItemStatus;
  quantity: number;
  /** The marketplaces it has a live listing on, in name order. */
  listedOn: Marketplace[];
  listPriceCents: number | null;
  costCents: number | null;
  /** The day it was added, in the seller's time zone. */
  addedOn: string;
  pickedUpOn: string | null;
  returnedOn: string | null;
  /** The storage bin's code, and its label when it has one. */
  binCode: string | null;
  binLabel: string | null;
  description: string | null;
}

/** Every item of the account, in the order they were added. */
export async function backupItemRows(
  db: DbExecutor,
  tenant: Tenant,
  timeZone: string,
): Promise<BackupItemRow[]> {
  return db
    .selectFrom('inventory_item as item')
    .leftJoin('client_pickup as pickup', (join) =>
      join
        .onRef('pickup.account_id', '=', 'item.account_id')
        .onRef('pickup.id', '=', 'item.pickup_id'),
    )
    .leftJoin('storage_location as bin', (join) =>
      join
        .onRef('bin.account_id', '=', 'item.account_id')
        .onRef('bin.id', '=', 'item.storage_location_id'),
    )
    .select([
      'item.id',
      'item.ownership',
      'item.client_id as clientId',
      'item.client_code as clientCode',
      'item.title',
      'item.brand',
      'item.category',
      'item.size_label as sizeLabel',
      'item.condition',
      'item.status',
      'item.quantity',
      sql<Marketplace[]>`coalesce((
        select array_agg(distinct listing.marketplace::text order by listing.marketplace::text)
        from marketplace_listing listing
        where listing.account_id = item.account_id
          and listing.item_id = item.id
          and listing.status = 'active'
      ), '{}'::text[])`.as('listedOn'),
      'item.list_price_cents as listPriceCents',
      'item.cost_cents as costCents',
      sql<string>`to_char(item.created_at at time zone ${timeZone}, 'YYYY-MM-DD')`.as('addedOn'),
      sql<string | null>`to_char(pickup.picked_up_on, 'YYYY-MM-DD')`.as('pickedUpOn'),
      sql<string | null>`to_char(item.returned_on, 'YYYY-MM-DD')`.as('returnedOn'),
      'bin.code as binCode',
      'bin.label as binLabel',
      'item.description',
    ])
    .where('item.account_id', '=', tenant.accountId)
    .orderBy('item.sku')
    .limit(MAX_BACKUP_ROWS)
    .execute();
}

/** A client as every backup may name them: by number, with nothing that says who they are. */
export interface BackupClientRow {
  id: string;
  number: number;
  codeLetters: string;
  color: ClientColor;
  updateCadence: ClientUpdateCadence;
  itemCount: number;
}

/** Who a client is and how to reach and pay them: read for the full backup only. */
export interface BackupClientDetails {
  name: string;
  phone: string | null;
  email: string | null;
  payoutLabel: string | null;
  payoutHandle: string | null;
}

/** Every client by number, with how many items each has. No name, phone, or email is read. */
export async function backupClientRows(db: DbExecutor, tenant: Tenant): Promise<BackupClientRow[]> {
  return db
    .selectFrom('client')
    .select([
      'client.id',
      'client.number',
      'client.code_letters as codeLetters',
      'client.color',
      'client.update_cadence as updateCadence',
      sql<number>`(
        select count(*)::int from inventory_item item
        where item.account_id = client.account_id and item.client_id = client.id
      )`.as('itemCount'),
    ])
    .where('client.account_id', '=', tenant.accountId)
    .orderBy('client.number')
    .execute();
}

/** Each client's details by client id, for the full backup. */
export async function backupClientDetails(
  db: DbExecutor,
  tenant: Tenant,
): Promise<Map<string, BackupClientDetails>> {
  const rows = await db
    .selectFrom('client')
    .select([
      'id',
      'name',
      'phone',
      'email',
      'payout_label as payoutLabel',
      'payout_handle as payoutHandle',
    ])
    .where('account_id', '=', tenant.accountId)
    .execute();
  return new Map(rows.map(({ id, ...details }) => [id, details]));
}

export interface BackupPickupRow {
  clientId: string;
  pickedUpOn: string;
  itemCount: number;
}

/** Every pickup, a client's oldest first, with how many items came in it. */
export async function backupPickupRows(db: DbExecutor, tenant: Tenant): Promise<BackupPickupRow[]> {
  return db
    .selectFrom('client_pickup as pickup')
    .innerJoin('client', (join) =>
      join
        .onRef('client.account_id', '=', 'pickup.account_id')
        .onRef('client.id', '=', 'pickup.client_id'),
    )
    .select([
      'pickup.client_id as clientId',
      sql<string>`to_char(pickup.picked_up_on, 'YYYY-MM-DD')`.as('pickedUpOn'),
      sql<number>`(
        select count(*)::int from inventory_item item
        where item.account_id = pickup.account_id and item.pickup_id = pickup.id
      )`.as('itemCount'),
    ])
    .where('pickup.account_id', '=', tenant.accountId)
    .orderBy('client.number')
    .orderBy('pickup.picked_up_on')
    .orderBy('pickup.id')
    .execute();
}

export interface BackupExpenseRow {
  incurredOn: string;
  category: string;
  description: string | null;
  /** Money spent; null for a mileage row. */
  amountCents: number | null;
  miles: number | null;
}

/** Every expense of the account, oldest day first. */
export async function backupExpenseRows(
  db: DbExecutor,
  tenant: Tenant,
): Promise<BackupExpenseRow[]> {
  return db
    .selectFrom('expense')
    .select([
      sql<string>`to_char(incurred_on, 'YYYY-MM-DD')`.as('incurredOn'),
      'category',
      'description',
      'amount_cents as amountCents',
      'miles',
    ])
    .where('account_id', '=', tenant.accountId)
    .orderBy('incurred_on')
    .orderBy('id')
    .limit(MAX_BACKUP_ROWS)
    .execute();
}

/** A processed photo of an item the seller still has, with its derived images as stored. */
export interface BackupPhotoRow {
  itemId: string;
  derivatives: JsonObject;
}

export interface BackupPhotoRows {
  /** The photos in the items' order, then the order the app shows them; at most `MAX_BACKUP_PHOTOS`. */
  rows: BackupPhotoRow[];
  /** Every such photo, however many `rows` holds. */
  total: number;
}

export async function backupPhotoRows(db: DbExecutor, tenant: Tenant): Promise<BackupPhotoRows> {
  const photos = db
    .selectFrom('photo')
    .innerJoin('inventory_item as item', (join) =>
      join.onRef('item.account_id', '=', 'photo.account_id').onRef('item.id', '=', 'photo.item_id'),
    )
    .where('photo.account_id', '=', tenant.accountId)
    .where('photo.status', '=', 'ready')
    .where('item.status', 'in', IN_STOCK_STATUSES);
  const rows = await photos
    .select(['photo.item_id as itemId', 'photo.derivatives'])
    .orderBy('item.sku')
    .orderBy('photo.position')
    .orderBy('photo.id')
    .limit(MAX_BACKUP_PHOTOS)
    .execute();
  if (rows.length < MAX_BACKUP_PHOTOS) return { rows, total: rows.length };
  const { total } = await photos
    .select(sql<number>`count(*)::int`.as('total'))
    .executeTakeFirstOrThrow();
  return { rows, total };
}

/** A saved page of a client's signed agreement (docs/features/clients.md). */
export interface BackupAgreementPageRow {
  clientId: string;
  clientNumber: number;
  pageId: string;
  /** The page's place in its agreement, from 1. */
  position: number;
  contentType: ClientAgreementContentType;
  byteSize: number;
  sha256: string;
}

/**
 * Every saved page of the clients' signed agreements, by client number and then in each
 * agreement's order. Only the full backup reads them: it names each page, and the app reads
 * its file with `getClientAgreementPage`.
 */
export async function backupAgreementPageRows(
  db: DbExecutor,
  tenant: Tenant,
): Promise<BackupAgreementPageRow[]> {
  const rows = await db
    .selectFrom('client_agreement_page as page')
    .innerJoin('client', (join) =>
      join
        .onRef('client.account_id', '=', 'page.account_id')
        .onRef('client.id', '=', 'page.client_id'),
    )
    .select([
      'page.client_id as clientId',
      'client.number as clientNumber',
      'page.id as pageId',
      'page.position',
      'page.content_type as contentType',
      'page.byte_size as byteSize',
      'page.sha256',
    ])
    .where('page.account_id', '=', tenant.accountId)
    .where('page.position', 'is not', null)
    .orderBy('client.number')
    .orderBy('page.position')
    .execute();
  return rows.flatMap((row) => (row.position === null ? [] : [{ ...row, position: row.position }]));
}
