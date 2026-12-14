-- Clients (docs/features/clients.md): the people whose clothes the seller sells for them
-- (consignment). A client has a number that is theirs for good ("Client 1"), the letters their
-- item codes start with (JR in JR044), a color, and how to reach and pay them. A pickup is the
-- day the seller took a bag of a client's items. An item is the seller's own, a client's, or not
-- sorted yet; a client's item can carry the client's next code and the pickup it came in.

-- The number the account's next client takes. A row appears with the account's first client;
-- the counter only goes up, so a deleted client's number is never given out again.
create table client_sequence (
  account_id uuid primary key references account (id) on delete cascade,
  next_number integer not null default 1 check (next_number between 1 and 1000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger client_sequence_set_updated_at
  before update on client_sequence
  for each row execute function set_updated_at();

create table client (
  id uuid primary key default uuidv7(),
  account_id uuid not null references account (id) on delete cascade,
  -- "Client 1", "Client 2": allocated from client_sequence, never changed, never reused.
  number integer not null check (number >= 1),
  name text not null check (char_length(name) between 1 and 120),
  -- The capitals the client's item codes start with; no two clients of an account share them.
  code_letters text not null check (code_letters ~ '^[A-Z]{2,4}$'),
  -- The number the client's next code takes: one past the highest number used so far.
  next_code_number integer not null default 1 check (next_code_number between 1 and 1000000),
  -- A named shade of the design system, never a hex value, so every app draws the same color.
  color text not null
    check (color in ('coral', 'tangerine', 'sunflower', 'lime', 'emerald', 'teal', 'sky', 'cobalt', 'violet', 'magenta')),
  phone text check (char_length(phone) between 1 and 32),
  email text check (char_length(email) between 3 and 254),
  -- When the client wants to hear how their items are doing.
  update_cadence text not null default 'before_payday'
    check (update_cadence in ('weekly', 'before_payday')),
  -- How the client is paid: a label such as Venmo and a short handle. Never an account, card,
  -- or routing number.
  payout_label text check (char_length(payout_label) between 1 and 40),
  payout_handle text check (char_length(payout_handle) between 1 and 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, id),
  unique (account_id, number),
  unique (account_id, code_letters),
  constraint client_payout_handle_needs_label check (payout_handle is null or payout_label is not null)
);

create trigger client_set_updated_at
  before update on client
  for each row execute function set_updated_at();

create table client_pickup (
  id uuid primary key default uuidv7(),
  account_id uuid not null references account (id) on delete cascade,
  client_id uuid not null,
  -- The day the seller took the items; the client's 90 days count from it.
  picked_up_on date not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, id),
  -- Lets an item's pickup be held to the item's own client.
  unique (account_id, id, client_id),
  foreign key (account_id, client_id) references client (account_id, id) on delete cascade
);

create index client_pickup_client_idx on client_pickup (account_id, client_id, picked_up_on);

create trigger client_pickup_set_updated_at
  before update on client_pickup
  for each row execute function set_updated_at();

-- Whose an item is. Items from before clients are `unsorted` until the seller sorts them; an
-- item only has a client, a client code, a pickup, or a returned date when it is a client's.
-- `sku` stays the system's own code for machine work; `client_code` is the code the seller sees.
alter table inventory_item
  add column ownership text not null default 'unsorted'
    check (ownership in ('unsorted', 'own', 'client')),
  add column client_id uuid,
  -- The client's letters and a number: three digits (JR044), or more without a leading zero.
  add column client_code text check (client_code ~ '^[A-Z]{2,4}([0-9]{3}|[1-9][0-9]{3,5})$'),
  add column pickup_id uuid,
  -- The day the seller gave an unsold item back to its client.
  add column returned_on date,
  add constraint inventory_item_client_whole
    check ((ownership = 'client') = (client_id is not null)),
  add constraint inventory_item_client_code_needs_client
    check (client_code is null or client_id is not null),
  add constraint inventory_item_pickup_needs_client
    check (pickup_id is null or client_id is not null),
  add constraint inventory_item_returned_needs_client
    check (returned_on is null or client_id is not null),
  add constraint inventory_item_account_id_client_id_fkey
    foreign key (account_id, client_id) references client (account_id, id),
  add constraint inventory_item_account_id_pickup_id_client_id_fkey
    foreign key (account_id, pickup_id, client_id)
    references client_pickup (account_id, id, client_id);

-- A code names one item of the account.
create unique index inventory_item_client_code_key on inventory_item (account_id, client_code)
  where client_code is not null;

create index inventory_item_client_idx on inventory_item (account_id, client_id, id)
  where client_id is not null;

create index inventory_item_pickup_idx on inventory_item (account_id, pickup_id)
  where pickup_id is not null;
