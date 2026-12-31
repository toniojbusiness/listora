-- An order can be packed with one tap, with nothing scanned (docs/features/pack-check.md,
-- "Pack with one tap"): the seller says it is packed, and the package has no label number of its
-- own. Only the list of ways grows: no row is read or changed by this.
alter table sale_pack drop constraint sale_pack_matched_by_check;
alter table sale_pack add constraint sale_pack_matched_by_check
  check (matched_by in ('sticker', 'label', 'photo', 'pull', 'hand'));
