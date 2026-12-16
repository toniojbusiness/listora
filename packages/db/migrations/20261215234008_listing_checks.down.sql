delete from background_read_health where read = 'listing_check';
alter table background_read_health drop constraint background_read_health_read_check;
alter table background_read_health add constraint background_read_health_read_check
  check (read in ('sale_check', 'listing_import', 'offer_check'));

delete from phone_work where purpose = 'listing_check';
drop index phone_work_listing_check;
alter table phone_work drop constraint phone_work_import_target;
alter table phone_work add constraint phone_work_import_target
  check ((import_id is not null) = (purpose = 'listing_import'));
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
      'offer_response'
    )
  );

drop index marketplace_listing_sold_unrecorded_idx;
alter table marketplace_listing drop column sold_unrecorded_at;
alter table marketplace_listing drop column absent_checked_at;
