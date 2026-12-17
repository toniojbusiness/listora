-- The seller can set a client's next code herself (docs/features/clients.md, "A next code the
-- seller set"): the number is kept here, and the next code is the first one not in use at or
-- after it. Null, as for every client today: the next code follows the highest code on the
-- client's items. Schema only: no row of any table changes, and no client gets a number.
alter table client
  add column next_code_from integer check (next_code_from between 1 and 999999);
