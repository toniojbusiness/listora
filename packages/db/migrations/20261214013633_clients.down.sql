drop index inventory_item_pickup_idx;
drop index inventory_item_client_idx;
drop index inventory_item_client_code_key;

alter table inventory_item
  drop constraint inventory_item_account_id_pickup_id_client_id_fkey,
  drop constraint inventory_item_account_id_client_id_fkey,
  drop constraint inventory_item_returned_needs_client,
  drop constraint inventory_item_pickup_needs_client,
  drop constraint inventory_item_client_code_needs_client,
  drop constraint inventory_item_client_whole,
  drop column returned_on,
  drop column pickup_id,
  drop column client_code,
  drop column client_id,
  drop column ownership;

drop table client_pickup;
drop table client;
drop table client_sequence;
