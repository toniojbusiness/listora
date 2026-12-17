# Profit dashboard

A feature the owner picked, on top of the sales records and fee lines ([sales.md](sales.md)). The
seller picks a period (a calendar week, month, or year, or a custom range) and sees revenue, fees,
shipping, cost of goods, net profit, ROI, the number of sales, the averages, sell-through, a chart
over time, their own totals per marketplace, the best and worst brands and categories, and dead
stock. A seller who sells for clients is led with what they keep once the clients' shares are
off ([What the seller keeps](#what-the-seller-keeps)). Code: `profitReport` in
`packages/sales/src/profit.ts` (the math, pure), `apps/api/src/profit` (`getProfit` and its
queries; `keep.ts` and `books.ts` for the seller's own figure), and the app's `SalesFeature`
(`ProfitView`, `ProfitModel`, `ProfitPeriod`, `KeepContent`). No AI and no marketplace call is
involved.

## The report

`getProfit` (`GET /v1/profit?from=&to=&timeZone=`) takes the period's first and last day
(inclusive) in the seller's IANA time zone. It answers `422` for an unknown time zone, a period
that ends before it starts, or one longer than 3660 days.

- **Which sales count.** Sales that stand (detected, confirmed, or shipped) that sold within the
  period's days in the seller's time zone. A canceled or returned sale counts nowhere.
- **The same money as the sale screen.** Each item's share of its order's shipping charged,
  order-level fees, and label cost is split by sale price with `splitByWeight`, exactly as
  `saleMoney` splits them, so an item's profit here equals its `Sale` profit to the cent.
- **The lines add up.** Revenue is the sale prices plus the shipping buyers paid. Fees are every
  fee line except shipping labels. Shipping is the labels the marketplace deducted
  (`shipping_label` lines) plus labels bought outside the payout (`Sale.shippingCost`). Net profit
  is revenue minus fees, shipping, and cost of goods. ROI is net profit over cost of goods.
- **Missing costs.** An item sold without a cost counts as zero cost. `missingCostCount` says how
  many there are, and the app warns that the profit is overstated until the costs are entered. A
  client's item cost the seller nothing ([consignment.md](consignment.md#the-split)): it is sold
  at no cost whatever its row holds, and is never one of the missing ones.
- **Estimates.** `feesEstimated` is true while any of the period's fee lines is an estimate; the
  app then labels the net profit "(estimated)".
- **Averages.** Average sale price and average profit per item are over the items sold. Days to
  sell run from the item's first listing before the sale or, never listed through Listora, from
  when it was added (zero when it was added after it sold).
- **Sell-through.** Items sold over items sold plus the items listed now that were added by the
  period's end. It is an approximation for past periods: Listora does not keep a history of what
  was listed when. An item given back to its client is not among the listed, even while its
  listing is still coming down.
- **Series.** One bucket per day up to 31 days, per week (Monday to Sunday) up to 184 days, and
  per month beyond. Empty buckets are included; the first starts on the period's first day.
- **Brands and categories.** Matched ignoring case and surrounding spaces, ranked by net profit:
  the best five, then the worst five of the rest (never the same group in both). Items without a
  brand or category are left out.
- **Dead stock.** Draft, ready, and listed items by age today, whatever the period: days since
  the purchase date or, without one, since the item was added. An item given back to its client
  is not stock and is left out ([pickups.md](pickups.md#a-returned-item-is-not-stock)). Over 60 and over 90 days: the
  count, the cost tied up, and how many have no cost; and the five oldest items over 60 days.

## What the seller keeps

For an account with a client, the whole shop's profit is not the seller's: part of each client
sale is the client's. So `getProfit`, Today's money ([today.md](today.md)), and Reports
([reports.md](reports.md)) carry the seller's own figure, `SellerKeep`, and the app leads with it:
"You keep", with the whole shop's profit and the clients' share as smaller lines under it. An
account without a client gets none of this: the three answers are what they always were.

- **The figure.** The profit of the seller's own (and unsorted) items, plus the seller's share
  of each client's item after fees and shipping. Nothing else comes off: supplies are the
  Money screen's ([consignment.md](consignment.md#supplies-and-take-home)), whose take-home for
  a month is this figure for that month, less supplies, to the cent.
- **No split is computed here.** Every share is a statement line's, read from
  `@listora/consignment` (`loadPaidLines`, `loadOpenLines`): frozen once its statement is paid,
  computed from the sale before that, under the terms of the day it sold, each item of a bundle
  by itself. They are summed by `takeHome`, the Money screen's own sum, with no supplies
  (`keepTotals` in `apps/api/src/profit/keep.ts`).
- **Which lines count** (`keptLines`). The sale line of each client's item sold in the period,
  on the day it sold. And every other line that fell in the period: the return of a sale that
  was already paid out, on the day it came back, and a sale that was paid out and has been
  returned since, on the day it sold. A paid sale that stands outside the period counts in the
  period it sold in, with its item, even when its statement was paid in another time zone.
- **The parts add up** (`SellerKeep.parts`, each signed as it enters the sum). "Whole shop
  profit": every sold item's profit as the dashboard always counted it, before any share.
  "Clients' share": what the clients earned, taken off. And, only when it is not zero, "Returns
  and changes after payout": what paid statements add or take off that the sales standing now
  do not show. A paid statement never moves, so fees that change after a payout land there
  instead of changing what the client was paid; a sale returned after its payout is no longer
  one of the whole shop's sales, so the month it sold in keeps it there, and the month it came
  back takes the seller's share (and the client's, off their next statement) back there.
- **Estimates.** `estimated` is true while a sale the figure counts has estimated fees (a line
  whose `basis` is `estimated`, or an own item whose fees are not the marketplace's own); the
  app marks the figure "(estimated)" and shows the server's sentence.
- **Per bucket and per marketplace.** Each `series` bucket and each `marketplaces` row carries
  `keep`, and they add up to the summary's. A marketplace with no sale in the period is listed
  with zero totals when a return after payout fell in it there, so the rows still add up.
- **What still counts the whole sale.** The averages and the brand and category rankings;
  `wholeShopNote` says so in a sentence the app shows under the averages. ROI is left out:
  clients' items earn at no cost, so profit over cost says nothing.
- **Words.** The figure's name, the parts' names, and the sentences are the server's, so the
  iPad, the iPhone, and the later web app say the same. The app only formats the amounts.

The reads are in `books.ts` (`loadBooks`): the period's sold items, their fee lines, and the
lines, in parallel after one check that the account has a client; without one nothing more is
read. A paid line keeps the day of the time zone its statement was paid in, so paid lines are
read two days wider than the period and matched to their items by sold item, never by day.

### Marketplaces side by side, never ranked

eBay's API License Agreement forbids displaying eBay's performance relative to another service's
(for example sales volume or velocity) without eBay's written consent. So the per-marketplace
breakdown is only the seller's own totals (sales, items, revenue, fees, shipping, cost, net
profit) in the fixed `KnownMarketplace` order, with no ranking, share, chart, best or worst, or
days to sell. Comparisons wait for the legal review.

## Speed

One request runs four queries in parallel: the period's sold items (a range scan on
`sale_sold_at_idx`, one row per sold item), its fee lines summed per sale, item, and label or not,
the count of listed items, and the dead-stock aggregates. The splitting and ranking run in memory
over the period's sold items, which keeps the dashboard and the sale screen equal to the cent.

## On the iPhone

The Sales tab has a Profit button in the toolbar and a "Profit dashboard" card above the sales.
The screen opens on this month in the phone's calendar and time zone. Week, Month, and Year step
back and forward through whole periods (never past the one that contains today); Custom picks the
first and last day. It shows the net profit (for a seller with clients, "You keep", then the
whole shop's profit and the clients' share under the lines) with the lines that make it up, the counts and
averages, a Swift Charts bar chart of net profit or revenue over the period, the marketplace
totals, the best and worst brands and categories with bars proportional to their profit, and dead
stock. Every number is the server's; while a new period loads, the old one is dimmed, and a
failure keeps it with a Retry.

## Local development

Nothing needs a credential. `ProfitDashboardUITests` records a sale through the local stack's API
and checks that the screen shows the server's totals.

What the seller keeps:

- `apps/api/src/profit/keep.test.ts`: golden cases on invented sales that add up to the cent.
  The seller's own item; a client's item under and over $150, at exactly $150.00 and $150.01; a
  bundle, and one with an own item in it; a paid statement that does not move when fees change;
  a return after payout in the month it sold and the month it came back, under both return
  policies, taken off once; a paid sale that stands outside the period; estimated fees flagged
  and left out of a report; the Money screen's take-home; the days and marketplaces adding up.
- `apps/api/src/profit/keep.int.test.ts`, `apps/api/src/reports/keep.int.test.ts`, and
  `apps/api/src/today/keep.int.test.ts`: each endpoint on a real Postgres, with clients, a
  statement paid through the API, a fee changed after it, a return after payout, estimated
  fees, and a seller without clients, whose answers are unchanged.
- The app: `KeepContentTests` (SalesFeature) and `MoneySummaryContentTests` (TodayFeature), and
  `SellerKeepUITests` against the local stack: Today, the profit dashboard, and Reports lead
  with the server's figure and show its parts.

## Data

Migration `20261025132636_profit_dashboard` adds `sale_sold_at_idx` on `sale (account_id,
sold_at)`. Expenses (`expense`) are not in the report yet.
