delete from phone_work where purpose = 'listing_photos';
drop index phone_work_listing_photos;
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

alter table marketplace_listing drop column photos_tried_at;
alter table marketplace_listing drop column photos_read_at;
