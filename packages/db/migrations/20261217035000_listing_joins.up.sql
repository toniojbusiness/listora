-- How sure Listora is that a listing is its item's garment (docs/features/shop-removal.md).
-- After a sale, the same item's listing on another shop is ended by itself only where the two
-- listings are certainly one garment. A listing Listora posted, one its item was made from, and
-- one that joined its item by Listora's own SKU or by the seller's code are certain. One that
-- joined because the seller answered "same item", or because it looked alike, is not: ending it
-- waits for her tap, until she says once more that the two are one garment.

-- How the listing came to be on an item that existed before it; null for a listing Listora
-- posted, and for the listing its item was made from.
alter table marketplace_listing add column joined_by text
  check (joined_by in ('sku', 'title_photos', 'seller', 'code'));
-- When the seller looked at the pair again and said the two are one garment.
alter table marketplace_listing add column join_confirmed_at timestamptz;
alter table marketplace_listing add constraint marketplace_listing_join_confirmed_is_a_join
  check (join_confirmed_at is null or joined_by is not null);

-- The listings imports joined to an item before this change: each says how, from the import's
-- own record of it (the newest one that joined the listing to the item it is on now). Nothing
-- else of a listing changes, and nothing of an item.
update marketplace_listing as listing
set joined_by = joined.match
from (
  select distinct on (entry.account_id, entry.listing_id)
    entry.account_id, entry.listing_id, entry.item_id, entry.match
  from listing_import_entry as entry
  where entry.outcome = 'merged'
    and entry.listing_id is not null
    and entry.match is not null
  order by entry.account_id, entry.listing_id, entry.settled_at desc nulls last, entry.id desc
) as joined
where listing.account_id = joined.account_id
  and listing.id = joined.listing_id
  and listing.item_id = joined.item_id;

-- A second copy's listing that joined the item the seller had first (docs/features/imports.md,
-- "Second copies"): the second copy it came from, so that she can separate the two again and
-- the copy gets its listing back, and so that the copy, hidden in Listora, can say where its
-- listing is now. Null for every other listing. A copy she deletes takes only this note with it.
alter table marketplace_listing add column joined_from_item_id uuid;
alter table marketplace_listing add constraint marketplace_listing_joined_from_item
  foreign key (account_id, joined_from_item_id) references inventory_item (account_id, id)
  on delete set null (joined_from_item_id);
create index marketplace_listing_joined_from_item_idx
  on marketplace_listing (account_id, joined_from_item_id)
  where joined_from_item_id is not null;

-- The joins made before this change: the copy's history says which item it joined
-- (`item.joined`), and that item's history, written in the same transaction and so at the same
-- instant, says which listing came with it (`listing.imported` with `secondCopy`).
update marketplace_listing as listing
set joined_from_item_id = joined.copy_id, joined_by = 'seller'
from (
  select copy.account_id, copy.item_id as copy_id, moved.item_id as first_id,
    moved.changes->>'marketplace' as marketplace,
    moved.changes->>'externalListingId' as external_listing_id
  from audit_log as copy
  join audit_log as moved
    on moved.account_id = copy.account_id
    and moved.action = 'listing.imported'
    and moved.changes->>'secondCopy' = 'true'
    and moved.item_id::text = copy.changes->>'into'
    and moved.created_at = copy.created_at
  where copy.action = 'item.joined'
) as joined
where listing.account_id = joined.account_id
  and listing.item_id = joined.first_id
  and listing.marketplace = joined.marketplace
  and listing.external_listing_id = joined.external_listing_id;

-- One calm look at the pairs she answered before this change (she answered many within
-- seconds): each is asked about once more, with what yes and no do, and until she has said so
-- again the pair is not certainly one garment. A pair answered from now on is not asked again.
alter table import_double add column review_owed_at timestamptz;
alter table import_double add column reviewed_at timestamptz;
alter table import_double add constraint import_double_reviewed_was_owed
  check (reviewed_at is null or review_owed_at is not null);
update import_double set review_owed_at = now() where answer = 'same';
create index import_double_review_idx on import_double (account_id, item_id)
  where review_owed_at is not null and reviewed_at is null;
