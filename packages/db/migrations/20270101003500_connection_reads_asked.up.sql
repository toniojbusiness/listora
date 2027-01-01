-- When the seller last asked for a shop to be read: linked it by signing in, or tapped to import
-- its listings (docs/features/verified-features.md, "A connection from before the switch"). Null
-- for a connection made before this: where a shop's reads wait for her, nothing of it is read by
-- itself until she asks. A new, empty column only: no row is read or changed by this.
alter table marketplace_connection add column reads_asked_at timestamptz;
