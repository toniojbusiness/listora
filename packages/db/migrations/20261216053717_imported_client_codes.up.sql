-- Client codes read from imported listings (docs/features/imports.md, "Client codes"): an item
-- whose listing carries a client's code arrives as that client's, with that code.

-- A client the import made from a code in the seller's listings still has only its letters
-- for a name, and the seller is to say who it is.
alter table client add column details_needed boolean not null default false;

-- From when a client's sales count for it (docs/features/consignment.md, "Statements"): a sale
-- is the client's only when it sold at or after this moment. Null, as for every client the
-- seller adds: from the moment the client was added (`created_at`), the rule as it always
-- was, so no client that exists changes by this migration. Set, it is the first moment of
-- `sales_count_from_day` in the seller's time zone: the first of the month for a client an
-- import makes, or the day an operator moved it to.
alter table client
  add column sales_count_from timestamptz,
  add column sales_count_from_day date,
  add constraint client_sales_count_from_day_whole
    check ((sales_count_from is null) = (sales_count_from_day is null));

-- A merged listing may find its item by the client code its text carries.
alter table listing_import_entry drop constraint listing_import_entry_match_check;
alter table listing_import_entry add constraint listing_import_entry_match_check
  check (match in ('sku', 'title_photos', 'seller', 'code'));

-- The one sort of the items imported before this change: each account that had items waiting
-- under "To sort" when this migration ran is owed it, once. The worker does it at its next
-- start and records what it did here, in counts only. An account made later has no row, so
-- nothing of it is ever sorted this way.
create table imported_item_sort (
  account_id uuid primary key references account (id) on delete cascade,
  -- Null until the account's items are sorted.
  finished_at timestamptz,
  clients_made integer not null default 0 check (clients_made >= 0),
  -- Items that went to a client, and how many of those carry a code another item has (they
  -- have no code and wait for the seller).
  to_clients integer not null default 0 check (to_clients >= 0),
  codes_taken integer not null default 0 check (codes_taken >= 0),
  to_own integer not null default 0 check (to_own >= 0),
  -- Items whose listings name more than one client: they stay under "To sort".
  left_unsorted integer not null default 0 check (left_unsorted >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger imported_item_sort_set_updated_at
  before update on imported_item_sort
  for each row execute function set_updated_at();

insert into imported_item_sort (account_id)
select distinct account_id from inventory_item where ownership = 'unsorted';
