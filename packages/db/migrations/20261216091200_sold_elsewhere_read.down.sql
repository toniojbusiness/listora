alter table marketplace_listing drop column marked_sold_at;

alter table sale_check_schedule
  drop constraint sale_check_schedule_sold_elsewhere_read,
  drop column sold_elsewhere_attempts,
  drop column sold_elsewhere_found,
  drop column sold_elsewhere_read_at;
