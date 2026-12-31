-- The label size item stickers are made in (docs/features/pack-check.md, "The sticker size"),
-- one per account, so the iPad app and the website make every sticker in the same size. No row
-- means none was chosen yet. Only a new, empty table: nothing the seller has is read or changed.
create table sticker_setting (
  account_id uuid primary key references account (id) on delete cascade,
  format text not null check (format in ('roll225x125', 'roll2125x1', 'sheet30')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger sticker_setting_set_updated_at
  before update on sticker_setting
  for each row execute function set_updated_at();
