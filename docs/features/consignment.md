# Consignment money

When a client's item sells, fees and shipping come off first, then the seller and the client
share what is left under the account's deal. This feature holds the deal's terms, the split of
each sale, the monthly statement per client, payouts marked paid, the supplies log, and the
seller's take-home. Listora moves no money: the seller pays each client by hand and marks the
statement paid. Clients and whose each item is are in [clients.md](clients.md). The profit
dashboard, Today's money, and Reports read the same lines to say what the seller keeps
([profit.md](profit.md#what-the-seller-keeps)).

Code: `packages/consignment` (the rules, pure: `terms.ts`, `split.ts`, `lines.ts`,
`statement.ts`, `take-home.ts`, `supplies.ts`, `month.ts`; and `store.ts`, which reads the sales
they are computed from and keeps what was paid), `apps/api/src/consignment` (the routes, the
checks and sentences, the views), the category filter in `apps/api/src/expenses`
(`categorySpendRows`, `SUPPLIES_CATEGORY`), and the refused move in
`apps/api/src/clients/routes.ts` (`translateMoveError`). The screens are the app's
`ConsignmentFeature` ([The screens](#the-screens)), wired in
`AppFeature/AppDependencies+Consignment.swift`, and the split's place on a sale's screen in
`SalesFeature` (`SaleSplitEntry`). No AI and no marketplace call is involved.

## The split

One sold item of a client, in integer cents (`splitNet`, `itemNets`, `saleLines`):

- **Fees and shipping come off first.** The item's net is its sale price plus its share of the
  shipping the buyer paid, minus its share of the fees and of the shipping cost (the labels the
  marketplace deducted and the ones bought outside the payout). The shares are
  `soldItemMoney`'s, the same the sale screen, the profit dashboard, and Reports use
  ([sales.md](sales.md#payout-profit-and-roi)), so every screen agrees to the cent. The item's
  cost plays no part: a client's item cost the seller nothing.
- **Then the deal.** The client gets 40% of the net and the seller keeps 60%. When the item's
  own sale price is strictly over $150.00, the net is shared 50/50: $150.00 is 60/40, $150.01 is
  50/50. The test is on the sale price, not on the net.
- **A bundle is split item by item.** Each item is tested by itself, never the order's total:
  $90 and $80 in one $170 order both stay 60/40. Each takes its own share of the order's fees.
- **Rounding.** The client's share is rounded half up to the cent, in whole-number arithmetic;
  the seller's share is the rest, so the two always add up to the net.
- **A loss is the seller's.** A net of zero or less gives the client $0.

The examples the seller approved: a $100 sale with $10 of fees is $36 to the client and $54 to
the seller; a $200 sale with $20 of fees is $90 each.

## The terms

The deal is one for the whole account, and it is data: `consignment_terms` holds a row per
version with the day it took effect. An item falls under the latest version that took effect on
or before the day it sold (`termsOn`), so a new agreement adds a row and items sold before it
keep the terms they sold under. Until an account records a version, every sale is under the
standard deal (`STANDARD_TERMS`: 40% to the client, 50% over $150.00, a return after payout
taken off the next statement), which is no row and cannot be deleted.

A version also says what a return does once its sale was paid out (`return_after_payout`):
`deduct_from_next`, or `seller_covers`. The seller was not sure of this rule, so it is a field
of the terms rather than code: changing it is one new version. The policy is the one in effect
on the day of the return, not the day of the sale.

`listConsignmentTerms` lists the standard deal and the versions, marking the one in effect
today; `createConsignmentTerms` adds a version (a day that already has one is `409`);
`deleteConsignmentTerms` removes one. Neither changes a line already paid.

## Statements

A statement is one client's month (`YYYY-MM`, in the seller's time zone, sent as `timeZone`
like Reports' year).

- **Computed on read.** An open statement has no row. Its lines are computed from `sale`,
  `sale_item`, and `fee_line` each time (`loadOpenLines`), so the sales code has no hook and an
  open statement always shows today's fees. Only sales that stand count (detected, confirmed,
  or shipped); a sale canceled or returned before it was paid simply has no line.
- **A sale from before the client's sales count is the seller's own.** A sale counts for a
  client only when it sold at or after the moment the client's sales count from
  (`SOLD_FOR_CLIENT` in `@listora/sales`, [below](#from-when-a-clients-sales-count)): for a
  client the seller adds, the moment it was added. Every query that says whose a sale is
  selects `SALE_CLIENT_ID`, never the item's `client_id` alone: `loadSaleRows` here (the split
  on a sale, statements, payday, take-home, the backup's money columns, the client update) and
  the sold items of the profit dashboard, Today's money, and Reports (`soldItemRows`,
  `salesExportRows`), where such a sale also keeps the item's own cost. So sorting old stock to
  a client (the items an [account import](account-import.md) leaves in To sort) never turns a
  past sale into money owed: that sale has no line and stays in the seller's own profit, as it
  was the day it sold.
- **An item with no sale has no line.** A garment that sold outside Depop, which Listora
  brought in from a listing the seller marked as sold by hand
  ([sales.md](sales.md#sold-outside-the-marketplace)), is a sold item with no sale: Listora
  knows no price for it and makes none up. Every line comes from a sale, so it has none: it
  counts for nothing in what the client is owed, in payday, and in take-home, and no statement
  can be paid for it. It has no sold day either, so it is never placed before or after the day
  its client's sales count from. Once a sale is recorded on it (the same garment's sale on
  another marketplace, or the sale the seller records with where it sold and for how much), it
  is a line like any other, by that sale's day and price.
- **What a month holds.** Every line not paid yet that fell on or before the month's last day
  (`linesThrough`). What an earlier month left unpaid is carried onto it and marked
  `carriedOver`: a sale recorded late, a return after payout, a month whose total was nothing
  to pay. So nothing is left behind, and marking a month paid settles everything through it.
- **Frozen when paid.** `payClientStatement` writes the statement, its lines as they were shown
  (`consignment_statement_line`), and the payout of their total with the client's payout method
  as it was that day (`consignment_payout`). A paid statement never changes: later fees, a
  changed profile, or new terms leave it as it was paid. The request carries the total the
  seller saw (`expectedTotal`); if the statement changed since, the answer is
  `409 version_conflict` and nothing is paid, so the amount paid is always the amount shown.
  The day it was paid and its note can be corrected afterwards without undoing the payout
  (`correctClientStatementPayout`, `PATCH` on the payout: the same rules for the day as paying,
  an empty note removes it); the amount, the method, and the lines cannot. A sale on a paid
  statement can still have its figures corrected ([sales.md](sales.md#correcting-a-sale)): the
  statement stays as it was paid, and the seller is told by how much the client's share differs
  before she confirms with the typed word. On the website a paid statement's page has "Edit day
  or note" beside "Undo payout" (`PayoutEditDialog`): the amount is shown and has no field, and
  only the day or the note that differs is sent.
- **What stops a payout** (`payBlocker`, with a sentence the app shows as given): no line; a
  line still from estimated fees; a total of zero or less, which carries to the next statement.
- **Paid in order.** A month on or before the client's latest paid month is closed: `paid`
  when it was marked itself, `settled` when a later month's payout covered it. A sale recorded
  for such a month goes onto the next open statement.
- **Undo.** `undoClientStatementPayout` deletes a payout marked by mistake; the statement is
  open again and computed from the sales as they are now. Only the client's latest paid
  statement can be undone, because a later one may hold the return of a sale it paid.
- **Lists.** `listClientStatements` gives a client's open months (from the first month with an
  unpaid line through the current one) and the paid ones; `getPayday` gives every client's
  statement for a month, by client number, with the totals owed and already paid.

### From when a client's sales count

Each client has its own moment its sales count from, and one rule reads it
(`SOLD_FOR_CLIENT`: `coalesce(client.sales_count_from, client.created_at) <= sale.sold_at`).

- **A client the seller adds** has none of its own (`sales_count_from` is null): its sales
  count from the moment it was added, to the second. A sale an hour before she added the
  client is hers.
- **A client an import makes** from a code on her listings
  ([imports.md](imports.md#from-when-a-clients-sales-count)) counts from the first of the
  month the import made it in, in the seller's time zone: that month's sales of its items have
  lines, and every earlier month stays the seller's own.
- **Moved by the operator**, for a seller who asks: `setClientSalesFrom` (`@listora/db`,
  `client-sales-from.ts`) sets a day on the seller's calendar, or puts the client back to the
  moment it was added. Nothing else is written: the statements are computed from the sales
  each time they are read, so from the next read the sales from that day on are on the
  client's open statements, and the ones before it are not. One move is refused: to a day
  after a sale already paid out to the client, whose payout would then be for a sale the
  client no longer has (undo the payout first).

  ```sh
  npm run admin -- client-sales-from list --account <account id>
  npm run admin -- client-sales-from set --account <account id> --client 2 \
    --day 2026-12-01 --time-zone America/New_York --actor <name> --reason <text>
  npm run admin -- client-sales-from set --account <account id> --client 2 --when-added \
    --actor <name> --reason <text>
  ```

  The commands name a client by number and print days and counts only (how many of the
  client's sold items count before and after). Each move is in the account's audit log
  (`client.sales_count_from_changed`) and the operator log (`client_sales_from_changed`).

When a client has a day of its own, `client.sales_count_from_day` keeps it as the seller's
calendar had it, and the client's page says it in the server's words (`Client.salesCountFrom`,
`Client.salesNote`): "This client's sales count from December 1, 2026. Earlier sales stay
yours." `created_at` stays the moment the client was added, which the client updates count a
client's time from ([client-updates.md](client-updates.md)).

The migration (`20261216053717_imported_client_codes`) set no day on any client: every client
that existed counts sales exactly as before.

### Estimated fees

Fees are the marketplace's own only where its API reports them; elsewhere `fee_line` holds the
fee table's estimate, or nothing ([sales.md](sales.md#fee-lines)). A line says where its fees
come from (`basis`):

- `marketplace`: the marketplace's own fee lines.
- `estimated`: only the estimate, or no fee line at all. The app shows the line as estimated,
  and its statement cannot be marked paid.
- `entered`: the seller typed the payout the marketplace showed for the order
  (`setSaleSitePayout`). The line is then final.

**A typed payout becomes the sale's fees** (`saveSitePayout`). The sale's order-level fee lines
(the estimate, or an earlier typed payout) are replaced by one `actual` line, "Fees, from the
payout you typed": what the buyer paid (the sale prices plus the shipping charged) minus the
payout. It is written with the sales code's own `replaceWithActualFees`, under the sale's lock,
and `consignment_site_payout.fee_line_id` names the line. So the statement, the sale screen,
the profit dashboard, and Reports read the same fee lines and agree to the cent: the sale's
payout is the one typed, each item of a bundle takes its share of the fees by sale price, and a
label bought outside the payout still comes off. A payout of everything the buyer paid is a fee
line of $0, which says the fees are known and are none.

The payout is the whole order's, as the marketplace shows it, from $0 to what the buyer paid.
It is refused for a sale with no client's item, one that no longer stands, one whose fees the
marketplace reported itself, and one already on a paid statement. When the marketplace reports
the fees after a payout was typed, its lines replace the typed one (the `sale_fees` job,
[sales.md](sales.md#fee-lines)), which clears `fee_line_id`: the marketplace's fees win, the
lines are `marketplace`, and the typed payout no longer counts or shows. `clearSaleSitePayout`
puts the fee table's estimate for the day of the sale back (`recordEstimatedFees`), unless the
marketplace's own fees already replaced the typed line.

### A return after payout

When a sale on a paid statement is returned or canceled, the next open statement carries a
`return` line dated the day of the return (`returnLine`): the paid line's amounts, negated. It
takes the client's share back and the seller's too, so the seller's take-home loses the sale.
Under `seller_covers` the client's share of the line is $0 and the seller bears the whole net.
The line is frozen with the statement it is paid on, so a return is taken off once. A return
larger than the month's sales leaves nothing to pay and carries on until later sales cover it.

### An item with a paid-out sale stays its client's

The rule the clients groundwork left open: an item with a sale already paid out to its client
cannot be moved to another client or to the seller's own. The payout was made to that client,
and a later return has to come off that client's statement; moving the item would leave money
paid to someone the item no longer belongs to. `setItemsOwner` answers
`409 invalid_state_transition` with "JR044 has a sale that was already paid out to Client 1,
so it stays theirs. To move it, undo that payout first.", and moves none of the request's
items. The database holds the rule whatever writes the row (the trigger
`inventory_item_paid_out_stays`). What still moves: an item whose sale is not paid yet (its line
follows it to the new client's statement when that client was added before it sold, and
otherwise the sale becomes the seller's own), a move within the client (to another pickup), and
any item once its payout is undone.

### Locks

Marking a statement paid takes the client's row, then that client's sold items in id order
(`lockClientSoldItems`), the same order every change of an item's owner takes them
([clients.md](clients.md#codes)). Typing a sale's payout takes the sale's items. So a line is
never frozen while its item changes hands or its payout is being typed, and two payouts of one
statement cannot both land (`consignment_statement_account_id_client_id_month_key`, and one
line per sold item, `consignment_statement_line_sale_item_key`).

## Supplies and take-home

- **Supplies.** A supplies purchase is an expense ([expenses.md](expenses.md)) recorded with
  `createExpense` under the category `Supplies`. `getSuppliesLog` reads a month's expenses of
  that category, whatever its case (`categorySpendRows`): the entries, their total, the days
  supplies were bought on, and, over the year up to the month's end, the last restock day and
  the average gap between restock days. In the app a tap on a purchase, and on the website the
  Edit beside it, opens it to change (`replaceExpense`, kept under the same category): the Add
  form filled in, "Save changes" off until something differs, and a line that the change is in
  her Listora records and take-home only.
- **Take-home** (`getTakeHome`, `takeHome`): what the seller keeps of the clients' items sold
  in the month, plus the profit of the seller's own and unsorted items (their net less their
  cost), minus the month's supplies. A sale counts in the month it sold, paid out or not; the
  return of a paid sale counts against the month it came back in. It is marked `estimated` while
  any sale it counts has estimated fees. Other expenses (miles, parking) are not taken off: the
  seller's only cost of the consignment business is supplies.

## The API

Tag `consignment` (`packages/api-contract/paths/consignment.yaml`): `listConsignmentTerms`,
`createConsignmentTerms`, `deleteConsignmentTerms`, `getSaleSplit`, `setSaleSitePayout`,
`clearSaleSitePayout`, `listClientStatements`, `getClientStatement`, `payClientStatement`,
`undoClientStatementPayout`, `getPayday`, `getTakeHome`, `getSuppliesLog`. Sentences and math
are the server's, so the iPad, the iPhone, and the later web app show the same words and
numbers. Another account's client, sale, or terms are `404`. Nothing here writes to a
marketplace, so read-only connections ([read-only.md](read-only.md)) need no check.

Other backend code reads the same money from `@listora/consignment`: `loadOpenLines` (what is
not paid yet), `loadMonthLines` (what a month earned, for a client or all), `loadPaidStatements`,
and `loadPaidLines`.

## The screens

`ConsignmentFeature` draws every amount and sentence as the server sent it and computes none.
It follows the window's width like the rest of the app, so it is the same on an iPad, an
iPhone, and later the web.

- **The split on a sale** (`SaleSplitSection`, shown on the sale's screen through the Sales
  feature's `saleSplit` slot, since a feature never imports another). Under "Fees and profit",
  each client's item of the sale: what was left after fees and shipping, the client's share
  with its rate and code, and the seller's share. While the fees are an estimate a banner says
  so and "Type the payout" takes the payout the site showed (`SitePayoutSheet`); once typed,
  the split is final, the sale's own fees and payout above follow, and "Change" or "Go back to
  the estimate" stay until the line is on a paid statement, which it then names. A return after
  payout shows as its own line. A sale with no client's item shows no split and the section
  takes no room. For a sale that has one, its place is held while the split is read, and a
  read that failed says so with Try again. The section is a stack that is always there, even
  empty, because the read hangs on it: around content that is not there yet a `Group` gives the
  read no view to start from, and the split never loaded. For a client's sale the sale's profit
  reads "Profit before the split", since it is the whole sale's, and its row in Sales reads
  "Before split".
- **Money** (Settings > Business > Money, `MoneyView`), one month at a time with a step to the
  months before, never past this month; two columns in a wide window:
  - **Your take-home**: the seller's share of the clients' items, the profit of their own,
    supplies off, and the take-home, marked estimated while a sale it counts is. It says that
    the profit dashboard, Today, and Reports show what the seller keeps too, before supplies
    ([profit.md](profit.md#what-the-seller-keeps)).
  - **Payday**: what is owed and already paid, and each client by number with their color, how
    they are paid, and where their statement stands ("Owed", "1 estimated", "Paid Dec 5",
    "Nothing owed", "Settled in December"). A row opens the statement.
  - **Supplies**: the month's spend and restock pace; it opens the log (`SuppliesView`), where
    a purchase is added (its day within the month shown, what was bought, the amount) and one
    recorded by mistake is swiped away.
- **A statement** (`StatementView`): the client's heading, the totals (sold, fees and shipping,
  left to share, the client's share, the seller's), then each line with its code, day, and
  marketplace, the sum in a sentence, and its marks (estimated fees, carried over, return). A
  line still from estimated fees has "Type the payout <site> showed" right on it. The server's
  reason a statement can't be paid shows as given, and "Mark paid" is offered only without one:
  it asks for the day (today to start with, never later) and an optional note, and sends the
  total as shown, so a statement that changed meanwhile is refused, read again, and shows its
  new total. A retry of the same payment reuses its Idempotency-Key. A paid statement shows how
  and when it was paid and offers "Edit day or note" (`PayoutEditSheet`: the amount is shown and
  stays as it was paid, and only the day or the note that differs is sent, an emptied note
  removing it) and "Undo payout", which asks first. A line opens its sale.
- **A client's page** (the `money` section of `ClientPageSections`): for one client, what they
  are owed now and their statements, newest first; for "Everyone", this month's owed total and
  take-home with the way to Money; nothing for the seller's own and unsorted items.
- **Settings' Money row** says what needs the seller: sold items waiting for their site's
  payout (marked "Needs attention"), else what is owed or was paid this month.

## Local development

Nothing to switch on and no credential.

- `apps/api/src/clients/sales-from.int.test.ts`, on Postgres through the API: a client the
  seller added counts from the moment it was added; its day moved to the first of the month
  (the sale earlier that day counts, 6:30 pm on the last day of the month before in the
  seller's time zone does not), moved again, and put back; another client untouched; a move
  past a paid-out sale refused until the payout is undone.
  `apps/admin/src/client-sales-from.int.test.ts` has the commands, and
  `packages/shared/src/zoned-time.test.ts` the first moment of a day and of a month in a time
  zone (clock changes, a skipped midnight).
- `packages/consignment/src/*.test.ts`: the golden cases. The $100 and $200 examples, exactly
  $150.00 and $150.01, a bundle, rounding that always adds up (every net and rate), a negative
  net, estimated fees flagged and a typed payout standing in for them, a return after payout
  under both policies, the terms of the day, what a month's statement holds, what stops a
  payout, the open months, take-home, and the restock pace.
- `packages/e2e/src/consignment-seed.int.test.ts`: on the real local stack, the UI tests' seed
  (`POST /consignment/sale` on the control endpoint, `seedClientSale`: a client of its own with
  one item sold on Poshmark, its fees an estimate), the payout typed, and the statement paid.
- The app: `ConsignmentFeatureTests` (the month and day arithmetic, the wording, and each model
  against a scripted service: reads, the payout typed, marking paid with its total and key,
  a changed statement, undo, supplies, signed out), `SalesFeatureTests`' `SaleSplitSlotTests`,
  and `ConsignmentMoneyUITests` against the local stack (the split on the sale made final, the
  statement marked paid, a supplies purchase, the take-home; and an estimated statement that
  waits for its site's payout).
- `apps/api/src/consignment/consignment.int.test.ts`: the API on a real Postgres. A sale's
  split, a statement with a carried line and a sale at 10 pm on the month's last day, the
  payout refused on a stale total, the paid statement frozen, a typed payout as the sale's own
  fees (alone, in a bundle, cleared, and replaced by the marketplace's), a return after payout
  on the next statement and taken off once, undo in order, the item that stays its client's (by
  the API and by the database), a payout and a move racing, two payouts racing, the terms'
  versions, payday, supplies, take-home, an unlinked marketplace's paid line kept, and other
  accounts kept out.

## Data

Migration `20261214022756_consignment`.

- `consignment_terms`: `effective_from` (one version per day), `client_share_basis_points`,
  `high_value_threshold_cents`, `high_value_client_share_basis_points`, and
  `return_after_payout` (`CONSIGNMENT_RETURN_POLICIES`).
- `consignment_site_payout`: `sale_id` and the `payout_cents` the seller typed; it goes with
  its sale. `fee_line_id` (migration `20261214034855_site_payout_fee_line`, which also turns the
  payouts typed before it into fee lines) is the sale's fee line the payout was written as,
  null once the marketplace's own fees replaced it.
- `consignment_statement`: a statement marked paid, one per client and `month` (`YYYY-MM`),
  with the `time_zone` its days were counted in. A client with one cannot be deleted.
- `consignment_statement_line`: a paid statement's line, `kind` (`CONSIGNMENT_LINE_KINDS`) with
  the day, the item's code and title as they were, each amount, the rate, both shares, and
  `basis` (`CONSIGNMENT_PAID_LINE_BASES`; never estimated). The shares add up to the net and the
  net to its parts (two CHECKs). Its sale and item references go null when the marketplace is
  unlinked ([privacy.md](privacy.md#unlinking-a-marketplace)); the line stays.
- `consignment_payout`: the statement's `paid_on`, `amount_cents` (more than zero), the client's
  `method_label` and `method_handle` that day, and a `note`.
- The trigger `inventory_item_paid_out_stays` on `inventory_item.client_id`.
- `client.sales_count_from` and `client.sales_count_from_day` (migration
  `20261216053717_imported_client_codes`): the moment a client's sales count from and its day,
  both null for a client that counts from the moment it was added.

Everything goes with the account when it is deleted (foreign-key cascade). A payout's method is
a label and a handle, never an account or card number, as on the client's profile.

## Open items

- **The deal's terms have no screen.** The API lists, adds, and deletes versions
  (`listConsignmentTerms`); the app shows each line's rate but not the terms, and the one
  deal is the standard one until a version is recorded through the API.
- **Dynamic Type and the iPad pass.** The money screens were laid out for both widths but not
  yet seen at the largest text size or on an iPad simulator.
- **A client who owes and has nothing left to sell.** A return after payout with no later sale
  stays on the open statement; there is no way to mark it settled by hand.
- **A sale from before its client's sales count** has no line. The operator can move the
  client's day back ([above](#from-when-a-clients-sales-count)); the app has no screen for it
  yet (`Client.salesCountFrom` is read only).
- **Supplies in the expenses list.** `listExpenses` takes no category yet; the supplies log has
  its own endpoint.
- **Legal and tax** (sales tax, year-end forms for clients) are out of scope: Listora keeps
  records only.
