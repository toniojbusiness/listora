-- A client's next code (docs/features/clients.md, "The next code") is never one a listing still
-- carries as its reference: every code Listora gives out is looked up here first, and a sale
-- email names its listing by the same line. Schema only: no row of any table changes.
create index marketplace_listing_reference_idx on marketplace_listing (account_id, external_sku)
  where external_sku is not null;
