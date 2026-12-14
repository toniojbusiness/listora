-- Consignment money (docs/features/consignment.md): the deal's terms, the payout a marketplace
-- showed for a sale whose fees Listora only estimates, and the statements the seller marked
-- paid, with their lines frozen as paid and the payout that settled them. A statement that is
-- not paid has no row: its lines are computed from the sales each time it is read.

-- The account's deal, by the day each version took effect. An account with no row effective on
-- a day is under Listora's standard deal (STANDARD_TERMS in @listora/consignment).
create table consignment_terms (
  id uuid primary key default uuidv7(),
  account_id uuid not null references account (id) on delete cascade,
  -- The first day sold items fall under these terms.
  effective_from date not null,
  -- The client's part of what is left after fees and shipping: 4000 is 40%.
  client_share_basis_points integer not null check (client_share_basis_points between 0 and 10000),
  -- An item whose own sale price is over this takes the high-value share instead.
  high_value_threshold_cents bigint not null check (high_value_threshold_cents >= 0),
  high_value_client_share_basis_points integer not null
    check (high_value_client_share_basis_points between 0 and 10000),
  currency currency_code not null default 'USD',
  -- What a return does once its sale was paid out: it comes off the client's next statement,
  -- or the seller covers it.
  return_after_payout text not null default 'deduct_from_next'
    check (return_after_payout in ('deduct_from_next', 'seller_covers')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, id),
  unique (account_id, effective_from)
);

create trigger consignment_terms_set_updated_at
  before update on consignment_terms
  for each row execute function set_updated_at();

-- The payout the marketplace showed the seller for an order, typed in by the seller. It stands
-- in for the order's fees while Listora has only an estimate of them.
create table consignment_site_payout (
  account_id uuid not null references account (id) on delete cascade,
  sale_id uuid not null,
  currency currency_code not null default 'USD',
  payout_cents bigint not null check (payout_cents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (account_id, sale_id),
  foreign key (account_id, sale_id) references sale (account_id, id) on delete cascade
);

create trigger consignment_site_payout_set_updated_at
  before update on consignment_site_payout
  for each row execute function set_updated_at();

-- A client's statement the seller marked paid. It settles every line not paid before that fell
-- on or before the last day of its month.
create table consignment_statement (
  id uuid primary key default uuidv7(),
  account_id uuid not null references account (id) on delete cascade,
  client_id uuid not null,
  -- The calendar month it closes, as YYYY-MM.
  month text not null check (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  -- The seller's time zone its days were counted in.
  time_zone text not null check (char_length(time_zone) between 1 and 64),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, id),
  -- Lets a line be held to its statement's client.
  unique (account_id, id, client_id),
  -- One paid statement per client and month.
  unique (account_id, client_id, month),
  -- A client with a paid statement stays.
  foreign key (account_id, client_id) references client (account_id, id)
);

create trigger consignment_statement_set_updated_at
  before update on consignment_statement
  for each row execute function set_updated_at();

-- A line of a paid statement, frozen as it was paid: a sold item's split, or the return of a
-- sale paid on an earlier statement (its amounts negative). It keeps what it needs to be read
-- without its sale or item, which go when their marketplace is unlinked.
create table consignment_statement_line (
  id uuid primary key default uuidv7(),
  account_id uuid not null references account (id) on delete cascade,
  statement_id uuid not null,
  client_id uuid not null,
  kind text not null check (kind in ('sale', 'return')),
  sale_id uuid,
  sale_item_id uuid,
  item_id uuid,
  -- The day it sold or, for a return, the day it was returned, in the statement's time zone.
  occurred_on date not null,
  marketplace marketplace_id not null,
  client_code text,
  title text,
  currency currency_code not null default 'USD',
  sale_price_cents bigint not null,
  -- The item's share of the shipping the buyer paid.
  shipping_charged_cents bigint not null,
  -- Its share of the fees, labels left out.
  fees_cents bigint not null,
  -- Its share of the labels: the ones the marketplace deducted and the ones bought outside.
  shipping_cents bigint not null,
  -- What is left to share.
  net_cents bigint not null,
  client_share_basis_points integer not null check (client_share_basis_points between 0 and 10000),
  client_share_cents bigint not null,
  seller_share_cents bigint not null,
  -- Where the fees came from: the marketplace's own, or the payout the seller typed. A line
  -- from estimated fees is never frozen.
  basis text not null check (basis in ('marketplace', 'entered')),
  created_at timestamptz not null default now(),
  unique (account_id, id),
  constraint consignment_statement_line_net_whole
    check (net_cents = sale_price_cents + shipping_charged_cents - fees_cents - shipping_cents),
  -- The two shares always add up to what there was to share.
  constraint consignment_statement_line_shares_whole
    check (client_share_cents + seller_share_cents = net_cents),
  foreign key (account_id, statement_id, client_id)
    references consignment_statement (account_id, id, client_id) on delete cascade,
  foreign key (account_id, sale_id, sale_item_id) references sale_item (account_id, sale_id, id)
    on delete set null (sale_id, sale_item_id),
  foreign key (account_id, item_id) references inventory_item (account_id, id)
    on delete set null (item_id)
);

-- A sold item is paid once, and its return taken off once.
create unique index consignment_statement_line_sale_item_key
  on consignment_statement_line (account_id, sale_item_id, kind)
  where sale_item_id is not null;

create index consignment_statement_line_statement_idx
  on consignment_statement_line (account_id, statement_id);

create index consignment_statement_line_item_idx
  on consignment_statement_line (account_id, item_id)
  where item_id is not null;

-- The month's lines, for the seller's take-home.
create index consignment_statement_line_day_idx
  on consignment_statement_line (account_id, occurred_on);

-- How and when a statement was paid. The method is the client's as it was that day.
create table consignment_payout (
  id uuid primary key default uuidv7(),
  account_id uuid not null references account (id) on delete cascade,
  statement_id uuid not null,
  paid_on date not null,
  currency currency_code not null default 'USD',
  amount_cents bigint not null check (amount_cents > 0),
  method_label text check (char_length(method_label) between 1 and 40),
  method_handle text check (char_length(method_handle) between 1 and 80),
  note text check (char_length(note) between 1 and 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, id),
  -- A statement is paid once.
  unique (account_id, statement_id),
  foreign key (account_id, statement_id) references consignment_statement (account_id, id)
    on delete cascade
);

create trigger consignment_payout_set_updated_at
  before update on consignment_payout
  for each row execute function set_updated_at();

-- An item with a sale that was paid out to its client stays that client's: moving it would
-- leave a payout made to someone the item no longer belongs to. Undoing the payout frees it.
create function refuse_paid_out_item_move() returns trigger
language plpgsql as $$
begin
  if exists (
    select 1
    from consignment_statement_line line
    where line.account_id = old.account_id
      and line.item_id = old.id
      and line.client_id = old.client_id
  ) then
    raise exception 'item % has a sale that was paid out to its client, so it stays theirs', old.id
      using errcode = 'check_violation', constraint = 'inventory_item_paid_out_stays';
  end if;
  return new;
end;
$$;

create trigger inventory_item_paid_out_stays
  before update of client_id on inventory_item
  for each row
  when (old.client_id is not null and old.client_id is distinct from new.client_id)
  execute function refuse_paid_out_item_move();
