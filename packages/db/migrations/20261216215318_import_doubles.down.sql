drop index listing_import_entry_double_item_idx;
alter table listing_import_entry drop constraint listing_import_entry_double_item;
alter table listing_import_entry drop column double_item_id;
drop table import_double_pass;
drop table import_double;
