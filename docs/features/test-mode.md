# Test mode: the owner live-tests hidden features

Sellers see only the marketplace features that passed a live end-to-end test
([verified-features.md](verified-features.md)). A feature gets that test through Test mode. It
is a switch in Settings that only the deployment owner's account, and each account the owner
grants it to, has. With it on, that account sees and runs every built feature, each one not yet
verified tagged "Testing", and each run's result goes in the owner's log. Other customers never
see Test mode or any unverified feature.

| Where                                                   | What                                                                           |
| ------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `account.test_mode`, `feature_test_run` (migration)     | The account's switch (off by default), and the owner's log of runs             |
| `account.test_mode_granted_at` (migration)              | The owner's grant of Test mode to another account (null: none)                 |
| `packages/marketplaces/src/features.ts`, `test-mode.ts` | `FeatureGate`, `isFeatureOn`, `isFeatureInTesting`, `loadFeatureGate`, the log |
| `apps/api/src/marketplace-features/`                    | `listMarketplaceFeatures` (`testMode`, `testing`), `setTestMode`, who may      |
| `apps/admin/src/feature-tests.ts`                       | `npm run admin -- feature-tests`: the owner's log                              |
| `apps/admin/src/test-mode-access.ts`                    | `test-mode-access list\|grant\|revoke`, and `account-find --shop`              |
| `Core/MarketplaceFeatures`, `SettingsView+TestMode`     | The app's switch and the `TestingTag`                                          |

## Who has it

Only the owner or an admin of an account with Test mode has it. Two kinds of account do:

- **The deployment owner's account:** the one whose owner signs in with `SIGN_UP_OWNER_EMAIL`
  (`SIGN_UP=invite`; [invites.md](invites.md)).
- **An account the owner granted Test mode to** (`account.test_mode_granted_at`), for a tester
  who live-tests on their own account. A grant needs no redeploy and no new app build.

Every other account has no Test mode:

- `listMarketplaceFeatures` has no `testMode` and no `testing` for it.
- `setTestMode` answers `404`.
- The app shows no switch.

A deployment with open sign-up (local development) has no owner, so only a granted account has
Test mode. Local stacks run every feature anyway (`MARKETPLACE_FEATURES=all`).

A flag left on for an account that may no longer use Test mode (`SIGN_UP_OWNER_EMAIL` changed)
is turned off the next time its app reads the list.

### Granting Test mode

The owner grants and revokes it with the operator CLI. Each change is recorded in the account's
audit log (`account.test_mode_granted`, `account.test_mode_revoked`, with the actor and reason)
and logged as a JSON line. A granted account's switch starts off; its owner turns it on in
Settings. Revoking clears the grant and turns the switch off at once, so every gate and
scheduler is back to the verified features.

```sh
npm run admin -- account-find --shop <handle>        # the account connected to a shop
npm run admin -- test-mode-access grant --account <account-id> --actor <name> --reason <text>
npm run admin -- test-mode-access revoke --account <account-id> --actor <name> --reason <text>
npm run admin -- test-mode-access list               # every granted account and its switch
# in AWS
scripts/admin-remote.sh <env> -- test-mode-access grant --account <account-id> --actor <name> --reason <text>
```

`account-find` matches a connection's shop handle (`external_user_id` or `display_name`, any
case, a leading `@` dropped) and only reads.

## What it turns on

Every gate asks the account's gate: `isFeatureOn(marketplace, feature, gate)`. With Test mode
on, the gate gives the account every feature in `MARKETPLACE_FEATURES`, and
`isFeatureInTesting` names those that are not verified. Each of these then shows and runs for
that account only:

- **Edit listing (`revise`):** the item screen offers it on a live listing, and `reviseListing`
  queues it.
- **Listing refresh:** Settings > Listing refresh, the item's Refresh this item, and the refresh
  scheduler.
- **Offers and offer answers:** reading Poshmark's offers, and Accept, Decline, and Counter.
- **Sale checks and imports that are hidden (eBay's):** checks in Sync and on the cloud
  schedule, and the overdue mark. Vinted's and Poshmark's are on for every seller.
- **Price drops:** Settings > Price drops, the item's Price drop, and the price drop schedule
  ([price-drops.md](price-drops.md)).
- **Vinted's automated listing steps:** publishing, price changes, hiding, and unhiding on a
  linked Vinted run on the owner's iPhone instead of becoming tasks
  (`LISTING_AUTOMATION_NOT_VERIFIED`, [vinted.md](vinted.md)). They record no run in the owner's
  log: each one is an operation with its own history and read-back.
- **Vinted's label read for Pack check:** a linked Vinted's orders have their carrier, label or
  QR code, and ship-by date read on the owner's iPhone (`LABEL_READS_NOT_VERIFIED`,
  [vinted.md](vinted.md#shipping-labels-and-pack-check-m8)).
- **The thrift scan:** Add Item's Scan mode and its API (`isAppFeatureOn('thrift_scan', gate)`,
  [thrift-scan.md](thrift-scan.md)); the scan camera shows the owner its speed against the
  plan's targets, tagged "Testing". A scan reads nothing from a marketplace, so it records no
  run in the owner's log.

The gate is the same one the API, the worker, the browser runner, and the phone's claim use, so
each part runs the same features for the account. The cross-account schedulers (sale checks,
their overdue mark, refresh) include accounts in Test mode.

**Testing tags.** The app tags with a small neutral "Testing" label each feature it shows only
because of Test mode: Settings > Listing refresh, the item's Refresh this item, Settings > Price
drops and the item's Price drop, Edit listing and its sheet, and an offer on Tasks' offer screen. Lists the server filters (Sync, Import listings,
Tasks) show a test feature's rows without a tag.

## What it never changes

- **Read-only connections stay read-only.** The read-only gates are separate
  ([read-only.md](read-only.md)). Test mode never offers or queues a write on a read-only
  connection: no revise, price change, refresh, or offer answer. Test mode is only ever the
  owner's own account or one the owner granted it to, so it changes no other seller's shop.
- **Nothing is reported done before it is.** A test feature runs through the same operation
  engine, read-back, and Retry as every other ([operations.md](operations.md)).
- **The verified list.** Test mode never marks a feature verified. That still takes a reviewed
  change to `VERIFIED_FEATURES` ([verified-features.md](verified-features.md)).

## The owner's log

Each run of a feature on only because of Test mode is recorded in `feature_test_run` when it
settles, with its outcome (`passed` or `failed`), what ran, and a failure's code and sanitized
words (never page text or anything typed):

| Feature                                   | Recorded when                                                               | Subject      |
| ----------------------------------------- | --------------------------------------------------------------------------- | ------------ |
| `sale_checks`, `listing_import`, `offers` | the read records its health (`recordReadSucceeded`, `recordReadFailed`)     | connection   |
| `revise`, `listing_refresh`               | its operation succeeds (with a read-back) or fails (`transitionOperation`)  | operation    |
| `price_drops`                             | a drop's price change succeeds (read back) or fails (`transitionOperation`) | operation    |
| `offer_answers`                           | the answer succeeds (read back) or fails (`recordOfferAnswer`)              | offer answer |

A verified feature, or an account not in Test mode, records nothing. To read the log:

```sh
npm run admin -- feature-tests --account <account-id> [--marketplace poshmark] [--json]
# in AWS
scripts/admin-remote.sh <env> -- feature-tests --account <account-id>
```

To mark a feature verified, cite its passed run (date, marketplace, and what it did) in the PR
that adds its `VERIFIED_FEATURES` entry.

## The app

`MarketplaceFeatures` (Core) reads the list, with `testMode` (`unavailable`, `off`, `enabled`),
each time the app comes to the foreground. Settings shows the Testing section only when Test mode
is not `unavailable`. Turning it on or off saves at once (`setTestMode`) and the app shows the
list it returns. A change that fails leaves the switch as it was and says so under it. **The
phone needs a new app build** for the switch, the tags, and Edit listing.

## Tests

- `marketplace-features/test-mode.int.test.ts` (API, real Postgres, verified features):
  - A customer sees no Test mode, gets `404` turning it on, and gets nothing of a flag left on.
  - A granted account gets exactly the owner's list in Test mode and its revise, and once
    revoked sees no Test mode and gets `404`.
  - The owner's switch is off by default. On, it lists every feature with the untested ones
    tagged, revise is offered and queued for the owner, and Poshmark's offers are read in a
    sync for the owner but not for a customer, who gets the reads that are on for every seller.
  - A read-only connection gets no revise or price change and refuses an offer answer.
  - The owner's log records hidden reads only, and never a customer's.
- `operations/refresh.int.test.ts`: a refresh in Test mode is logged with its outcome.
- `operations/price-drop.int.test.ts`: a price drop in Test mode is logged as `price_drops`, and
  the seller's own price change is not.
- `admin/commands.int.test.ts`: `feature-tests`, newest first, with `--marketplace` and `--json`;
  `test-mode-access` grant, list, and revoke (switch off, audited, idempotent), and
  `account-find --shop`.
- `listings/views.test.ts`: a read-only listing offers no change in Test mode.
- `features.test.ts`: the gate in and out of Test mode.
- `MarketplaceFeaturesTests` (iOS): no Test mode for a customer, the tags, and a failed change.
- `MarketplaceRowStateTests` (iOS): Edit listing only where the server offers revise.
