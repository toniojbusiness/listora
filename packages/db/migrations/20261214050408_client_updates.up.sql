-- Client updates (docs/features/client-updates.md): the update Listora writes for a client is
-- sent by the seller, from their own number or mail. Listora sends nothing and keeps no copy of
-- the words. It keeps how each client wants their update (a text or an email) and a log of the
-- days the seller sent one, which is what says who is due the next.

-- How a client wants their update. A client without a row gets it by text when they have a
-- phone number, else by email.
create table client_update_preference (
  account_id uuid not null references account (id) on delete cascade,
  client_id uuid not null,
  channel text not null check (channel in ('text', 'email')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (account_id, client_id),
  foreign key (account_id, client_id) references client (account_id, id) on delete cascade
);

create trigger client_update_preference_set_updated_at
  before update on client_update_preference
  for each row execute function set_updated_at();

-- The sent log: one row each time the seller sent a client their update, or said they did.
create table client_update_sent (
  id uuid primary key default uuidv7(),
  account_id uuid not null references account (id) on delete cascade,
  client_id uuid not null,
  -- The seller's own day (their time zone) the update went out.
  sent_on date not null,
  -- How it went: the text or the email the app opened, or another way (copied and pasted).
  via text not null check (via in ('text', 'email', 'other')),
  created_at timestamptz not null default now(),
  unique (account_id, id),
  foreign key (account_id, client_id) references client (account_id, id) on delete cascade
);

-- A client's latest update, and their log newest first.
create index client_update_sent_client_idx
  on client_update_sent (account_id, client_id, sent_on desc, created_at desc);
