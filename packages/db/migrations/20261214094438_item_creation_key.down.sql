-- Items keep existing; `createItem` is made once by its Idempotency-Key alone again.
drop index inventory_item_creation_key_key;
alter table inventory_item drop column creation_key;
