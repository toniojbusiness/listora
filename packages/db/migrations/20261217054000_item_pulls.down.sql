-- A package matched by its pull was matched by its label too.
update sale_pack set matched_by = 'label' where matched_by = 'pull';
alter table sale_pack drop constraint sale_pack_matched_by_check;
alter table sale_pack add constraint sale_pack_matched_by_check
  check (matched_by in ('sticker', 'label', 'photo'));

drop table sale_item_pull;
