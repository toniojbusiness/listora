# Account import

Loads a private copy of one seller's account, taken from another Listora server, into an empty
account of this one: the items with their photos, the listings, the sales with their fees, the
hauls, bins, expenses, and settings. It runs once per account, as a worker job the operator
queues, and loads all of the copy or none of it.

The code is `packages/account-import` (`@listora/account-import`): reading and checking a copy
(`source.ts`, `copy.ts`, `plan.ts`), each record's row (`rows.ts`), the load (`load.ts`), and
the job with its recorded outcomes (`job.ts`). The worker runs it
(`apps/worker/src/features/account-import.ts`) and the operator queues and reads it with
`admin import-copy` (`apps/admin/src/import-copy.ts`). There is no API route, no contract
change, no migration, and nothing in the app.

**Privacy.** A copy is one seller's whole business. Nothing of it is ever in the repository, a
test, a log line, a job, or what a command prints: only kinds and counts. Errors name a record
by its place ("sale 3: soldAt is missing"), never by a value; what the sales came to is compared
and never recorded; the account is named by its id, not an address. Tests make up their own
copy (`inventCopy` in `testing.ts`).

## The copy

A copy is a folder written by the copy script through the seller's own sign-in, with `GET`
requests only. It holds the other server's API answers byte for byte, by route:

| In the copy                                                                                  | Holds                                                                                        |
| -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `api/items/list/page-NNNN.json`, `recheck/items/`                                            | The items of the account (the second look, when there was one)                               |
| `api/items/detail/<item id>.json`                                                            | The full item: details, each detail's source, its photos' records, its haul and bin          |
| `photos/<item id>/<position>-<photo id>.jpg`                                                 | Each photo as its listing image (1,600 px on its long edge at most)                          |
| `api/listings/list/`, `api/sales/list/`, `api/hauls/list/`                                   | Pages of listings, sales (with their items and fee lines), hauls                             |
| `api/storage-locations/list.json`, `api/expenses/<year>.json`                                | Bins, expenses                                                                               |
| `api/profile.json`, `api/description-style.json`, `api/settings/*.json`                      | The profile, the description style, the settings                                             |
| `api/reports/sales-summary.json`, `api/reports/mileage-rate-<year>.json`                     | The other server's own totals (what the copy is checked against), the seller's mileage rates |
| `api/tasks`, `api/offers`, `api/operations`, `api/items/activity`, `api/analyses`, and so on | History and working state, which stay in the copy                                            |
| `manifest.json`, `SHA256SUMS`                                                                | The copy's own counts and checks, and the SHA-256 of every file                              |

The copy is read through a `CopySource`: the storage driver under a run's staging prefix
(`storageSource`), or a folder (`folderSource`, for tests and local tools).

## Checks

Each must pass before the next, and nothing is written until all have (`runAccountImport`).

1. **Every file against `SHA256SUMS`** (`verifyCopy`), before a single record is read: a file
   that is missing or changed refuses the copy, saying how many. The operator may also name the
   copy by the SHA-256 of its `manifest.json` (`--manifest`), so no other copy is loaded.
2. **The records** (`parseCopy`): every field is read by type, money must be in USD, statuses
   and marketplaces must be ones this build knows.
3. **The plan** (`planImport`), which holds every reason a copy is not loaded as it is:
   - the copy's counts next to the manifest's (items, photos, listings, sales, sold items, fee
     lines, hauls, bins, expenses), the photo files' bytes, and the manifest's own
     `allChecksPass`;
   - the sales that stand against the other server's own sales summary (count, items sold,
     revenue);
   - every record names records the copy holds, once: no shared id, code, marketplace listing
     id, or order number, and no listing, sold item, haul, bin, or rule pointing at nothing;
   - every record fits the schema: a detail with no column is a problem that names the detail,
     and an archived item is one too, since the copy does not hold
     `inventory_item.pre_archive_status`. The schema is never changed to fit a copy;
   - every photo file is a whole JPEG of the size its record says (the recorded size, scaled
     to 1,600 px).
4. **The account**: it exists, it is empty (no item, photo, listing, sale, haul, expense, bin,
   price drop rule, or client), and no item of the copy is in another account.
5. **The loaded rows against the copy, to the cent**, inside the load's transaction, before it
   commits (`accountNumbers`, `numbersThatDiffer`): every count, every money total (list, floor,
   and cost prices, listing prices, sale prices, shipping charged and paid, fees, haul totals,
   expenses and miles), the sales that stand, the items by status, the listings with a
   marketplace id, the items with a cost, and the items in hauls. A difference rolls the whole
   load back.

`check` mode stops after step 3 and records the plan: it is the dry run.

## What is loaded

Every row keeps the id it had, so a record means the same thing on both servers.

| Copy                    | Rows                                                                                                                                                                                                                                               |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Item                    | `inventory_item`: its id, its code as the system code (`sku`), status, created and last-changed times, every detail, and each detail's source. `version` is the database's own                                                                     |
| Photo                   | `photo`: its id, position, role, and the text and barcodes read on the phone. The file becomes an upload and goes through `processPhoto`, the job every app upload goes through, which makes the four sizes and deletes the upload                 |
| Listing                 | `marketplace_listing`: its id, item, marketplace, status, the marketplace's listing id and link, its own title, description, price, category, and condition, and its listed, ended, verified, and confirmed times (see Listings and linking)       |
| Sale                    | `sale`: its id, marketplace, order number, sold time, shipping charged and paid, how it was found, status and its times                                                                                                                            |
| Sale's items, fee lines | `sale_item`, `fee_line`: the item, its listing, the sale price, the seller's answer about relisting; the fee's kind, amount, whether actual or estimated, and its fee table. The copy carries no id for these, so they get new ones                |
| Haul                    | `haul`, and each item's `haul_id` and cost. The copy does not say when an item joined, and that order decides who holds the haul's leftover cents, so the items that cost a cent more join first (`haulJoinTimes`): the shares stay what they were |
| Bin, expense            | `storage_location`, `expense` (money spent or miles driven; the scan run it was entered at is not loaded)                                                                                                                                          |
| Profile                 | `account.business_name` and the owner's `app_user.display_name`, each only where the new account has none                                                                                                                                          |
| Codes                   | `account.sku_prefix` is the prefix every code of the copy shares, and `sku_sequence.next_number` is one above the highest, so the next new item follows on                                                                                         |
| Settings                | The description style (when the seller wrote one), the morning summary, pack check, sourcing cost, and mileage rates as they are; listing refresh and price drop rules switched off                                                                |

**Consignment.** Every item arrives `unsorted`, so it waits in To sort
([clients.md](clients.md)): no client, no client code, no pickup, and no client, pickup, terms,
or statement is made up. (A marketplace import sorts its items itself, by the client code each
listing carries; the items of accounts that had some in To sort when that began were sorted
once, [imports.md](imports.md#items-imported-before). A copy loaded after that waits in To
sort as described here.) Its sales are the seller's own. A sale from before a client was added
stays the seller's own even after its item is sorted to that client
([consignment.md](consignment.md#statements)), so sorting old stock never makes a past sale
owed.

**Automation arrives switched off.** The listing refresh setting is loaded with its cadence
`off` and relisting off (its quiet window and time zone are kept), every price drop rule is
loaded disabled, and an item keeps a refresh cadence of its own only when that was `off`. They
change live listings, and must not start by themselves when a marketplace is linked. The plan
says which were on.

**Not loaded**, and counted in the plan with the reason: item history lines, marketplace
actions and their events, delist runs, tasks, offers, analyses (an analysis is keyed by the
photos as uploaded, and the copied photos are other files, so `accepted_analysis_id` is left
empty), pack records and package photos, scan runs, listing imports, usage, and every
marketplace sign-in and session. A listing that an action was moving (`queued`, `publishing`,
`ending`) arrives as `unknown`, never as a state nothing can finish. The copy folder stays the
archive of all of it.

### Listings and linking

A listing arrives on no connection and is **not** marked as from an unlinked shop
(`shop_unlinked_at` stays empty). So:

1. Linking a marketplace takes every listing of that marketplace that has no connection
   (`linkAutomationSession`).
2. The read of the shop that follows finds each loaded listing by the marketplace's own id for
   it and settles it as already in Listora (`applyListingImport`): no new item.
3. A sale check that sees a loaded order again finds it by its order number, which is unique
   per account and marketplace (`recordSale`): no second sale, and no delist started.

The integration test proves all three on Postgres. The seller must link her own shop: a
different shop linked by mistake would take these listings, and its read would not find them.

## The load

`loadCopy` puts each photo's file in storage as an upload of the account
(`uploads/<account>/<photo id>`), then writes everything in **one transaction**: the account's
code prefix and counter, the profile, the settings, bins, hauls, items, photos (as
`processing`, each with its processing job), listings, sales with their items and fee lines,
expenses, and price drop rules. The account's row is locked for the whole of it, the loaded
rows are compared with the copy (check 5), and the load is recorded. Then it commits, the
worker processes the photos, and the staged copy is deleted.

So the seller never sees half of it: an outage rolls everything back, and the queue tries the
job again from the staged copy.

**A second run changes nothing.** The load records itself on the account (the audit action
`account.import_loaded`, with the run, the manifest's SHA-256, and the counts). A run of the
same copy for that account finds the record and does nothing. Any other run for an account that
holds rows is refused, and a copy whose items are in another account is refused too, since an
id belongs to one account.

**Refusals are outcomes, not errors.** A copy that is not whole, a plan with a problem, an
account that is not empty, a row the database will not take: each is recorded on the account
(`account.import_refused`, with the reason and its counts) and the job ends, because the queue
would only read the whole copy again to the same end. A row the database refuses is named by
its table and rule, never by Postgres's own detail, which holds the row's values. Only an
outage is thrown.

## Running it

In AWS only the worker reaches the photo storage, and the operator's command only the database,
so the command queues the job and reads what it recorded.

1. **Stage the copy** under `uploads/import/<run>/` of the photo storage (in AWS, `aws s3 sync`
   of the copy folder to that prefix of the photo bucket). `uploads/` is private, is never
   served, and the bucket deletes what is left there after a week.
2. **Check it** (the dry run): `admin import-copy check --run <run> --account <account id>`.
   Nothing is loaded.
3. **Read the outcome**: `admin import-copy status --run <run> --account <account id>` prints
   the counts next to the manifest's, each problem, what was on and arrives switched off, what
   is not loaded and why, and what the account holds now.
4. **Load it**: `admin import-copy load --run <run> --account <account id> --manifest <sha256
of manifest.json>`, then `status` again: `LOADED`, the counts, every item in To sort, no
   client, and the photos going from `processing` to `ready`.

Against a deployed environment the same commands run through `scripts/admin-remote.sh <env> --
import-copy ...` ([activity.md](activity.md)). The account is the seller's own, made by her first
sign-in ([invites.md](invites.md)); its id is read from the database.

## Local development

Nothing needs AWS: the local storage driver holds the staged copy
(`STORAGE_LOCAL_DIR/uploads/import/<run>/`), and `npm run dev:worker` runs the job. A rehearsal
with a real copy uses a database and a storage folder outside every repository, deleted
afterwards.

## Tests

- `rows.test.ts`, `plan.test.ts`, `source.test.ts`: each record's row, the plan and every
  problem, the checksum check, on an invented copy.
- `import.int.test.ts` (Postgres and local storage): a check loads nothing; a load keeps every
  kind and adds up to the cent; every item is unsorted; the photos go through `processPhoto` and
  come out ready, in order, at the recorded size; a second run changes nothing; every refusal
  loads nothing; an outage half way leaves the account empty; linking takes the listings and
  the shop's read finds each as already there; a sale seen again is no second sale.
- `apps/admin/src/import-copy.test.ts` and `.int.test.ts`: the command line, and that what the
  commands print holds counts and no value of the copy.

## Data

No table of its own. The import writes the rows above, and its outcomes as `audit_log` rows of
the account with no item: `account.import_checked`, `account.import_loaded`,
`account.import_refused`. The job is `account_import`, one per run (`account_import:<run>`).

## Open items

- **Item history.** The copy holds each item's timeline as sentences, not the rows behind them,
  and it is not loaded. A loaded sale shows on its item's timeline; the edits, drafts, and
  "Item imported" lines do not.
- **A newer copy.** A copy is the account as of the minute it was taken. A sale made after it is
  found again by the sale check once the shop is linked; an item added after it is not.
- **Full size.** A photo arrives at its listing size, 1,600 px at most, which is then its
  original.
- **Creating the account.** The import loads an account that exists. Making the seller's
  account ahead of her first sign-in would need the API's own provisioning (`tenancy.ts`).
