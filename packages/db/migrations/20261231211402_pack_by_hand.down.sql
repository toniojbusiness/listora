-- The server before this knows no package without a label, so those orders are to pack again.
delete from sale_pack where matched_by = 'hand';
alter table sale_pack drop constraint sale_pack_matched_by_check;
alter table sale_pack add constraint sale_pack_matched_by_check
  check (matched_by in ('sticker', 'label', 'photo', 'pull'));
