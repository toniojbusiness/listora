-- "Are you sure?" on the server (docs/features/shop-removal.md, "Before anything is removed").
-- The first tap on something that takes a listing off a shop, or removes an item, a shop or a
-- client from Listora, changes nothing: it is answered with a sentence that says exactly what
-- would happen, and it is noted here. Only the same tap again, a moment later and within a
-- short time, does it. A newer app sends the word the seller typed and needs no row here.
create table removal_confirmation (
  account_id uuid not null references account (id) on delete cascade,
  -- Who tapped: another member's tap never confirms it.
  user_id uuid not null references app_user (id) on delete cascade,
  -- What the tap would do, and to what: its own id, or the shop's name for an unlink.
  action text not null check (action in (
    'end_listing', 'return_item', 'delete_item', 'unlink_shop', 'delete_client', 'delete_account'
  )),
  target text not null check (length(target) between 1 and 64),
  -- When the first tap was answered with the sentence.
  asked_at timestamptz not null default now(),
  primary key (account_id, user_id, action, target)
);
