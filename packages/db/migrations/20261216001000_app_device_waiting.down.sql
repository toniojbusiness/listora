-- Nothing reads a marketplace that runs on a device while its app just stays open again.
alter table app_device drop column waiting_at;
