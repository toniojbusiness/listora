-- A client's signed agreement (docs/features/clients.md, "The signed agreement"): up to six
-- pages, each a photo (JPEG) or a PDF, kept as private stored objects that only a signed-in
-- request of the client's own account reads, through the API. A page is uploaded first and is
-- part of the agreement once `replaceClientAgreement` names it; until then it has no position.
-- Deleting the client or the account deletes the rows, and the API deletes the stored objects.
create table client_agreement_page (
  id uuid primary key default uuidv7(),
  account_id uuid not null references account (id) on delete cascade,
  client_id uuid not null,
  -- 1 to 6 in the agreement's order; null for a page uploaded and not saved yet.
  position smallint check (position between 1 and 6),
  content_type text not null check (content_type in ('image/jpeg', 'application/pdf')),
  -- The stored object, as the API reads it back: its size and lowercase hex SHA-256.
  byte_size integer not null check (byte_size between 1 and 10485760),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  -- A private key under the account's own prefix; never under `public/`.
  storage_key text not null unique check (storage_key not like 'public/%'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, id),
  foreign key (account_id, client_id) references client (account_id, id) on delete cascade
);

-- One page per place in a client's agreement.
create unique index client_agreement_page_position_key
  on client_agreement_page (account_id, client_id, position)
  where position is not null;

create index client_agreement_page_client_idx
  on client_agreement_page (account_id, client_id, created_at);

create trigger client_agreement_page_set_updated_at
  before update on client_agreement_page
  for each row execute function set_updated_at();
