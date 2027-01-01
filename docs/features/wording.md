# The words the seller reads

The seller has no software background. Every sentence the server sends her (a card, a task, a
question, a line under a listing, an error, a notification) is written so she understands it at
once, and a test holds every new one to this page.

## How a message is built

1. What happened.
2. What it means for her.
3. What she can do next.

One or two short sentences that read naturally aloud. Sentence case, no blame, no shouting.
Shop names and numbers are filled in. "Try again later" is never the whole advice: the message
says what to do meanwhile.

Before any choice that changes something on her real shop, the words say so, and say what will
not happen: "This ends the listing on Poshmark: buyers can no longer buy it there. The item stays
in Listora, and you can put it back for sale later.", "Tap it if this is the same garment.
Nothing changes on Poshmark."

## One name for one thing

| The thing                                            | Listora says                                                                        | Never                                                     |
| ---------------------------------------------------- | ----------------------------------------------------------------------------------- | --------------------------------------------------------- |
| Poshmark, Depop, eBay, Mercari, Vinted               | the shop's own name; "shop", "your shops" when no one shop is meant                 | marketplace, platform, site, channel                      |
| One thing she sells, as Listora keeps it             | item                                                                                | product, record                                           |
| An item's page on one shop                           | listing ("its Poshmark listing")                                                    | post, ad                                                  |
| A listing buyers can buy from                        | for sale ("still for sale on Poshmark")                                             | live, active, published, up                               |
| Taking a listing off a shop                          | end the listing ("Listora ends its Depop listing")                                  | delist, take down, deactivate                             |
| Putting an ended listing back                        | put back for sale                                                                   | relist                                                    |
| Keeping an item out of the way (archive)             | hide in Listora, always with what it does: "Hiding it in Listora does not touch it" | archive on its own                                        |
| Removing an item from Listora for good               | delete from Listora, always with what stays on the shop                             | purge, remove on its own                                  |
| The short code she gives an item                     | code                                                                                | SKU, identifier, ID                                       |
| Joining a shop to Listora by signing in to it        | link ("link Poshmark", "link Poshmark again")                                       | connect, connection, reconnect, session, authorize, token |
| Listora cannot get into a shop any more              | "Listora is signed out of Poshmark."                                                | session expired, reauth, access revoked                   |
| Listora looking at a shop                            | check ("checks your sales"), read ("reads your listings")                           | sync, sync error, fetch                                   |
| Bringing the listings she has on a shop into Listora | import                                                                              | ingest                                                    |
| Something Listora does on a shop for her             | change ("this change", "the price change")                                          | operation, job, request, automation, queue, payload       |
| Doing it once more                                   | try again                                                                           | retry                                                     |
| Something only she can do, kept under Tasks          | task; "your turn" on a listing's badge                                              | action needed, user step                                  |
| A problem with what she typed                        | what is wrong and what fits ("Type a price above $0.")                              | invalid, validation, field                                |
| Where an item stands                                 | say it ("it sold", "it is still for sale")                                          | state, status, transition                                 |
| The device the app runs on                           | "the Listora app" ("keep the Listora app open")                                     | iPhone on its own (it may be an iPad)                     |
| A second entry for a thing Listora already has       | second copy                                                                         | duplicate, double                                         |
| The thing itself, as against its entry in Listora    | garment                                                                             |                                                           |
| A person whose things she sells for them             | client                                                                              | consignor                                                 |

The sections and buttons of a sold order have the names the seller gave them (2026-12-31): To Pack,
To Ship, Completed, Marketplace Issues, Pack, Already Shipped, Retry
([today.md](today.md#sold-items)). They are built into the app and the website; the server's own
sentences keep to the words above.

## The app's own names

A message that tells her where to tap uses the name she sees in the app, capital letter and
all, and only right after a word that points at it ("tap Retry", "open Marketplaces", "turn
off Read only for Depop in Link accounts"). `APP_NAMES` in
`packages/shared/src/seller-words.ts` lists them, and only names of buttons and screens the app
really has belong there. Some of those names are themselves words this page rules out (Retry,
Relist, Marketplaces, Reconnect): they are built into the app and change with it, not with the
server.

### Names to change at the next install

The same server speaks to the app a seller has today and to the next one she installs, so a
name the server points at changes in the app and on the server in one release, on the day of
the install. Until then the app keeps these names and the server keeps saying them:

| In the app now                                                                       | The plain name                           | Where the server points at it                                                                                                                                    |
| ------------------------------------------------------------------------------------ | ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Retry (a shop's row on an item, a batch item, a bulk result), Retry check            | Try again, Check again                   | "Tap Retry." under a listing and on its badge, after a sale's listings are ended, on a batch item, in what a shop's page answered (`operations`, `marketplaces`) |
| Relist (a shop's row on an item, bulk action), Relist all                            | Put back for sale, Put all back for sale | "tap Relist to put it back for sale" (`apps/api/src/listings/actions.ts`)                                                                                        |
| Sync now, Syncing                                                                    | Check my shops now, Checking             | "Tap Sync now" on Today's card for sales not checked and in an import question's refusal                                                                         |
| Marketplaces (the screen, its row in Settings, "Settings > Marketplaces")            | Shops                                    | "Open Marketplaces and link it again" and the like, wherever a shop needs linking (`connections`, `marketplaces`, `today`, the API's routes)                     |
| Connect eBay, Reconnect eBay (Marketplaces)                                          | Link eBay, Link eBay again               | "tap Connect eBay to try again" after a sign-in that did not finish (`packages/connections/src/authorizations.ts`)                                               |
| Relink (Link accounts)                                                               | Link again                               | "Tap Relink and sign in again" (`packages/connections`, Vinted's site in `packages/automation`)                                                                  |
| "... Link the shop again in Link accounts, then try again." (the app's own sentence) | "... then tap Try again."                | built into the app's `phone-runtime.js` from `packages/automation` (`npm run phone:bundle`), with the Retry rename                                               |

On the server the change is `APP_NAMES` and every sentence that says the old name. A search
for the name finds them, and once a name that is itself a ruled-out word is out of `APP_NAMES`
the test lists each sentence that still says it. In the app the change is the labels and the
tests that tap them by name. The app's other sentences that say these names change with them:
"Taking longer than usual. Tap Retry.", "Relisting on Depop started.", Help's "tap Relink next
to it", "Sync now isn't ready on Listora yet.", "Marketplaces unavailable".

One name is already settled: the sale screen asks "Put it back for sale?" and each choice there
says "Put back for sale", because no sentence of the server points at that screen's buttons.

## The test

`packages/shared/src/seller-words.ts` holds the rules as code: the words above, internal names
(`snake_case`, `camelCase`), shouted words, unfilled placeholders, and "iPhone" without
"iPad". `sellerWordProblems(sentence)` returns what is wrong with a sentence.

`packages/shared/src/seller-words.source.test.ts` reads the server's source and fails, with the
file and line, when a sentence breaks a rule:

- the message of every error an API route answers with (`ApiError`, `validationFailed`, an
  import's `AnswerRefusedError`), wherever it is written, the thing `notFound` names ("Listora
  can't find that item."), and the words of each problem of a refused request
  (`{ field, message }`);
- every sentence in the files that word what she reads (`WORDING_FILES`: Today's cards, the
  tasks, the import questions and summaries, the sync line, a listing's badge and the sentence
  under it, a shop's row on Marketplaces and Link accounts, the activity lines, the
  notifications). A new file that words what she reads is added to that list.

What a filled-in part puts into a sentence shows only once the sentence is made, so the API's
integration tests check every error they are answered with for internal names
(`internalNameProblems`, called from `apps/api/src/test-support.ts`): a status printed as it is
stored (`sold_pending_delist`) fails the test that met it.

The machine-readable error codes (`invalid_state_transition`, `not_found`, ...) stay as they
are: only the words changed.

## A refused request

The app shows one sentence for a refused request (`validationFailed`). With no sentence of its
own it is made from the first problem: the problem's words when they are a sentence ("Pick
times like 22:00."), the thing's everyday name and what fits when the seller knows the thing
by a name ("The price must be more than zero.", from `FIELD_NAMES` in
`apps/api/src/errors.ts`), and otherwise "Something you typed doesn't fit. Check what you
typed, then try again."

`apps/api/src/plain-words.int.test.ts` proves on real Postgres that the screens whose words
changed leave every client, item, code, price, text and listing the seller has exactly as it
was.
