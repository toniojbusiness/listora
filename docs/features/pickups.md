# Pickups and the 90-day clock

A client's items stay with the seller for 90 days from the day of their pickup. This feature
shows each pickup's "finish listing by" day (pickup day plus 14 days) and "goes back on" day
(pickup day plus 90), each item's days left, a heads-up around day 75, and the "Give back" list
at day 90, where the seller marks an item returned and its listing comes down.

Not built yet: piece P2 of the consignment build fills this doc in. The pickup itself (its day,
its client, the items that came in it) and `inventory_item.returned_on` already exist; see
[clients.md](clients.md).
