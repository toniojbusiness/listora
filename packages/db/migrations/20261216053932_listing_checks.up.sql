-- Listings that left the shop (docs/features/imports.md, "Listings that left the shop").
--
-- An import that read the whole list of the seller's listings for sale shows which listings
-- Listora holds as active that the shop no longer lists. Each one's own page is then read where
-- the connection runs, read only, a few per import, and what that read shows is recorded: sold,
-- ended, or still active. Nothing on the marketplace is changed.

-- When the listing's own page was last read because its shop's list no longer showed it, so the
-- listings not read for longest go first and one that cannot be read never holds up the rest.
alter table marketplace_listing add column absent_checked_at timestamptz;

-- When such a read found the listing sold while Listora had no sale of its item: the seller is
-- asked where it sold (Today's `sold_unrecorded` card) while the listing still says sold since
-- then and no sale of the item was recorded since.
alter table marketplace_listing add column sold_unrecorded_at timestamptz;
-- Today reads the few listings marked so on every load.
create index marketplace_listing_sold_unrecorded_idx on marketplace_listing (account_id)
  where sold_unrecorded_at is not null;

-- The reads wait for the phone as `listing_check` work, one per connection, which names the
-- import whose read showed the listings missing.
alter table phone_work drop constraint phone_work_purpose_check;
alter table phone_work add constraint phone_work_purpose_check
  check (
    purpose in (
      'operation',
      'session_check',
      'sale_check',
      'sale_history',
      'listing_import',
      'label_read',
      'offer_check',
      'offer_response',
      'listing_check'
    )
  );
alter table phone_work drop constraint phone_work_import_target;
alter table phone_work add constraint phone_work_import_target
  check ((import_id is not null) = (purpose in ('listing_import', 'listing_check')));
create unique index phone_work_listing_check on phone_work (account_id, connection_id)
  where purpose = 'listing_check';

-- A listing check that keeps failing reaches the owner like any background read
-- (docs/features/read-health.md).
alter table background_read_health drop constraint background_read_health_read_check;
alter table background_read_health add constraint background_read_health_read_check
  check (read in ('sale_check', 'listing_import', 'offer_check', 'listing_check'));
