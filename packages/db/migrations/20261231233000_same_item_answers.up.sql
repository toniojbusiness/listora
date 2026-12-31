-- Every "same item" answer can be looked at again and undone (docs/features/shop-removal.md,
-- "Looking again"), and one garment sold once counts once (docs/features/imports.md, "Two sold
-- items, one garment").

-- An answer that joined a listing to an item with no second item in Listora: `listing`, one for
-- sale that was no item yet; `held`, one Listora already held without its id on the shop;
-- `sale`, a sold listing a sale check found. (An answer about a second item is its pair's,
-- `import_double`.) `shown` is the listing as the question showed it, which an item of its own
-- is made from; `before` is what the answer changed, as it was, null for an answer given before
-- this change.
create table same_item_answer (
  id uuid primary key default uuidv7(),
  account_id uuid not null references account (id) on delete cascade,
  kind text not null check (kind in ('listing', 'held', 'sale')),
  -- The item she named.
  item_id uuid not null,
  listing_id uuid not null,
  shown jsonb not null check (jsonb_typeof(shown) = 'object'),
  before jsonb check (jsonb_typeof(before) = 'object'),
  answered_at timestamptz not null default now(),
  -- She is asked once more from then on, and has been once `reviewed_at` is set.
  review_owed_at timestamptz not null,
  reviewed_at timestamptz,
  undone_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, id),
  constraint same_item_answer_undone_was_reviewed
    check (undone_at is null or reviewed_at is not null),
  foreign key (account_id, item_id) references inventory_item (account_id, id) on delete cascade,
  foreign key (account_id, listing_id) references marketplace_listing (account_id, id)
    on delete cascade
);

-- The open look at a listing's answer, for the import that reads the listing; one at a time.
create unique index same_item_answer_open_idx on same_item_answer (account_id, listing_id)
  where reviewed_at is null;
create index same_item_answer_item_idx on same_item_answer (account_id, item_id);

create trigger same_item_answer_set_updated_at
  before update on same_item_answer
  for each row execute function set_updated_at();

-- The question that looks at an answer again. Null for every other entry.
alter table listing_import_entry add column same_item_answer_id uuid;
alter table listing_import_entry add constraint listing_import_entry_same_item_answer
  foreign key (account_id, same_item_answer_id) references same_item_answer (account_id, id)
  on delete cascade;
create index listing_import_entry_same_item_answer_idx
  on listing_import_entry (account_id, same_item_answer_id)
  where same_item_answer_id is not null;

-- What a join of a second copy changed, as it was, so that separating the two puts it back.
-- Null for a pair joined before this change.
alter table import_double add column before jsonb check (jsonb_typeof(before) = 'object');

-- A sale a shop reported of a garment whose sale she had entered by hand, on another item: once
-- she says the two items are one garment, hers counts and this one is set aside. It is
-- `canceled`, so no figure counts it, and it names the sale that counts and the status it goes
-- back to when she separates the two.
alter table sale add column same_as_sale_id uuid;
alter table sale add column set_aside_status text
  check (set_aside_status in ('detected', 'confirmed', 'shipped'));
alter table sale add constraint sale_same_as_sale
  foreign key (account_id, same_as_sale_id) references sale (account_id, id)
  on delete set null (same_as_sale_id);
alter table sale add constraint sale_set_aside_is_canceled
  check (set_aside_status is null or status = 'canceled');
create index sale_same_as_sale_idx on sale (account_id, same_as_sale_id)
  where same_as_sale_id is not null;

-- When a sale check last looked at the newest page of a connection's sold listings, for one she
-- marked as sold by hand since the one whole read (docs/features/sales.md). Null: not yet.
alter table sale_check_schedule add column sold_elsewhere_newest_at timestamptz;

-- The answers given before this change are owed the same one look. Nothing of an item, a
-- listing, or a sale changes: each is only asked about, and only her tap changes anything.
insert into same_item_answer
  (account_id, kind, item_id, listing_id, shown, answered_at, review_owed_at)
select distinct on (listing.account_id, listing.id)
  listing.account_id,
  case when entry.sale_event_id is null then 'listing' else 'sale' end,
  listing.item_id, listing.id, entry.listing, coalesce(entry.settled_at, entry.updated_at), now()
from marketplace_listing as listing
join listing_import_entry as entry
  on entry.account_id = listing.account_id
  and entry.listing_id = listing.id
  and entry.item_id = listing.item_id
where listing.joined_by = 'seller'
  and listing.join_confirmed_at is null
  and listing.joined_from_item_id is null
  and entry.outcome = 'merged'
  and entry.match = 'seller'
order by listing.account_id, listing.id, entry.settled_at desc nulls last, entry.id desc;

-- And the ones that gave a held listing its id on the shop: the item's history says that she
-- said so, and in which import.
insert into same_item_answer
  (account_id, kind, item_id, listing_id, shown, answered_at, review_owed_at)
select distinct on (listing.account_id, listing.id)
  listing.account_id, 'held', listing.item_id, listing.id, entry.listing, said.created_at, now()
from audit_log as said
join marketplace_listing as listing
  on listing.account_id = said.account_id
  and listing.item_id = said.item_id
  and listing.marketplace = said.changes->>'marketplace'
  and listing.external_listing_id = said.changes->>'externalListingId'
join listing_import_entry as entry
  on entry.account_id = said.account_id
  and entry.import_id::text = said.changes->>'importId'
  and entry.marketplace = listing.marketplace
  and entry.external_listing_id = listing.external_listing_id
where said.action = 'listing.recognised'
  and said.changes->>'by' = 'seller'
order by listing.account_id, listing.id, said.created_at desc
on conflict do nothing;
