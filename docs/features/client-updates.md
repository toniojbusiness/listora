# Client updates

Each client hears how their items are doing: what sold, what they are owed, what is listed, and
what is due back. Listora writes that update for the seller, as a text and as an email, and says
which clients are due one, weekly or before payday as each client chose. The seller reads it,
changes what they like, and sends it from their own number or mail.

**Listora never sends anything itself, and uses no messaging service.** The app opens the
message, written and addressed to the client, in Messages or Mail, and the seller taps send
there. Copy always works. The server keeps the day an update went out and how, never its words.

Code: `apps/api/src/client-updates` (the wording in `message.ts`, the due rules in `due.ts`, what
an update counts in `facts.ts`, the routes, the sent log in `repository.ts`),
`apps/ios/Packages/Features/Sources/ClientUpdatesFeature` (the screens), and
`AppFeature/AppDependencies+ClientUpdates.swift` (the wiring). Clients, their contact details,
and their update choice are in [clients.md](clients.md); the money an update quotes is
[consignment.md](consignment.md)'s. No AI and no marketplace call is involved.

## The update

The wording lives on the server (`writeClientUpdate`), so the iPad, the iPhone, and the later
web app open the very same message. It says, in this order:

- **What sold and is not paid out yet**, the oldest sale first, each with its sale price: "Sold
  since your last payout: 2", or "Sold so far" before the first payout. A text names up to 5
  items and an email up to 30; the rest are counted ("and 3 more"). An email also gives each
  item's code and the day it sold.
- **The client's share of it**: "Your share so far: $58.20". It is the client's total on their
  open statement (`loadOpenLines`), so an update never promises another amount than the payout.
  - While any of it rests on **estimated fees** it reads "about $58.20 (final once the site's
    fees are in)", and the app shows a banner that says how to make it final (type the payout
    the site showed, [consignment.md](consignment.md#estimated-fees)).
  - A **return after payout** is counted on its own line and taken off the share; when returns
    outweigh what sold, the share reads $0.00 and says the rest comes off the next payout.
  - A `before_payday` client with a final share is told how they will be paid ("I'll send it by
    Venmo."), from the payout label on their profile. The handle is never written.
- **Listed now** and **Not listed yet**: the client's items on a marketplace, and the ones with
  the seller that are not on one yet.
- **What is due back**: unsold items whose 90 days are over ("Due back to you now: 2 items"),
  and the ones in their last 15 days with the day they go back ("Due back soon: 1 item on
  Dec 27"). An item sold or given back is off the clock, and so is one with no pickup. What
  became of an item and where its pickup stands are the pickup clock's to say (`pickupItemState`,
  `pickupClock`, [pickups.md](pickups.md)), so an update and the Pickups screen never disagree.

The greeting uses the first word of the client's name and differs by the client's choice
("here's this week's update", "payday is coming up"). An email has a subject ("Update on your
items, Dec 13") and closes with the seller's name from their profile. The message holds no
phone number, email address, or payout handle.

`updateSummary` is the same update in one line, for lists: "5 listed, 2 sold, $58.20 owed".

## Who is due

`updateDue`, on the seller's own calendar days (the request's `timeZone`):

- **Weekly**: a week after the last update in the sent log, or after the client was added when
  none was sent yet. It stays due until one is sent.
- **Before payday**: statements are calendar months and the seller pays one once its month is
  over ([consignment.md](consignment.md#statements)), so the update is due in the last 7 days of
  the month. It stays due into the next month until the seller sends it or marks that month's
  statement paid; after the payout there is no "before payday" left to write, and the next one
  is due in the last week of the following month. A month that ended before the client was
  added owes nothing.
- A client with no item at all is never due.

The sentence is the server's too (`dueLabel`): "Due today", "Due 3 days ago", "Next due Dec 25",
"No items yet". `listClientUpdates` puts the due clients first, the longest due on top.

## How it goes, and the sent log

- **The way.** A text to the client's phone number, or an email to their address
  (`setClientUpdateChannel`, kept in `client_update_preference`). Until the seller chooses, it
  is a text when the profile has a phone number, else an email. A way the profile has no
  address for is `422`; if the chosen address later leaves the profile, the update falls back
  to the other way and returns to the chosen one when the address is back. A client with
  neither can only be sent a copy.
- **The sent log.** `recordClientUpdateSent` adds the seller's today and the way: `text` or
  `email` for the message the app opened and the seller sent, `other` for one copied and sent
  another way. The client is then no longer due. `deleteClientUpdateSent` takes a line off, for
  one marked by mistake; the client is due again as if it never went. The log goes with its
  client when the client is deleted.

## The API

Tag `client-updates` (`packages/api-contract/paths/client-updates.yaml`): `listClientUpdates`,
`getClientUpdate`, `setClientUpdateChannel`, `recordClientUpdateSent`, `deleteClientUpdateSent`.
`getClientUpdate` answers the words (`text`, `email`), the ways the profile allows with their
addresses (`reach`), the way in use (`channel`), the numbers the words were written from
(`facts`), whether one is due (`due`), and the latest 20 lines of the log (`sent`). Another
account's client is `404`. Nothing here writes to a marketplace, so read-only connections
([read-only.md](read-only.md)) need no check.

## The screens

`ClientUpdatesFeature`, wired by `AppDependencies.installClientUpdates`:

- **A client's page** has an Update section (`ClientUpdateSection`): whether one is due, the
  update in one line, the last one sent, and Send update. The "Everyone" page lists who is due.
  The seller's own items have no client to write to, so they get no section.
- **Settings > Business > Client updates** (`ClientUpdatesListView`) lists every client, the due
  first; its row in Settings says how many are due.
- **The update** (`ClientUpdateView`): the words as a text or as an email (choosing one keeps it
  as the client's way), who it is addressed to, and three ways out:
  - **Open text / Open email** shows Messages' or Mail's own sheet with the message written and
    addressed (`MFMessageComposeViewController`, `MFMailComposeViewController`). The seller can
    change the words there and taps send. Only a message the seller sent is logged; one closed,
    failed, or saved as a draft is not.
  - **Copy** copies the words shown. Copying is not sending: the seller taps **Mark as sent**
    once it went, which logs it as sent another way.
  - The latest line of the log has **Undo**.
- **What this device can do** (`SendingWay`): the screen says which ways it has, and why one is
  off.
  - No phone number or no email address on the profile: that way is off, and says what to add.
  - A device that cannot text (`canSendText` is false): Open text is off. On an iPad the screen
    says to sign in to Messages there, or to turn on Text Message Forwarding for it on the
    iPhone. Where it can text, an iPad also says that a text to someone without iMessage goes
    through the iPhone.
  - No account in Mail: Open email hands the same message to the default mail app through a
    `mailto:` link. That app does not report back, so the seller marks the update as sent.
- **A log that could not be written.** When the message went but the server could not be
  reached, the screen keeps a "Log it" action that retries with the same idempotency key, so the
  update is logged once.

## Local development

Nothing to switch on and no credential; nothing here can send a message.

- `apps/api/src/client-updates/message.test.ts`: the golden cases, each message whole, on
  invented clients (a weekly client, before payday, estimated fees, nothing sold, a return after
  payout, what is due back, more items than a text holds, an item with no title).
  `due.test.ts`: weekly and before-payday days, month ends, a leap February, the paid month, a
  new client. `facts.test.ts`: what is counted, and the 90-day clock at days 74, 75, 89, and 90.
- `apps/api/src/client-updates/client-updates.int.test.ts`: the API on a real Postgres: the
  update written from a sale, a pickup, and items; the share equal to the statement's; the way
  chosen, refused, and falling back; the sent log and its undo; who is due; other accounts kept
  out.
- `packages/e2e/src/client-updates-seed.int.test.ts`: the same on the local stack's real API and
  worker, from the UI tests' seed (`POST /client-updates/client` on the control endpoint: a
  client due their weekly update, with one item sold on estimated fees).
- `ClientUpdatesFeatureTests`: the models on a fake server and a fake device.
- `ClientUpdatesUITests` runs against `npm run e2e:stack`. The simulator has neither Messages
  nor a mail account, so one test launches with `LISTORA_SCRIPTED_COMPOSE=1` (debug builds
  only): the device then says it can text and email, and opens a stand-in sheet that shows who
  the message is addressed to and its words, with Send and Cancel. The other test runs on the
  simulator as it is, where the screen says texting is not available and Copy, Mark as sent, and
  Undo work.

## Data

Migration `20261214050408_client_updates`.

- `client_update_preference`: one row per client the seller chose a way for, `channel`
  (`CLIENT_UPDATE_CHANNELS`).
- `client_update_sent`: the sent log, `client_id`, `sent_on` (the seller's own day), and `via`
  (`CLIENT_UPDATE_SENT_VIA`). It holds no words and no address.

Both go with their client (foreign-key cascade), and with the account when it is deleted.

## Open items

- **Payday has no date of its own.** "Before payday" means the last week of the month, because
  statements are calendar months. A seller who pays on another day would want that day on the
  deal's terms.
- **The way is chosen on the update's screen**, not on the client's profile, where the rest of
  the contact details are edited.
- **`LISTORA_SCRIPTED_COMPOSE`** is read where the feature is wired, not in
  `DebugLaunchOptions` with the other launch options.
- **Skipping an update.** A due update clears only when one is sent, marked as sent, or (before
  payday) the month is paid. There is no "skip this one".
- **Privacy docs.** [privacy.md](privacy.md) and the legal drafts do not mention clients'
  contact details or the sent log yet ([clients.md](clients.md#open-items)).
