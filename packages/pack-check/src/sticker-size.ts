/**
 * The label size item stickers are made in (docs/features/pack-check.md, "The sticker size"):
 * one per account, which the iPad app and the website both read and set.
 */
import type { DbExecutor, StickerFormat } from '@listora/db';

/** The size until the seller chooses one: the app's own first choice. */
export const DEFAULT_STICKER_FORMAT: StickerFormat = 'roll225x125';

export interface StickerSettings {
  format: StickerFormat;
  /** Whether the seller chose it, on the iPad or on the website. */
  chosen: boolean;
}

export async function loadStickerSettings(
  executor: DbExecutor,
  accountId: string,
): Promise<StickerSettings> {
  const row = await executor
    .selectFrom('sticker_setting')
    .select('format')
    .where('account_id', '=', accountId)
    .executeTakeFirst();
  return row === undefined
    ? { format: DEFAULT_STICKER_FORMAT, chosen: false }
    : { format: row.format, chosen: true };
}

export async function saveStickerSettings(
  executor: DbExecutor,
  accountId: string,
  format: StickerFormat,
): Promise<StickerSettings> {
  const row = await executor
    .insertInto('sticker_setting')
    .values({ account_id: accountId, format })
    .onConflict((conflict) => conflict.column('account_id').doUpdateSet({ format }))
    .returning('format')
    .executeTakeFirstOrThrow();
  return { format: row.format, chosen: true };
}
