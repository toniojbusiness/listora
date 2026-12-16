-- Listings sold with no order (docs/features/sales.md, "Sold outside the marketplace").
--
-- A Depop listing the seller marked as sold by hand, because the garment sold somewhere else,
-- has no receipt, so a sale check never saw it, and it is no longer for sale, so an import never
-- read it. A connection's sold listings are now read through once, in the visit of one of its
-- sale checks, and each listing the marketplace says she marked as sold is handed over as a sold
-- item with no sale.
--
-- When that read was done, and how many such listings it found. Null while it is owed, which
-- every connection that exists is by this migration (its first sale check has passed, so the
-- read rides on its next one), and so is every connection linked later (on its first check).
-- Only a marketplace whose pages tell such a listing apart is ever read; the others stay null.
alter table sale_check_schedule
  add column sold_elsewhere_read_at timestamptz,
  add column sold_elsewhere_found integer check (sold_elsewhere_found >= 0),
  -- Sale checks that asked for the read and failed. After a few, the read is given up, so a
  -- sold list Listora cannot read never keeps the connection's sale checks from working.
  add column sold_elsewhere_attempts integer not null default 0
    check (sold_elsewhere_attempts >= 0),
  add constraint sale_check_schedule_sold_elsewhere_read
    check ((sold_elsewhere_read_at is null) = (sold_elsewhere_found is null));

-- When the seller marked the listing as sold on its marketplace by hand, as far as the
-- marketplace shows: set for a listing that read found, null for every other one (a listing a
-- buyer bought, or one Listora knows nothing of the kind about). Its row says "Marked as sold
-- on Depop" rather than "Sold on Depop", whatever sale of its item is recorded later.
alter table marketplace_listing add column marked_sold_at timestamptz;
