-- A sold listing an import's question asks about (docs/features/imports.md, "One garment, one
-- item"). A sale check found an order of a listing Listora does not have, and that listing
-- carries the client code of an item the seller still has for sale: the seller is asked whether
-- it is that item, in the import's own questions, and nothing is made of the sale until the
-- answer. The entry then names the order's event, and the worker records the sale as answered.
--
-- Null for every entry an import's pages read, so no entry that exists changes.
alter table listing_import_entry add column sale_event_id uuid;
alter table listing_import_entry add constraint listing_import_entry_sale_event
  foreign key (account_id, sale_event_id) references inbound_event (account_id, id)
  on delete set null (sale_event_id);
-- The sale's worker job finds the answer to its question by its event.
create index listing_import_entry_sale_event_idx on listing_import_entry (account_id, sale_event_id)
  where sale_event_id is not null;
