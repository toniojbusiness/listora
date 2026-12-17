-- Pulling (docs/features/pack-check.md, "Pulling"): before she packs, the seller gathers what
-- sold from the shelves. Scanning an item's sticker there records that the item is off the shelf
-- for its order; an order whose items are all pulled is ready to pack, and packing it then needs
-- only its shipping label.
--
-- One row per time an item was pulled for an order. "Put it back" ends the pull and keeps the
-- record of it (`put_back_at`), so who pulled what, and when, stays in the item's and the
-- sale's activity. An item is pulled for an order at most once at a time. Nothing here changes
-- the item, its listing, its bin, or the sale.
create table sale_item_pull (
  id uuid primary key default uuidv7(),
  account_id uuid not null references account (id) on delete cascade,
  sale_id uuid not null,
  item_id uuid not null,
  pulled_by_user_id uuid references app_user (id) on delete set null,
  pulled_at timestamptz not null default now(),
  put_back_by_user_id uuid references app_user (id) on delete set null,
  put_back_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- The item must be one the order sold.
  foreign key (account_id, sale_id, item_id) references sale_item (account_id, sale_id, item_id)
    on delete cascade,
  constraint sale_item_pull_put_back check (put_back_by_user_id is null or put_back_at is not null)
);

create unique index sale_item_pull_current on sale_item_pull (account_id, sale_id, item_id)
  where put_back_at is null;
create index sale_item_pull_item_idx on sale_item_pull (account_id, item_id);

create trigger sale_item_pull_set_updated_at
  before update on sale_item_pull
  for each row execute function set_updated_at();

-- An order packed with its label alone because every one of its items was pulled: the item
-- match is the pull's.
alter table sale_pack drop constraint sale_pack_matched_by_check;
alter table sale_pack add constraint sale_pack_matched_by_check
  check (matched_by in ('sticker', 'label', 'photo', 'pull'));
