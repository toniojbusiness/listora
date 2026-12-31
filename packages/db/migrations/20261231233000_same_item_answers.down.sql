alter table sale_check_schedule drop column sold_elsewhere_newest_at;
-- A sale set aside counts again, as before there was a way to set one aside.
update sale set status = set_aside_status, set_aside_status = null, canceled_at = null
where set_aside_status is not null;
alter table sale drop column set_aside_status;
alter table sale drop column same_as_sale_id;
alter table import_double drop column before;
-- The questions that looked at an answer again go with it: their listings are read again by the
-- next import.
delete from listing_import_entry where same_item_answer_id is not null and outcome = 'needs_you';
alter table listing_import_entry drop column same_item_answer_id;
drop table same_item_answer;
