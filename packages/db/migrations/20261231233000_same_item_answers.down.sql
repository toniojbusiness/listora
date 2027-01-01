alter table sale_check_schedule drop column sold_elsewhere_newest_at;
-- A sale set aside counts again, as before there was a way to set one aside.
update sale set status = set_aside_status, set_aside_status = null, canceled_at = null
where set_aside_status is not null;
alter table sale drop column set_aside_status;
alter table sale drop column same_as_sale_id;
alter table import_double drop column before;
-- A question about two sold items that look alike goes with its pair.
delete from listing_import_entry as entry
using import_double as pair
where pair.look_alike and pair.answer is null
  and entry.account_id = pair.account_id
  and entry.double_item_id = pair.item_id
  and entry.outcome = 'needs_you';
delete from import_double where look_alike and answer is null;
alter table import_double drop column look_alike;
drop table same_item_answer;
