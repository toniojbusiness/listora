-- A typed payout becomes the sale's own fees (docs/features/consignment.md, "Estimated fees").
-- The payout a marketplace showed for an order, typed by the seller, used to stand in for the
-- order's fees on the statement only, so the sale screen and Reports still showed the estimate.
-- It now replaces the sale's estimated fee lines with one actual line (what the buyer paid minus
-- the payout), and `fee_line_id` names that line: while it stands, the sale's fees are the ones
-- the seller typed. The marketplace's own fees, once reported, replace the line, which clears
-- `fee_line_id`: they win, and the typed payout is then ignored.
alter table consignment_site_payout
  add column fee_line_id uuid,
  -- One typed payout per fee line; also the index the foreign key's deletes look rows up by.
  add constraint consignment_site_payout_account_id_fee_line_id_key unique (account_id, fee_line_id),
  add constraint consignment_site_payout_fee_line_fkey
    foreign key (account_id, fee_line_id) references fee_line (account_id, id)
    on delete set null (fee_line_id);

-- Payouts typed before this migration, on sales the marketplace has not reported fees for: the
-- sale's order-level estimated lines give way to the typed payout's line.
with typed as (
  select
    payout.account_id,
    payout.sale_id,
    payout.currency,
    (
      select coalesce(sum(sale_item.sale_price_cents), 0)
      from sale_item
      where sale_item.account_id = payout.account_id and sale_item.sale_id = payout.sale_id
    ) + sale.shipping_charged_cents - payout.payout_cents as fee_cents
  from consignment_site_payout as payout
  join sale on sale.account_id = payout.account_id and sale.id = payout.sale_id
  where not exists (
    select 1
    from fee_line
    where fee_line.account_id = payout.account_id
      and fee_line.sale_id = payout.sale_id
      and fee_line.source = 'actual'
  )
),
cleared as (
  delete from fee_line
  using typed
  where fee_line.account_id = typed.account_id
    and fee_line.sale_id = typed.sale_id
    and fee_line.sale_item_id is null
),
written as (
  insert into fee_line (account_id, sale_id, kind, currency, amount_cents, source, description)
  select
    account_id, sale_id, 'marketplace', currency, fee_cents, 'actual',
    'Fees, from the payout you typed'
  from typed
  returning account_id, sale_id, id
)
update consignment_site_payout as payout
set fee_line_id = written.id
from written
where payout.account_id = written.account_id and payout.sale_id = written.sale_id;
