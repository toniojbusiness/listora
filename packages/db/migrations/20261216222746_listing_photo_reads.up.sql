-- The photos a marketplace's list of listings does not show (docs/features/imports.md,
-- "Photos the list does not show").
--
-- Poshmark's closet list shows only each listing's cover photo, so an item an import made from
-- it before Listora read each new listing's own page has one photo where its listing has
-- several. Each such listing's own page is read once where the connection runs, read only, a
-- few per visit, and the photos it shows that the item lacks are added to it. Nothing on the
-- marketplace is changed, and no photo of an item is replaced, moved, or removed.

-- When the listing's own page was read for its item's photos: it is never read for them again.
alter table marketplace_listing add column photos_read_at timestamptz;
-- When such a read was last tried and did not get the page (it could not be read, or the
-- device's scripts were older than the read), so it is tried again a day later at the soonest
-- and never holds up the others.
alter table marketplace_listing add column photos_tried_at timestamptz;

-- The reads wait for the phone as `listing_photos` work, one per connection.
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
      'listing_check',
      'listing_photos'
    )
  );
create unique index phone_work_listing_photos on phone_work (account_id, connection_id)
  where purpose = 'listing_photos';
