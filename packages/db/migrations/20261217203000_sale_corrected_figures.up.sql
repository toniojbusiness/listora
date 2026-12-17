-- Which of a sale's figures the seller corrected (docs/features/sales.md, "Correcting a sale"):
-- 'sale_price', 'sold_at', 'marketplace', 'shipping_charged', 'fees', 'shipping_cost'. A later
-- read of the shop leaves a corrected figure as she set it. Added with a constant default, so
-- no existing row is rewritten, and nothing of a recorded sale changes.
alter table sale add column corrected_figures text[] not null default '{}';
