-- A lasting key for creating an item once (docs/features/offline.md, "Nothing is sent twice").
-- The app adds items with no connection and sends them later. `createItem` was made once only by
-- its Idempotency-Key, whose answer is kept for 24 hours: an answer lost on a weak connection
-- and tried again more than a day later made a second, blank item that took a second client
-- code. The caller now names the item it is creating with a key of its own (the app derives it
-- from its draft), kept with the item for as long as the item exists: creating an item whose key
-- an item of the account already has returns that item and creates nothing.
--
-- The key is optional: items made without one (older app builds, imports, kept scans, a bag's
-- items, which are found by their position in the bag) have none.
alter table inventory_item
  add column creation_key text
    constraint inventory_item_creation_key_check check (creation_key ~ '^[A-Za-z0-9_-]{16,128}$');

-- One item per key and account; also how `createItem` finds the item a key already made.
create unique index inventory_item_creation_key_key on inventory_item (account_id, creation_key)
  where creation_key is not null;
