drop table imported_item_sort;

update listing_import_entry set match = 'sku' where match = 'code';
alter table listing_import_entry drop constraint listing_import_entry_match_check;
alter table listing_import_entry add constraint listing_import_entry_match_check
  check (match in ('sku', 'title_photos', 'seller'));

alter table client
  drop column sales_count_from_day,
  drop column sales_count_from,
  drop column details_needed;
