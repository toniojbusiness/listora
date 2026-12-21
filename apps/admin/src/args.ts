import { parseArgs } from 'node:util';

import { parseUtcDay, usagePeriodRange, type AiControlChange, type UsagePeriod } from '@listora/ai';
import { MARKETPLACES, type Marketplace } from '@listora/db';

export const USAGE = `Usage: npm run admin -- <command> [options]

AI cost reports (UTC; the default period is today):
  ai-cost accounts [--day D | --month M] [--limit N]   top accounts by AI spend (default 20)
  ai-cost account <account-id> [--day D | --month M]   one account's AI usage
  ai-cost items [--day D | --month M] [--account ID]   AI cost per item worked on
  ai-cost breakdown [--day D | --month M] [--account ID]
                                                       AI spend by purpose, tier, and model

AI spend alerts:
  ai-alerts check [--day D]
                       run the spend check once: accounts near or over the daily budget or a
                       plan quota, and the global daily threshold (logs JSON lines to stderr)

AI controls (every change is recorded in the audit trail):
  ai-kill-switch status
  ai-kill-switch on|off --actor <name> --reason <text>
  ai-block list
  ai-block on|off <account-id> --actor <name> --reason <text>
  ai-audit [--account ID] [--limit N]                  the audit trail, newest first (default 50)

Marketplace data (docs/features/privacy.md):
  marketplace-purge <marketplace> --mode api|automation --actor <name> --reason <text> [--confirm]
                       delete the data of every connection to the marketplace in that mode, in
                       every account, as when the marketplace ends Listora's access (for example
                       Depop's partner API); without --confirm it only counts them

Marketplace operations (docs/features/operations.md):
  operation-try-now <operation-id> --account <account-id> --actor <name>
                       run a waiting operation's next attempt now instead of at its scheduled
                       time (retrying or verifying only; recorded in its history)

Activity and sale detection (docs/features/activity.md):
  activity [--account ID] [--item ID | --sku SKU | --operation ID | --sale ID]
           [--marketplace M] [--since T] [--until T] [--limit N]
                       one timeline, newest first (default 50): operation steps, browser
                       sessions with their steps and times, sale checks, orders, sales, delists,
                       tasks, and item changes; --sku needs --account
  sale-why <sale-id>   how a sale was found (which check saw it, where, when) and each delist it
                       started on the other marketplaces, with the sale's timeline
  sale-checks [--account ID] [--marketplace M] [--limit N]
                       each automation connection's sale-check health (and whether it is read
                       only), then the latest checks (default 20): what each read, how many
                       sold orders it saw, why it failed
  sale-history read <marketplace> --account ID
                       ask for a read-only read of the seller's sold history: it records every
                       sold order the pages show and hands none to the sale intake, so nothing
                       is delisted or changed (it runs where the connection runs: the phone or
                       the cloud browser)
  sale-history show <marketplace> --account ID
                       the newest history read and every sold order it saw

Background read health (docs/features/read-health.md):
  read-health [--account ID] [--marketplace M]
                       every automation connection's sale checks, listing imports, and offer
                       checks: when each last worked, how many failed in a row since, the last
                       error's code, step, and words, and when the owner was emailed

Test mode (docs/features/test-mode.md):
  feature-tests [--account ID] [--marketplace M] [--limit N]
                       the owner's log: each run of a feature not verified live, in an
                       account's Test mode, newest first, with its outcome and error
  test-mode-access list
                       every account the owner granted Test mode to, and whether its switch is on
  test-mode-access grant|revoke --account ID --actor <name> --reason <text>
                       give an account Test mode (its owner and admins see the switch in
                       Settings), or take it away and turn its switch off

Accounts:
  account-find --shop <handle>
                       the accounts with a marketplace connection to that shop (its handle, any
                       case), with their Test mode

Clients (docs/features/consignment.md, "From when a client's sales count"):
  client-sales-from list --account ID
                       each client of the account by number: the day its sales count from, or
                       the moment it was added when none was set
  client-sales-from set --account ID --client N --day YYYY-MM-DD --time-zone ZONE
                        --actor <name> --reason <text>
                       count client N's sales from that day on the seller's calendar (ZONE is
                       the seller's IANA time zone, such as America/New_York); refused when a
                       sale already paid out to the client sold before that day
  client-sales-from set --account ID --client N --when-added --actor <name> --reason <text>
                       count them from the moment the client was added again

Client codes (docs/features/clients.md, "Where a next code comes from"):
  client-codes [--account ID] --client N | --letters XX
                       one client's code numbers by where each is held: on its own items by
                       status (archived and given back too), on items that are not its own, and
                       in a listing's text only; with the highest number on its items and the
                       next one. Without --account, --letters reads every account's client with
                       those letters. A read: numbers only, no title, text, name, or price
  client-codes listings [--account ID] --client N | --letters XX
                       for each listing of the client's items whose stored code is not its
                       item's code: how the listing came to be (when it was made, the changes
                       Listora made on the shop for it and their outcome, the imports that
                       named it), when it was last read and whether the stored text is what
                       that read showed, and what its item's history says of its code. A read:
                       numbers, kinds, and times only
  client-codes items --account ID --client N [--from M]
                       how each item of the client came to be, from the code number M on: when
                       it was made, what its history says of its code and owner (made by her or
                       by an import, on which shop), and each of its listings (shop, stored
                       code number, whether Listora has its id on the shop, when its row was
                       made, the postings Listora made for it, the imports that named it). A
                       read: numbers, kinds, and times only
  client-codes set-listing-codes --account ID --client N --actor <name> --reason <text>
                        [--confirm]
                       set the stored code of each of those listings to its own item's code,
                       and nothing else: prints each listing's code number before and after.
                       Without --confirm it only says what it would do and writes nothing

Account import (docs/features/account-import.md):
  import-copy check --run ID --account ID [--manifest SHA256]
                       queue a check of the copy staged under uploads/import/<run>/: the worker
                       checks every file and records the counts next to the manifest's, and
                       loads nothing
  import-copy load --run ID --account ID [--manifest SHA256]
                       queue the load of that copy into the empty account, all of it or none
  import-copy status --run ID --account ID
                       what the run recorded (checked, loaded, or refused and why), whether its
                       job still waits, and what the account holds now: counts and totals only

Imports (docs/features/imports.md, "Measuring doubles"):
  import-doubles --account ID --since T [--marketplace M]
                       whether imports made second items of garments the account already has:
                       for the items imports made new on each shop since T, how many carry a
                       code and how close each one's nearest item on another shop is, by photos,
                       title, and text; a read, counts only
  import-ties --account ID --since T [--marketplace M]
                       what ties the items imports made since T to the listings Listora holds
                       with no id on the shop (a listing she posted by hand): how many find
                       exactly one held listing, none, and more than one, by words, code, price,
                       size, photos, and time, alone and two together; a read, counts only
  import-posts --account ID [--marketplace M]
                       what the tie of a post that did not go up would ask: the items whose own
                       post to a shop failed or waits for her by hand and that have no listing
                       there, the listings of items imports made that came in within a week
                       after, and for how many she would be asked, with how many items offered;
                       a read, counts only

Options:
  --day YYYY-MM-DD    a UTC day (for client-sales-from: a day on the seller's calendar)
  --since, --until    a time (ISO 8601, for example 2026-10-26T18:00:00Z); --until excludes it
  --month YYYY-MM     a UTC calendar month
  --json              print the result as JSON
  --help              show this message
`;

/** A usage mistake: the CLI prints the message and the usage, and exits 2. */
export class UsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UsageError';
  }
}

export type Command =
  | { readonly name: 'help' }
  | {
      readonly name: 'cost-accounts';
      readonly period: UsagePeriod;
      readonly limit: number;
      readonly json: boolean;
    }
  | {
      readonly name: 'cost-account';
      readonly accountId: string;
      readonly period: UsagePeriod;
      readonly json: boolean;
    }
  | {
      readonly name: 'cost-items' | 'cost-breakdown';
      readonly period: UsagePeriod;
      readonly accountId: string | undefined;
      readonly json: boolean;
    }
  | {
      readonly name: 'alerts-check';
      /** Today (UTC, database clock) when undefined. */
      readonly day: string | undefined;
      readonly json: boolean;
    }
  | { readonly name: 'kill-switch-status'; readonly json: boolean }
  | {
      readonly name: 'kill-switch-set';
      readonly engaged: boolean;
      readonly change: AiControlChange;
    }
  | { readonly name: 'block-list'; readonly json: boolean }
  | {
      readonly name: 'block-set';
      readonly accountId: string;
      readonly blocked: boolean;
      readonly change: AiControlChange;
    }
  | {
      readonly name: 'audit';
      readonly accountId: string | undefined;
      readonly limit: number;
      readonly json: boolean;
    }
  | {
      readonly name: 'activity';
      readonly filter: {
        readonly accountId?: string;
        readonly itemId?: string;
        readonly sku?: string;
        readonly operationId?: string;
        readonly saleId?: string;
        readonly marketplace?: Marketplace;
        readonly from?: Date;
        readonly to?: Date;
      };
      readonly limit: number;
      readonly json: boolean;
    }
  | { readonly name: 'sale-why'; readonly saleId: string; readonly json: boolean }
  | {
      readonly name: 'sale-checks';
      readonly accountId: string | undefined;
      readonly marketplace: Marketplace | undefined;
      readonly limit: number;
      readonly json: boolean;
    }
  | {
      readonly name: 'read-health';
      readonly accountId: string | undefined;
      readonly marketplace: Marketplace | undefined;
      readonly json: boolean;
    }
  | {
      readonly name: 'feature-tests';
      readonly accountId: string | undefined;
      readonly marketplace: Marketplace | undefined;
      readonly limit: number;
      readonly json: boolean;
    }
  | { readonly name: 'test-mode-access-list'; readonly json: boolean }
  | {
      readonly name: 'test-mode-access-set';
      readonly accountId: string;
      readonly granted: boolean;
      readonly change: { readonly actor: string; readonly reason: string };
    }
  | { readonly name: 'account-find'; readonly shop: string; readonly json: boolean }
  | { readonly name: 'client-sales-from-list'; readonly accountId: string; readonly json: boolean }
  | {
      readonly name: 'client-sales-from-set';
      readonly accountId: string;
      /** "Client 2": the client's number in the account. */
      readonly clientNumber: number;
      /** The day on the seller's calendar; `null`: from the moment the client was added. */
      readonly day: string | null;
      /** The seller's IANA time zone; with a day. */
      readonly timeZone: string | undefined;
      readonly change: { readonly actor: string; readonly reason: string };
    }
  | {
      readonly name: 'client-codes' | 'client-codes-listings';
      /** Every account when undefined, which only goes with `letters`. */
      readonly accountId: string | undefined;
      /** "Client 2": the client's number in the account. */
      readonly clientNumber: number | undefined;
      /** The capitals the client's codes start with. */
      readonly letters: string | undefined;
      readonly json: boolean;
    }
  | {
      readonly name: 'client-codes-items';
      readonly accountId: string;
      readonly clientNumber: number;
      /** Only items whose code number is at least this. */
      readonly from: number;
      readonly json: boolean;
    }
  | {
      readonly name: 'client-codes-set-listing-codes';
      readonly accountId: string;
      readonly clientNumber: number;
      /** False: say what would change and write nothing. */
      readonly confirm: boolean;
      readonly change: { readonly actor: string; readonly reason: string };
    }
  | {
      readonly name: 'import-copy-queue';
      readonly runId: string;
      readonly accountId: string;
      readonly mode: 'check' | 'load';
      /** The SHA-256 of the copy's manifest.json, to load that copy and no other. */
      readonly manifestSha256: string | undefined;
    }
  | {
      readonly name: 'import-copy-status';
      readonly runId: string;
      readonly accountId: string;
      readonly json: boolean;
    }
  | {
      readonly name: 'import-ties';
      readonly accountId: string;
      /** Items imports made from this moment on. */
      readonly since: Date;
      /** The shop to measure; every shop when undefined. */
      readonly marketplace: Marketplace | undefined;
      readonly json: boolean;
    }
  | {
      readonly name: 'import-posts';
      readonly accountId: string;
      /** The shop to measure; every shop when undefined. */
      readonly marketplace: Marketplace | undefined;
      readonly json: boolean;
    }
  | {
      readonly name: 'import-doubles';
      readonly accountId: string;
      /** Items and listings imports made from this moment on. */
      readonly since: Date;
      /** The shop the new items are on; every shop when undefined. */
      readonly marketplace: Marketplace | undefined;
      readonly json: boolean;
    }
  | {
      readonly name: 'sale-history-read' | 'sale-history-show';
      readonly accountId: string;
      readonly marketplace: Marketplace;
      readonly json: boolean;
    }
  | {
      readonly name: 'marketplace-purge';
      readonly marketplace: Marketplace;
      readonly mode: 'api' | 'automation';
      /** Who ran it and why, for the log line (the same as an AI control change's). */
      readonly change: { readonly actor: string; readonly reason: string };
      readonly confirm: boolean;
    }
  | {
      readonly name: 'operation-try-now';
      readonly accountId: string;
      readonly operationId: string;
      readonly actor: string;
    };

const OPTIONS = {
  day: { type: 'string' },
  month: { type: 'string' },
  limit: { type: 'string' },
  account: { type: 'string' },
  actor: { type: 'string' },
  reason: { type: 'string' },
  mode: { type: 'string' },
  item: { type: 'string' },
  sku: { type: 'string' },
  operation: { type: 'string' },
  sale: { type: 'string' },
  marketplace: { type: 'string' },
  shop: { type: 'string' },
  client: { type: 'string' },
  letters: { type: 'string' },
  from: { type: 'string' },
  'time-zone': { type: 'string' },
  'when-added': { type: 'boolean' },
  run: { type: 'string' },
  manifest: { type: 'string' },
  since: { type: 'string' },
  until: { type: 'string' },
  confirm: { type: 'boolean' },
  json: { type: 'boolean' },
  help: { type: 'boolean' },
} as const;
type OptionName = keyof typeof OPTIONS;
type Values = Partial<Record<OptionName, string | boolean>>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_LIMIT = 1_000;

/**
 * Parses the command line into a command. `now` gives the default period, today in UTC.
 * Throws `UsageError` on anything it does not understand, including options a command does
 * not take, so a typo never runs a different report than the operator asked for.
 */
export function parseCommand(argv: readonly string[], now: Date = new Date()): Command {
  let parsed: { values: Values; positionals: string[] };
  try {
    parsed = parseArgs({ args: [...argv], options: OPTIONS, strict: true, allowPositionals: true });
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
  const { values, positionals } = parsed;
  if (values.help === true) return { name: 'help' };
  const [group, action, ...rest] = positionals;
  const command = `${group ?? ''} ${action ?? ''}`.trim();

  switch (group) {
    case 'ai-cost':
      return parseCost(action, rest, values, now);
    case 'ai-alerts': {
      if (action !== 'check') throw new UsageError(`${command} needs check`);
      expectArgs(command, rest, 0);
      allowOnly(command, values, ['day', 'json']);
      const day = typeof values.day === 'string' ? parsePeriod(values, now) : undefined;
      return {
        name: 'alerts-check',
        day: day?.kind === 'day' ? day.day : undefined,
        json: values.json === true,
      };
    }
    case 'ai-kill-switch':
      return parseKillSwitch(action, rest, values);
    case 'ai-block':
      return parseBlock(action, rest, values);
    case 'ai-audit':
      expectArgs('ai-audit', action === undefined ? rest : [action, ...rest], 0);
      allowOnly('ai-audit', values, ['account', 'limit', 'json']);
      return {
        name: 'audit',
        accountId: optionalAccount(values),
        limit: parseLimit(values, 50),
        json: values.json === true,
      };
    case 'marketplace-purge': {
      expectArgs(
        'marketplace-purge',
        action === undefined ? rest : [action, ...rest],
        1,
        'a marketplace',
      );
      allowOnly('marketplace-purge', values, ['mode', 'actor', 'reason', 'confirm']);
      if (!(MARKETPLACES as readonly string[]).includes(action ?? '')) {
        throw new UsageError(`marketplace must be one of ${MARKETPLACES.join(', ')}`);
      }
      if (values.mode !== 'api' && values.mode !== 'automation') {
        throw new UsageError('--mode is required: api or automation');
      }
      return {
        name: 'marketplace-purge',
        marketplace: action as Marketplace,
        mode: values.mode,
        change: parseChange(values),
        confirm: values.confirm === true,
      };
    }
    case 'operation-try-now': {
      expectArgs(
        'operation-try-now',
        action === undefined ? rest : [action, ...rest],
        1,
        'an operation id',
      );
      allowOnly('operation-try-now', values, ['account', 'actor']);
      const account = optionalAccount(values);
      if (account === undefined) throw new UsageError('--account is required');
      if (!UUID.test(action ?? '')) throw new UsageError('the operation id must be a UUID');
      const actor = typeof values.actor === 'string' ? values.actor.trim() : '';
      if (actor === '') throw new UsageError('--actor is required');
      return {
        name: 'operation-try-now',
        accountId: account,
        operationId: (action ?? '').toLowerCase(),
        actor,
      };
    }
    case 'activity': {
      expectArgs('activity', action === undefined ? rest : [action, ...rest], 0);
      allowOnly('activity', values, [
        'account',
        'item',
        'sku',
        'operation',
        'sale',
        'marketplace',
        'since',
        'until',
        'limit',
        'json',
      ]);
      const scopes = (['item', 'sku', 'operation', 'sale'] as const).filter(
        (option) => typeof values[option] === 'string',
      );
      if (scopes.length > 1) {
        throw new UsageError('give at most one of --item, --sku, --operation, --sale');
      }
      const accountIdValue = optionalAccount(values);
      if (typeof values.sku === 'string' && accountIdValue === undefined) {
        throw new UsageError('--sku needs --account: SKUs are per account');
      }
      const marketplace = optionalMarketplace(values);
      const from = optionalTime(values, 'since');
      const to = optionalTime(values, 'until');
      return {
        name: 'activity',
        filter: {
          ...(accountIdValue === undefined ? {} : { accountId: accountIdValue }),
          ...(typeof values.item === 'string' ? { itemId: uuid('--item', values.item) } : {}),
          ...(typeof values.sku === 'string' ? { sku: values.sku.toUpperCase() } : {}),
          ...(typeof values.operation === 'string'
            ? { operationId: uuid('--operation', values.operation) }
            : {}),
          ...(typeof values.sale === 'string' ? { saleId: uuid('--sale', values.sale) } : {}),
          ...(marketplace === undefined ? {} : { marketplace }),
          ...(from === undefined ? {} : { from }),
          ...(to === undefined ? {} : { to }),
        },
        limit: parseLimit(values, 50),
        json: values.json === true,
      };
    }
    case 'sale-why':
      expectArgs('sale-why', rest, 0);
      allowOnly('sale-why', values, ['json']);
      return {
        name: 'sale-why',
        saleId: uuid('sale id', action),
        json: values.json === true,
      };
    case 'sale-checks': {
      expectArgs('sale-checks', action === undefined ? rest : [action, ...rest], 0);
      allowOnly('sale-checks', values, ['account', 'marketplace', 'limit', 'json']);
      return {
        name: 'sale-checks',
        accountId: optionalAccount(values),
        marketplace: optionalMarketplace(values),
        limit: parseLimit(values, 20),
        json: values.json === true,
      };
    }
    case 'read-health': {
      expectArgs('read-health', action === undefined ? rest : [action, ...rest], 0);
      allowOnly('read-health', values, ['account', 'marketplace', 'json']);
      return {
        name: 'read-health',
        accountId: optionalAccount(values),
        marketplace: optionalMarketplace(values),
        json: values.json === true,
      };
    }
    case 'feature-tests': {
      expectArgs('feature-tests', action === undefined ? rest : [action, ...rest], 0);
      allowOnly('feature-tests', values, ['account', 'marketplace', 'limit', 'json']);
      return {
        name: 'feature-tests',
        accountId: optionalAccount(values),
        marketplace: optionalMarketplace(values),
        limit: parseLimit(values, 50),
        json: values.json === true,
      };
    }
    case 'test-mode-access': {
      if (action === 'list') {
        expectArgs(command, rest, 0);
        allowOnly(command, values, ['json']);
        return { name: 'test-mode-access-list', json: values.json === true };
      }
      if (action !== 'grant' && action !== 'revoke') {
        throw new UsageError('test-mode-access needs list, grant, or revoke');
      }
      expectArgs(command, rest, 0);
      allowOnly(command, values, ['account', 'actor', 'reason']);
      const account = optionalAccount(values);
      if (account === undefined) throw new UsageError('--account is required');
      return {
        name: 'test-mode-access-set',
        accountId: account,
        granted: action === 'grant',
        change: parseChange(values),
      };
    }
    case 'account-find': {
      expectArgs('account-find', action === undefined ? rest : [action, ...rest], 0);
      allowOnly('account-find', values, ['shop', 'json']);
      const shop = typeof values.shop === 'string' ? values.shop.trim().replace(/^@/, '') : '';
      if (shop === '') throw new UsageError('--shop is required: the shop handle');
      return { name: 'account-find', shop, json: values.json === true };
    }
    case 'client-sales-from': {
      if (action !== 'list' && action !== 'set') {
        throw new UsageError('client-sales-from needs list or set');
      }
      expectArgs(command, rest, 0);
      const account = optionalAccount(values);
      if (action === 'list') {
        allowOnly(command, values, ['account', 'json']);
        if (account === undefined) throw new UsageError('--account is required');
        return { name: 'client-sales-from-list', accountId: account, json: values.json === true };
      }
      allowOnly(command, values, [
        'account',
        'client',
        'day',
        'time-zone',
        'when-added',
        'actor',
        'reason',
      ]);
      if (account === undefined) throw new UsageError('--account is required');
      const client = typeof values.client === 'string' ? values.client : '';
      if (!/^[1-9][0-9]{0,5}$/.test(client)) {
        throw new UsageError('--client is required: the number of the client, such as 2');
      }
      const day = typeof values.day === 'string' ? values.day : undefined;
      const whenAdded = values['when-added'] === true;
      if ((day === undefined) === !whenAdded) {
        throw new UsageError('client-sales-from set needs --day with --time-zone, or --when-added');
      }
      const timeZone = typeof values['time-zone'] === 'string' ? values['time-zone'] : undefined;
      if (day !== undefined && timeZone === undefined) {
        throw new UsageError("--time-zone is required with --day: the seller's time zone");
      }
      if (whenAdded && timeZone !== undefined) {
        throw new UsageError('--when-added does not take --time-zone');
      }
      return {
        name: 'client-sales-from-set',
        accountId: account,
        clientNumber: Number(client),
        day: day ?? null,
        timeZone,
        change: parseChange(values),
      };
    }
    case 'client-codes': {
      if (
        action !== undefined &&
        action !== 'listings' &&
        action !== 'items' &&
        action !== 'set-listing-codes'
      ) {
        throw new UsageError(
          'client-codes takes listings, items, or set-listing-codes, or neither',
        );
      }
      expectArgs(command, rest, 0);
      const account = optionalAccount(values);
      const client = typeof values.client === 'string' ? values.client : undefined;
      if (client !== undefined && !/^[1-9][0-9]{0,5}$/.test(client)) {
        throw new UsageError('--client must be the number of the client, such as 2');
      }
      if (action === 'items') {
        allowOnly(command, values, ['account', 'client', 'from', 'json']);
        if (account === undefined) throw new UsageError('--account is required: the account id');
        if (client === undefined) {
          throw new UsageError('--client is required: the number of the client, such as 2');
        }
        const from = typeof values.from === 'string' ? values.from : '1';
        if (!/^[1-9][0-9]{0,5}$/.test(from)) {
          throw new UsageError('--from must be a code number, such as 15');
        }
        return {
          name: 'client-codes-items',
          accountId: account,
          clientNumber: Number(client),
          from: Number(from),
          json: values.json === true,
        };
      }
      if (action === 'set-listing-codes') {
        allowOnly(command, values, ['account', 'client', 'actor', 'reason', 'confirm']);
        if (account === undefined) throw new UsageError('--account is required: the account id');
        if (client === undefined) {
          throw new UsageError('--client is required: the number of the client, such as 2');
        }
        return {
          name: 'client-codes-set-listing-codes',
          accountId: account,
          clientNumber: Number(client),
          confirm: values.confirm === true,
          change: parseChange(values),
        };
      }
      allowOnly(command, values, ['account', 'client', 'letters', 'json']);
      const letters =
        typeof values.letters === 'string' ? values.letters.trim().toUpperCase() : undefined;
      if ((client === undefined) === (letters === undefined)) {
        throw new UsageError(`${command} needs --client N or --letters XX, one of them`);
      }
      if (client !== undefined && account === undefined) {
        throw new UsageError('--client needs --account: client numbers are per account');
      }
      if (letters !== undefined && !/^[A-Z]{2,4}$/.test(letters)) {
        throw new UsageError("--letters must be the 2 to 4 letters of the client's codes");
      }
      return {
        name: action === 'listings' ? 'client-codes-listings' : 'client-codes',
        accountId: account,
        clientNumber: client === undefined ? undefined : Number(client),
        letters,
        json: values.json === true,
      };
    }
    case 'import-copy': {
      if (action !== 'check' && action !== 'load' && action !== 'status') {
        throw new UsageError('import-copy needs check, load, or status');
      }
      expectArgs(command, rest, 0);
      allowOnly(
        command,
        values,
        action === 'status' ? ['run', 'account', 'json'] : ['run', 'account', 'manifest'],
      );
      const account = optionalAccount(values);
      if (account === undefined) throw new UsageError('--account is required: the account id');
      const run = typeof values.run === 'string' ? values.run : '';
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(run)) {
        throw new UsageError('--run is required: 1 to 64 letters, digits, ".", "_" or "-"');
      }
      if (action === 'status') {
        return {
          name: 'import-copy-status',
          runId: run,
          accountId: account,
          json: values.json === true,
        };
      }
      const manifest =
        typeof values.manifest === 'string' ? values.manifest.toLowerCase() : undefined;
      if (manifest !== undefined && !/^[0-9a-f]{64}$/.test(manifest)) {
        throw new UsageError("--manifest must be the SHA-256 of the copy's manifest.json");
      }
      return {
        name: 'import-copy-queue',
        runId: run,
        accountId: account,
        mode: action,
        manifestSha256: manifest,
      };
    }
    case 'import-doubles': {
      expectArgs('import-doubles', action === undefined ? rest : [action, ...rest], 0);
      allowOnly('import-doubles', values, ['account', 'since', 'marketplace', 'json']);
      const account = optionalAccount(values);
      if (account === undefined) throw new UsageError('--account is required: the account id');
      const since = optionalTime(values, 'since');
      if (since === undefined) {
        throw new UsageError('--since is required: the moment the imports to measure began');
      }
      return {
        name: 'import-doubles',
        accountId: account,
        since,
        marketplace: optionalMarketplace(values),
        json: values.json === true,
      };
    }
    case 'import-posts': {
      expectArgs('import-posts', action === undefined ? rest : [action, ...rest], 0);
      allowOnly('import-posts', values, ['account', 'marketplace', 'json']);
      const account = optionalAccount(values);
      if (account === undefined) throw new UsageError('--account is required: the account id');
      return {
        name: 'import-posts',
        accountId: account,
        marketplace: optionalMarketplace(values),
        json: values.json === true,
      };
    }
    case 'import-ties': {
      expectArgs('import-ties', action === undefined ? rest : [action, ...rest], 0);
      allowOnly('import-ties', values, ['account', 'since', 'marketplace', 'json']);
      const account = optionalAccount(values);
      if (account === undefined) throw new UsageError('--account is required: the account id');
      const since = optionalTime(values, 'since');
      if (since === undefined) {
        throw new UsageError('--since is required: the moment the imports to measure began');
      }
      return {
        name: 'import-ties',
        accountId: account,
        since,
        marketplace: optionalMarketplace(values),
        json: values.json === true,
      };
    }
    case 'sale-history': {
      if (action !== 'read' && action !== 'show') {
        throw new UsageError('sale-history needs read or show');
      }
      const command = `sale-history ${action}`;
      expectArgs(command, rest, 1, 'a marketplace');
      allowOnly(command, values, action === 'show' ? ['account', 'json'] : ['account']);
      const marketplace = rest[0];
      if (!(MARKETPLACES as readonly string[]).includes(marketplace ?? '')) {
        throw new UsageError(`marketplace must be one of ${MARKETPLACES.join(', ')}`);
      }
      if (typeof values.account !== 'string') throw new UsageError(`${command} needs --account`);
      return {
        name: action === 'read' ? 'sale-history-read' : 'sale-history-show',
        accountId: accountId(values.account),
        marketplace: marketplace as Marketplace,
        json: values.json === true,
      };
    }
    case undefined:
      throw new UsageError('missing command');
    default:
      throw new UsageError(`unknown command "${group}"`);
  }
}

function parseCost(
  action: string | undefined,
  rest: readonly string[],
  values: Values,
  now: Date,
): Command {
  const command = `ai-cost ${action ?? ''}`.trim();
  const json = values.json === true;
  switch (action) {
    case 'accounts':
      expectArgs(command, rest, 0);
      allowOnly(command, values, ['day', 'month', 'limit', 'json']);
      return {
        name: 'cost-accounts',
        period: parsePeriod(values, now),
        limit: parseLimit(values, 20),
        json,
      };
    case 'account':
      expectArgs(command, rest, 1);
      allowOnly(command, values, ['day', 'month', 'json']);
      return {
        name: 'cost-account',
        accountId: accountId(rest[0]),
        period: parsePeriod(values, now),
        json,
      };
    case 'items':
    case 'breakdown':
      expectArgs(command, rest, 0);
      allowOnly(command, values, ['day', 'month', 'account', 'json']);
      return {
        name: action === 'items' ? 'cost-items' : 'cost-breakdown',
        period: parsePeriod(values, now),
        accountId: optionalAccount(values),
        json,
      };
    case undefined:
    default:
      throw new UsageError(
        action === undefined ? 'ai-cost needs a report' : `unknown report "ai-cost ${action}"`,
      );
  }
}

function parseKillSwitch(
  action: string | undefined,
  rest: readonly string[],
  values: Values,
): Command {
  const command = `ai-kill-switch ${action ?? ''}`.trim();
  switch (action) {
    case 'status':
      expectArgs(command, rest, 0);
      allowOnly(command, values, ['json']);
      return { name: 'kill-switch-status', json: values.json === true };
    case 'on':
    case 'off':
      expectArgs(command, rest, 0);
      allowOnly(command, values, ['actor', 'reason']);
      return { name: 'kill-switch-set', engaged: action === 'on', change: parseChange(values) };
    case undefined:
    default:
      throw new UsageError(`${command} needs status, on, or off`);
  }
}

function parseBlock(action: string | undefined, rest: readonly string[], values: Values): Command {
  const command = `ai-block ${action ?? ''}`.trim();
  switch (action) {
    case 'list':
      expectArgs(command, rest, 0);
      allowOnly(command, values, ['json']);
      return { name: 'block-list', json: values.json === true };
    case 'on':
    case 'off':
      expectArgs(command, rest, 1);
      allowOnly(command, values, ['actor', 'reason']);
      return {
        name: 'block-set',
        accountId: accountId(rest[0]),
        blocked: action === 'on',
        change: parseChange(values),
      };
    case undefined:
    default:
      throw new UsageError(`${command} needs list, on, or off`);
  }
}

function parsePeriod(values: Values, now: Date): UsagePeriod {
  const { day, month } = values;
  if (typeof day === 'string' && typeof month === 'string') {
    throw new UsageError('give either --day or --month, not both');
  }
  try {
    if (typeof month === 'string') {
      const period = { kind: 'month', month } as const;
      usagePeriodRange(period);
      return period;
    }
    const period = {
      kind: 'day',
      day: typeof day === 'string' ? day : now.toISOString().slice(0, 10),
    } as const;
    parseUtcDay(period.day);
    return period;
  } catch (error) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}

function parseLimit(values: Values, fallback: number): number {
  if (typeof values.limit !== 'string') return fallback;
  const limit = Number(values.limit);
  if (!/^\d+$/.test(values.limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new UsageError(`--limit must be an integer from 1 to ${String(MAX_LIMIT)}`);
  }
  return limit;
}

function parseChange(values: Values): AiControlChange {
  const { actor, reason } = values;
  if (typeof actor !== 'string' || actor.trim() === '') {
    throw new UsageError('--actor is required: who is making this change');
  }
  if (typeof reason !== 'string' || reason.trim() === '') {
    throw new UsageError('--reason is required: why this change is being made');
  }
  return { actor, reason };
}

function optionalAccount(values: Values): string | undefined {
  return typeof values.account === 'string' ? accountId(values.account) : undefined;
}

function optionalMarketplace(values: Values): Marketplace | undefined {
  const { marketplace } = values;
  if (typeof marketplace !== 'string') return undefined;
  if (!(MARKETPLACES as readonly string[]).includes(marketplace)) {
    throw new UsageError(`--marketplace must be one of ${MARKETPLACES.join(', ')}`);
  }
  return marketplace as Marketplace;
}

function optionalTime(values: Values, option: 'since' | 'until'): Date | undefined {
  const value = values[option];
  if (typeof value !== 'string') return undefined;
  const time = new Date(value);
  if (
    !/^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:\d{2}))?$/.test(value) ||
    Number.isNaN(time.getTime())
  ) {
    throw new UsageError(`--${option} must be an ISO 8601 time, for example 2026-10-26T18:00:00Z`);
  }
  return time;
}

function uuid(what: string, value: string | undefined): string {
  if (value === undefined || !UUID.test(value)) {
    throw new UsageError(`${what} must be a UUID, got ${value ?? '(none)'}`);
  }
  return value.toLowerCase();
}

function accountId(value: string | undefined): string {
  if (value === undefined || !UUID.test(value)) {
    throw new UsageError(`account id must be a UUID, got ${value ?? '(none)'}`);
  }
  return value.toLowerCase();
}

function expectArgs(
  command: string,
  args: readonly (string | undefined)[],
  count: number,
  what = 'an account id',
): void {
  const given = args.filter((arg) => arg !== undefined);
  if (given.length !== count) {
    throw new UsageError(
      count === 0
        ? `${command} takes no arguments, got ${given.join(' ')}`
        : `${command} needs ${what}`,
    );
  }
}

function allowOnly(command: string, values: Values, allowed: readonly OptionName[]): void {
  for (const option of Object.keys(values) as OptionName[]) {
    if (!allowed.includes(option)) throw new UsageError(`${command} does not take --${option}`);
  }
}
