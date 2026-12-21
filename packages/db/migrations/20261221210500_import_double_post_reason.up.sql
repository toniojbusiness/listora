-- A second copy may be asked about for one more reason (docs/features/imports.md, "A post that
-- did not go up"): its listing came into Listora after Listora's own post of the candidate
-- item to that shop failed, or went to the seller to post by hand and was never confirmed.
-- Only the list of reasons grows: no row is read, changed, or asked about by this.
alter table import_double drop constraint import_double_reason_check;
alter table import_double add constraint import_double_reason_check
  check (reason in ('sku', 'photo_and_title', 'photo', 'title', 'near', 'post'));
