-- A pair asked about by a post that did not go up has no reason the older list knows: it is
-- kept as a near one, which is asked the same way.
update import_double set reason = 'near' where reason = 'post';
alter table import_double drop constraint import_double_reason_check;
alter table import_double add constraint import_double_reason_check
  check (reason in ('sku', 'photo_and_title', 'photo', 'title', 'near'));
