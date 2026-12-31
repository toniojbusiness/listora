# Today

The app's home: the first tab has the sold orders to pack and to ship, each with its buttons, the
listings a sale left for sale elsewhere, whatever else needs the seller today, most urgent first,
each with one action that opens the right screen, and how this week's sales compare with last
week's. Once a day, at the seller's chosen time, a morning summary notification says the same.
The rules and queries are `@listora/today` (`packages/today`); the endpoint is
`apps/api/src/today`, the notification job `apps/worker/src/features/today-summary.ts`, and the
screen the `TodayFeature` package (`apps/ios/Packages/Features/Sources/TodayFeature`).

## Sold items

Asked for by the seller (2026-12-31): work through many orders from Today, without opening each
one. `getToday` answers `orders`, every sold order by where it stands, and the app and the website
draw them first:

| Section       | Holds                                                                                   | Buttons on each order           |
| ------------- | --------------------------------------------------------------------------------------- | ------------------------------- |
| **To Pack**   | Sold and not packed                                                                     | Pack, Already Shipped           |
| **To Ship**   | Packed, however it was packed, and not shipped                                          | Already Shipped, Undo           |
| **Completed** | Shipped within the last day, folded away; Sales keeps every order, and its undo with it | Undo (when she said it shipped) |

- **One order, one row** (`TodayOrder`): the photo, the title and size, its code and bin, the shop,
  the day it sold and for how much, where it stands in the server's words, and its ship-by date
  when the shop gives one. A bundle is one row that lists its items: they ship together.
- **One tap, no question.** Pack (`markSalePacked`), Already Shipped (`markSaleShipped`), and the two
  undos (`undoSalePacked`, `undoSaleShipped`) ask nothing and need no scan. Undo is offered right
  after a tap and stays on the order: in its section, on the sale's page, and on the item's page.
- **Listora's own record only.** None of the four tells a marketplace anything, queues an
  operation, or changes a listing. She still ships, and marks it shipped, on the shop as before.
- **An undo gives back exactly what was there.** Undoing Pack removes the package and leaves what was
  pulled and the label as they were. Undoing Shipped gives the sale its status and its label cost
  back, and each item its status, from the `item.shipped` line of its history (`undoShipped` in
  `@listora/sales`); an order that was packed is packed again. A package with a photo is unpacked
  from the package itself, which asks first, since the photo goes with it. A shipping the shop's own
  order page reported is not hers to undo.
- **Where an order stands** is worked out from what is already kept (`describeFulfillment` in
  `@listora/pack-check`): the sale's status, its package (`sale_pack`), and who marked it shipped.
  `Sale.fulfillment` and `Item.saleSummary.fulfillment` say the same, with what is allowed now, so
  every screen shows the same buttons.
- **Which orders**: the to-ship list's own rule (`isPackOrder`,
  [pack-check.md](pack-check.md#the-to-ship-list)), whether Pack check is on or not, with an item
  still sold in Listora; the soonest ship-by date first, then the one sold longest ago, at most 200.
- **Many at once.** Thirty orders are thirty short rows on one screen
  (`testThirtyOrdersAreOnOnePageWithTheirButtons`, `orders.spec.ts`); past 40 in a section the app
  shows the rest behind "Show N more".
- **The installed app** knows no `orders`: it keeps its `ship` cards, one per item, which are still
  sent. A client that shows the sections leaves the `ship` and `delist` cards out.

### Marketplace issues

A listing Listora could not end after a sale is no part of packing. `getToday` answers them as
`issues` (`runIssues` in `packages/today/src/issues.ts`), drawn in a section of their own above the
orders, since the item can sell a second time while she packs: "Wool coat: Still for sale on Poshmark", with why, and one button.

- **Retry** where the end failed (`retryOperation`); **Open task** where she has to end it herself or
  is asked whether to ([shop-removal.md](shop-removal.md#still-for-sale-the-task)); else the item.
  The website has no tasks screen, so there it opens the item.
- An issue holds up neither Pack nor Already Shipped, and stays after the order shipped until the
  listing is ended, she answers, or the sale is undone. After Retry it stays, saying what is
  happening, until the shop confirms the end.
- A removal that goes as it should is never one ([auto-delist.md](auto-delist.md)).

### The sold item's page

Once an item sold, its own screen leads with its order: where it stands, its code and bin, and the
same buttons; then a short warning with Retry for a listing still for sale elsewhere. Its shops,
their listings, and their settings are folded away under one row, and Print sticker moves down. A
sold item with no sale in Listora leads with Mark as sold instead
([sales.md](sales.md#on-the-iphone)); the website has it too.

## How it works

`getToday` (`GET /v1/today`) computes the summary on every request from the tables that already
hold the truth: a few plain, indexed queries per account (`loadToday` in `summary.ts`), turned
into cards by pure rules (`cards.ts`). It calls no AI and no marketplace, so the app asks for it
each time the screen appears. There is no stored card state: a card exists only while its work is
not done, so it is gone from the next summary once the work is finished.

| Card              | Shown for                                                                                                                                                                                                                              | Urgency                                                                                      | Action                    |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------- |
| `delist`          | A delist run Listora could not finish by itself, from its computed per-marketplace truth ([auto-delist.md](auto-delist.md)): it needs the seller, or is still under way 10 minutes after the sale; not for a canceled or returned sale | `urgent` while it waits for the seller (`attention_needed`), `high` while it is only late    | The item screen           |
| `ship`            | An item sold in a sale not yet shipped (`detected`, `confirmed`) whose item is `sold` or `sold_pending_delist`, never one from the sales history ([sales.md](sales.md#sales-history)); Mark shipped on the sale screen finishes it     | `urgent` with the ship-by date a day away or past, `high` within 3 days (or undated after 2) | The sale screen           |
| `sold_unrecorded` | A listing its marketplace shows as sold while Listora has no sale of its item ([imports.md](imports.md#listings-that-left-the-shop)): the seller marked it as sold there by hand, because it sold somewhere else                       | `high`                                                                                       | The item screen           |
| `reconnect`       | A connection only the seller can fix: `reauth_required` or `revoked` ([connections.md](connections.md))                                                                                                                                | `high`                                                                                       | The marketplaces screen   |
| `sales_unchecked` | A working shop whose sales Listora last checked more than a day ago, or never, a day after it was linked ([below](#sales-not-checked-for-a-day)); one card per shop, gone with the next check that gets through                        | `high`                                                                                       | The marketplaces screen   |
| `review_drafts`   | Items in `draft` not given back to a client, as one card with the count                                                                                                                                                                | `normal`                                                                                     | The drafts (Add Item tab) |

A client's pickup has cards of its own, one per pickup: `give_back` (items still unsold when
its 90 days ended, `high`), `finish_listing` (items not listed yet as its 2 weeks run out,
`normal` then `high`), and `pickup_heads_up` (unsold items from day 75, `normal`). Each opens
that client's pickups. Their rules are in [pickups.md](pickups.md#todays-cards); within one
urgency they come after `sales_unchecked` and before `review_drafts`, in that order.

- **Sold, with no sale.** "Where did Plaid skirt sell?", with "Depop shows its listing as sold,
  but Listora has no sale for it. Open it and tap Mark as sold to say where it sold. If it didn't
  sell, relist it on Depop." It is `high`, not `normal`: the item may still be for sale on
  another marketplace, and a client's earnings wait on the sale. The card is there when
  (`soldUnrecordedFacts`):
  - a read of the listing's own page found it sold while its item had no sale, it still says
    sold since, and no sale of the item was recorded since (`listingSoldUnrecorded` in
    `@listora/sales`); its item is not sold, archived, or given back;
  - the marketplace's own sales were looked at since: a sale check of that connection that
    started after the read got through, and no sale of that marketplace still waits to be
    recorded (for at most an hour). So a listing a buyer just bought is never asked about: its
    sale is recorded first.

  Mark as sold on the item answers it (the sale is recorded, and the item is delisted everywhere
  else), and so does relisting that listing. The card has no property of its own: its `item`,
  and the server's title and detail, so an app built before it shows it as it is.

- **Only what the seller can do.** A card is work the seller can or must do, in plain words with
  one action. Listora's own background problems (sale checks that fail or stall, retries, the
  runner or the phone's work) are never a card: they go to the owner's alerts
  ([alerts.md](alerts.md)) and the support views ([activity.md](activity.md)). When one truly
  needs the seller, it is the action it needs (a marketplace that signed them out is a
  `reconnect` card), not its internal cause. The one fact a problem leaves that the seller can
  act on is a card of its own, without its cause: a shop's sales have not been checked for a
  day ([below](#sales-not-checked-for-a-day)).
- **Order.** Most urgent first; within one urgency by kind in the order of the table; within one
  kind, soonest ship-by, oldest delist, the listing sold longest, the shops in marketplace
  order, and the pickup that goes back soonest first.
- **The seller's day.** A pickup's days count from the seller's own calendar day, so `getToday`
  takes the device's `timeZone`. Without one it uses the zone the morning summary's setting
  keeps, and UTC for an account that has none yet ([pickups.md](pickups.md#the-clock)).
- **No card for old listings.** A listing that has gone a while without selling is not a card:
  listing refresh keeps it fresh on its own, on the seller's schedule
  ([listing-refresh.md](listing-refresh.md)), and the item screen shows its next and last
  refresh.
- **Words.** Titles, details, and action labels are the server's, so the app and the morning
  summary say the same; the app adds dates in the device's calendar ("Ship by tomorrow", "Overdue
  since Oct 24") and shows a delist's `statusDisplay` as its honest status badge.
- **Money.** The last 7 days (`thisWeek`, ending now) next to the 7 days before (`lastWeek`), so a
  Monday morning compares two whole weeks. Canceled and returned sales count for nothing; shipped
  ones count. A sale's profit is the Sales tab's, computed by the same `saleMoney`
  ([sales.md](sales.md)), so the two never differ; it is unknown until the sale has fee lines and
  every item a cost. An unknown profit is never
  guessed: it is left out of `profit` and counted in `profitPendingSales`, and `profit` is absent
  when no sale's profit is known.
- **What the seller keeps.** For an account with a client, each week also carries `keep`, the
  seller's own figure with the whole shop's profit and the clients' share that add up to it
  ([profit.md](profit.md#what-the-seller-keeps); `apps/api/src/today/keep.ts`). The app leads
  with it ("You keep"), compares it with last week's, and shows the week's sales and the parts
  as lines under it; a seller without clients sees sales and profit as before. It is counted
  as the profit dashboard counts: a sale in the week it sold in, by the instant; estimated fees
  as they are, marked; an own item without a cost at no cost. A return after payout counts on
  the day it came back, in the app's time zone (else the morning summary's, else UTC), each week
  being the seven days that end on its last one.

### Sales not checked for a day

Listora shows a sale only once a sale check read it ([sync.md](sync.md)). When no check of a
shop has got through for more than a day (`TODAY_RULES.salesUncheckedAfterMs`), a sale made
there since is not in Listora, and its item is still for sale on every other shop. Until
2026-12-16 nothing on Today or Sales said so: the time of the last sync showed only under each
marketplace in Link accounts, and a failing check reached the owner alone
([read-health.md](read-health.md)). Now each such shop has a card, so a missing sale can be
looked for where it is:

- **The words** (`salesUncheckedCard`): "Depop sales were last checked 2 days ago", with "A sale
  on Depop since then isn't in Listora yet. Tap Sync now to check again, or open Marketplaces to
  see if Depop needs you." Whole days, rounded down ("1 day ago" from 24 hours and a moment). A
  shop no check ever got through for reads "Depop sales haven't been checked yet", from a day
  after it was linked, so a shop linked this morning has no card while its first check is on
  its way.
- **Which shops** (`saleCheckFacts`): linked by signing in (an automation connection), working
  (`connected` or `degraded`), and with sale checks shown to the seller
  ([verified-features.md](verified-features.md)). Read-only or not: a sale check only reads, so
  a read-only shop is checked like any other. Not a shop that waits for the seller
  (`reauth_required`, `revoked`): its `reconnect` card is the one thing to do, and the sync line
  says its sales are not being checked ([sync.md](sync.md#what-the-seller-sees)). Not eBay
  through its API, whose order poll keeps no record per connection.
- **No cause.** The card says the same whatever stopped the checks: the app was closed for two
  days, a check the marketplace wants completed, or a fault of Listora's own, which still goes
  to the owner. What the seller can do is the same in each: sync again (the sync line then
  says what it could not read, when that is theirs to fix), look at the marketplaces screen,
  which shows each shop's status, and look at the shop itself for sales meanwhile.
- **Only Listora's records.** It reads `sale_check_schedule.last_succeeded_at`, which every
  check already keeps, and when the connection was made. It reads no marketplace and asks for
  no check, so showing Today costs no run.
- **`high`**, like `reconnect`: an item sold there can sell again elsewhere. One card per shop,
  `sales_unchecked:<connectionId>`, with the same id for as long as it lasts while its words
  count the days. It is gone from the first summary after a check gets through.
- **After a few days away.** Opening the app syncs at once, and Today may be read a moment
  before that check ends, so the card can show for the seconds the check takes and then leave.
  It says what was true, and its leaving says the shop is checked again.
- **The installed app.** The card has no property of its own: its words and an action that
  opens the marketplaces screen (`connectionId` names the shop). An app built before the kind
  shows it as it shows every kind it does not know: the server's title and detail, the
  urgency's badge, a generic icon, and the button. The app installed at commit `a4e732bd` was
  proved to: its own Today code, built from that commit, was given the card's JSON as the API
  answers it and showed exactly that, with the button opening Marketplaces. The app and the web
  built after it draw a clock for it.

### The screen

The Today tab is the first of the five tabs (Today, Inventory, Add in the center, Tasks, Sales)
and the one the app opens on; its header has the morning summary bell and the seller's avatar, which opens Settings
(Settings is not a tab; [profile.md](profile.md)). It loads each time it appears (also
back from a card's screen and when the app comes to the front) and on pull to refresh, keeping the
cards on screen while it loads and when a later load fails. Done cards leave with an animation.
With nothing to do and no sales in either week it shows "You're all caught up"; with sales, a
smaller caught-up card above the money summary. Cards push the item, sale, and marketplaces screens on
Today's own navigation stack, and a pickup card pushes that client's pickups (the app passes
them in, since a feature never depends on another; a pickup card has no button until the app
has);
the drafts card switches to the Add Item tab when this iPhone has drafts, and otherwise to Inventory
filtered to drafts (drafts made on another device or before a reinstall), whose item screen offers
Review item.

### The morning summary

`today_summary` runs every 5 minutes (`runMorningSummaries` in `morning-summary.ts`). An account is
due from its chosen time in its time zone until 2 hours later, at most once per local date: the
job claims the date (`last_sent_on`) in the transaction that queues the notification through the
push outbox ([push.md](push.md)), so two workers or two ticks never send it twice, a worker that
was down sends it late within the window, and turning it on in the evening sends nothing until the
next morning. The notification is built from the same `loadToday` summary ("Ship 2 items (1 due
soon), reconnect eBay, and review 3 drafts. This week: 4 sold for $180."; a listing sold with no
sale adds "say where 1 item sold"), category
`today_summary`, opening Today. A day with nothing to do is claimed but sends nothing. A
`sales_unchecked` card adds no words to it yet: with the app closed, the notification that asks
the seller to open Listora is the sale checks' own ([activity.md](activity.md)).

The setting is one per account (the notification goes to every device signed in to it):
`getTodaySettings` and `replaceTodaySettings` (`/v1/today/settings`). It defaults to on at 08:00
with no time zone, and nothing is sent without a time zone. The app sends this device's time zone
when the seller saves the setting (the bell on the Today screen), and once per launch replaces a
stored zone that differs from the device's, keeping the seller's on or off and time. A time zone
Postgres does not know (`pg_timezone_names`) is `422 validation_failed`.

## Local development

Nothing to configure: the push driver is the recording fake (`PUSH_DRIVER=fake`), which logs each
morning summary. `make ios-test` runs `TodayUITests`: against `StubAPIServer`, a card of every
kind, each action, the money summary, the all-caught-up state, and the setting's save; against the
local stack, a sold item (seeded through the control endpoint's `POST /today/sold-item`) packed,
shipped, and taken back from Today. `apps/web/e2e/orders.spec.ts` does the same in the browser.

## Data

- `today_summary_setting`: one row per account: `enabled`, `local_time` (whole minutes),
  `time_zone` (IANA, null until the app sends one), and `last_sent_on`, the local date of the
  latest summary. Deleted with the account.
- An index for the summary's read of open delist runs: `delist_run (account_id, created_at)`
  over runs that are not completed. The money summary uses the profit dashboard's
  `sale (account_id, sold_at)` ([profit.md](profit.md#data)).
