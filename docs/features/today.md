# Today

The app's home: the first tab tells the seller exactly what needs them today, most urgent first,
each card with one action that opens the right screen, and how this week's sales compare with last
week's. Once a day, at the seller's chosen time, a morning summary notification says the same.
The rules and queries are `@listora/today` (`packages/today`); the endpoint is
`apps/api/src/today`, the notification job `apps/worker/src/features/today-summary.ts`, and the
screen the `TodayFeature` package (`apps/ios/Packages/Features/Sources/TodayFeature`).

## How it works

`getToday` (`GET /v1/today`) computes the summary on every request from the tables that already
hold the truth: a few plain, indexed queries per account (`loadToday` in `summary.ts`), turned
into cards by pure rules (`cards.ts`). It calls no AI and no marketplace, so the app asks for it
each time the screen appears. There is no stored card state: a card exists only while its work is
not done, so it is gone from the next summary once the work is finished.

| Card              | Shown for                                                                                                                                                                                                                          | Urgency                                                                                      | Action                    |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------- |
| `delist`          | A delist run that is not done everywhere, from its computed per-marketplace truth ([auto-delist.md](auto-delist.md)); not for a canceled or returned sale                                                                          | `urgent` while it waits for the seller (`attention_needed`), `high` while Listora delists    | The item screen           |
| `ship`            | An item sold in a sale not yet shipped (`detected`, `confirmed`) whose item is `sold` or `sold_pending_delist`, never one from the sales history ([sales.md](sales.md#sales-history)); Mark shipped on the sale screen finishes it | `urgent` with the ship-by date a day away or past, `high` within 3 days (or undated after 2) | The sale screen           |
| `sold_unrecorded` | A listing its marketplace shows as sold while Listora has no sale of its item ([imports.md](imports.md#listings-that-left-the-shop)): the seller marked it as sold there by hand, because it sold somewhere else                   | `high`                                                                                       | The item screen           |
| `reconnect`       | A connection only the seller can fix: `reauth_required` or `revoked` ([connections.md](connections.md))                                                                                                                            | `high`                                                                                       | The marketplaces screen   |
| `review_drafts`   | Items in `draft` not given back to a client, as one card with the count                                                                                                                                                            | `normal`                                                                                     | The drafts (Add Item tab) |

A client's pickup has cards of its own, one per pickup: `give_back` (items still unsold when
its 90 days ended, `high`), `finish_listing` (items not listed yet as its 2 weeks run out,
`normal` then `high`), and `pickup_heads_up` (unsold items from day 75, `normal`). Each opens
that client's pickups. Their rules are in [pickups.md](pickups.md#todays-cards); within one
urgency they come after `reconnect` and before `review_drafts`, in that order.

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
  `reconnect` card), not its internal cause.
- **Order.** Most urgent first; within one urgency by kind in the order of the table; within one
  kind, soonest ship-by, oldest delist, the listing sold longest, and the pickup that goes back
  soonest first.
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
`today_summary`, opening Today. A day with nothing to do is claimed but sends nothing.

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
local stack, a sold item's ship card (seeded through the control endpoint's `POST /today/sold-item`)
that opens its sale, where Mark shipped finishes it and the card leaves.

## Data

- `today_summary_setting`: one row per account: `enabled`, `local_time` (whole minutes),
  `time_zone` (IANA, null until the app sends one), and `last_sent_on`, the local date of the
  latest summary. Deleted with the account.
- An index for the summary's read of open delist runs: `delist_run (account_id, created_at)`
  over runs that are not completed. The money summary uses the profit dashboard's
  `sale (account_id, sold_at)` ([profit.md](profit.md#data)).
