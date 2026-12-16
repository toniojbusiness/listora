-- Second copies (docs/features/imports.md, "Second copies"). Before the match asked about
-- listings that are only near an item (a title that names the same thing, a photo that two
-- shops crop differently), an import made a second item of a garment the seller already had on
-- another shop. Nothing says for sure that two such items are one garment, so the seller is
-- asked, with the import's own question, and only her answer joins them.

-- A pair of items that may be one garment: the second copy (the item an import made later,
-- which nothing of the seller's has touched) and an item she had first. Open until she answers.
-- `same`: the second copy's listing joined the first item. `different`: both stay, and the pair
-- is never asked about again.
create table import_double (
  id uuid primary key default uuidv7(),
  account_id uuid not null references account (id) on delete cascade,
  item_id uuid not null,
  candidate_item_id uuid not null,
  -- What points to the candidate (match.ts), for the words under it.
  reason text not null check (reason in ('sku', 'photo_and_title', 'photo', 'title', 'near')),
  -- The closest first, as the question lists them (three at most).
  position smallint not null check (position between 0 and 2),
  answer text check (answer in ('same', 'different')),
  answered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, id),
  unique (account_id, item_id, candidate_item_id),
  constraint import_double_two_items check (item_id <> candidate_item_id),
  constraint import_double_answered check ((answer is null) = (answered_at is null)),
  foreign key (account_id, item_id) references inventory_item (account_id, id) on delete cascade,
  foreign key (account_id, candidate_item_id) references inventory_item (account_id, id)
    on delete cascade
);

-- The open pairs of an item, for the import that reads its listing.
create index import_double_open_idx on import_double (account_id, item_id) where answer is null;
create index import_double_candidate_idx on import_double (account_id, candidate_item_id);

create trigger import_double_set_updated_at
  before update on import_double
  for each row execute function set_updated_at();

-- The one look for second copies among the items imports made before this change: each account
-- that has such an item when this migration runs is owed it, once. The worker does it at its
-- next start and records what it found here, in counts only. An account made later has no row:
-- its imports ask before they make a second item.
create table import_double_pass (
  account_id uuid primary key references account (id) on delete cascade,
  -- Null until the account's items are looked through.
  finished_at timestamptz,
  -- Items an import made that nothing of the seller's has touched: the ones looked at.
  items_checked integer not null default 0 check (items_checked >= 0),
  -- Of those: the ones with an item on another shop that they may be, and the pairs asked about.
  items_asked integer not null default 0 check (items_asked >= 0),
  pairs_asked integer not null default 0 check (pairs_asked >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger import_double_pass_set_updated_at
  before update on import_double_pass
  for each row execute function set_updated_at();

insert into import_double_pass (account_id)
select distinct account_id from audit_log where action = 'item.imported';

-- A question about a second copy is one of the import's own questions: the entry of the second
-- copy's listing, which names that item here. Null for every other entry, so no entry that
-- exists changes. A second copy the seller deletes takes its questions with it.
alter table listing_import_entry add column double_item_id uuid;
alter table listing_import_entry add constraint listing_import_entry_double_item
  foreign key (account_id, double_item_id) references inventory_item (account_id, id)
  on delete cascade;
create index listing_import_entry_double_item_idx
  on listing_import_entry (account_id, double_item_id)
  where double_item_id is not null;
