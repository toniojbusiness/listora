/**
 * The account import's operator commands (docs/features/account-import.md, Running it):
 * `import-copy check|load` queues the job for the worker, which is the one that reaches the
 * photo storage where the copy is staged, and `import-copy status` reads what the job recorded
 * and what the account holds. Every line is a kind and a count: no title, name, price, total,
 * or address of the seller is ever printed, and the account is named by its id.
 */
import { IMPORT_ACTIONS, importStatus, queueAccountImport } from '@listora/account-import';
import type { ImportStatus, RecordedOutcome } from '@listora/account-import';
import type { JsonObject, JsonValue } from '@listora/db';

import type { Command } from './args.ts';
import { CommandError, type CommandContext } from './commands.ts';
import { formatTable } from './format.ts';

type ImportCopyCommand = Extract<Command, { name: 'import-copy-queue' | 'import-copy-status' }>;

export async function runImportCopyCommand(
  command: ImportCopyCommand,
  context: CommandContext,
): Promise<void> {
  const { db, write } = context;
  const account = await db
    .selectFrom('account')
    .select('id')
    .where('id', '=', command.accountId)
    .executeTakeFirst();
  if (account === undefined) throw new CommandError(`no account ${command.accountId}`);

  if (command.name === 'import-copy-queue') {
    await queueAccountImport(db, {
      runId: command.runId,
      accountId: command.accountId,
      mode: command.mode,
      ...(command.manifestSha256 === undefined ? {} : { manifestSha256: command.manifestSha256 }),
    });
    context.logger.info(
      { runId: command.runId, accountId: command.accountId, mode: command.mode },
      'account import queued',
    );
    write(
      `Queued the ${command.mode} of run ${command.runId} for account ${command.accountId}.\n` +
        `The worker runs it. See: import-copy status --run ${command.runId} --account ${command.accountId}\n`,
    );
    return;
  }

  const status = await importStatus(db, command.accountId, command.runId);
  write(command.json ? `${JSON.stringify(statusJson(status), null, 2)}\n` : statusText(status));
}

/** The status without a single amount of money: counts, and what each outcome recorded. */
function statusJson(status: ImportStatus): JsonObject {
  const { numbers } = status;
  return {
    job: status.job === undefined ? null : { ...status.job },
    outcomes: status.outcomes.map((outcome) => ({
      action: outcome.action,
      at: outcome.at.toISOString(),
      report: outcome.report,
    })),
    account: {
      counts: { ...numbers.counts },
      itemsByStatus: { ...numbers.itemsByStatus } as JsonObject,
      itemsToSort: status.itemsToSort,
      clients: status.clients,
      pickups: status.pickups,
      photosByStatus: { ...status.photosByStatus },
      listingsWithMarketplaceId: numbers.listingsWithMarketplaceId,
      salesThatStand: numbers.standing.salesCount,
      itemsSold: numbers.standing.itemsSold,
      itemsWithCost: numbers.itemsWithCost,
      itemsInHauls: numbers.itemsInHauls,
    },
  };
}

/** A recorded count or word as text; a report holds nothing else. */
function word(value: JsonValue | undefined): string {
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
    ? String(value)
    : '';
}

function counted(value: JsonValue | undefined): [string, string][] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [];
  return Object.entries(value).map(([kind, count]) => [kind, word(count)]);
}

function texts(value: JsonValue | undefined): string[] {
  return Array.isArray(value) ? value.filter((entry) => typeof entry === 'string') : [];
}

function records(value: JsonValue | undefined): JsonObject[] {
  return Array.isArray(value)
    ? value.filter(
        (entry): entry is JsonObject =>
          typeof entry === 'object' && entry !== null && !Array.isArray(entry),
      )
    : [];
}

/** The automation that was on in the copy, in words, in one order. */
function switchedOffWords(value: JsonValue | undefined): string[] {
  const off = new Map(counted(value));
  const some = (key: string): boolean => !['', 'false', '0'].includes(off.get(key) ?? '');
  return [
    ...(some('listingRefresh') ? ['listing refresh'] : []),
    ...(some('relistToRefresh') ? ['relisting to refresh'] : []),
    ...(some('priceDropRules') ? [`${off.get('priceDropRules') ?? ''} price drop rules`] : []),
    ...(some('itemRefreshCadences')
      ? [`the refresh cadence of ${off.get('itemRefreshCadences') ?? ''} items`]
      : []),
  ];
}

/** The kinds a load counts, in one order, by the names the status uses. */
const LOADED_KINDS: readonly (readonly [string, string])[] = [
  ['items', 'items'],
  ['photos', 'photos'],
  ['listings', 'listings'],
  ['sales', 'sales'],
  ['saleItems', 'items sold'],
  ['feeLines', 'fee lines'],
  ['hauls', 'hauls'],
  ['storageLocations', 'storage locations'],
  ['expenses', 'expenses'],
  ['priceDropRules', 'price drop rules'],
];

function loadedCounts(value: JsonValue | undefined): [string, string][] {
  const counts = new Map(counted(value));
  return LOADED_KINDS.map(([key, name]) => [name, counts.get(key) ?? '0']);
}

function outcomeText(outcome: RecordedOutcome): string {
  const { report } = outcome;
  const lines: string[] = [];
  const at = outcome.at.toISOString();
  switch (outcome.action) {
    case IMPORT_ACTIONS.loaded:
      lines.push(`${at}  LOADED: the account held the whole copy, to the cent, when it was kept`);
      lines.push(formatTable(['Kind', 'Loaded'], loadedCounts(report['counts']), [1]));
      break;
    case IMPORT_ACTIONS.refused:
      lines.push(`${at}  REFUSED (${word(report['refusal'])}): nothing was loaded`);
      for (const detail of texts(report['details'])) lines.push(`  - ${detail}`);
      break;
    case IMPORT_ACTIONS.checked: {
      const problems = texts(report['problems']);
      lines.push(
        `${at}  CHECKED: ${problems.length === 0 ? 'the copy can be loaded' : 'the copy cannot be loaded as it is'}`,
      );
      lines.push(
        formatTable(
          ['Kind', 'Manifest', 'Copy', ''],
          records(report['countChecks']).map((check) => [
            word(check['kind']),
            word(check['manifest']),
            word(check['copy']),
            check['manifest'] === check['copy'] ? 'ok' : 'DIFFERS',
          ]),
          [1, 2],
        ),
      );
      for (const problem of problems) lines.push(`  problem: ${problem}`);
      const off = switchedOffWords(report['switchedOff']);
      if (off.length > 0) lines.push(`  was on, arrives switched off: ${off.join(', ')}`);
      for (const skipped of records(report['notLoaded'])) {
        lines.push(
          `  not loaded: ${word(skipped['count'])} ${word(skipped['kind'])} (${word(skipped['why'])})`,
        );
      }
      break;
    }
    default:
      lines.push(`${at}  ${outcome.action}`);
  }
  return lines.join('\n');
}

function statusText(status: ImportStatus): string {
  const { numbers } = status;
  const job =
    status.job === undefined
      ? 'no job of this run waits'
      : `${status.job.running ? 'running' : 'waiting'}, tries so far ${String(status.job.attempts)}` +
        (status.job.lastError === null ? '' : `, last error: ${status.job.lastError}`);
  const byStatus = Object.entries(numbers.itemsByStatus)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, count]) => `${String(count)} ${name}`)
    .join(', ');
  const photos = Object.entries(status.photosByStatus)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, count]) => `${String(count)} ${name}`)
    .join(', ');
  const account: [string, string][] = [
    ['items', `${String(numbers.counts.items)}${byStatus === '' ? '' : ` (${byStatus})`}`],
    ['items in To sort', String(status.itemsToSort)],
    ['clients', String(status.clients)],
    ['pickups', String(status.pickups)],
    ['photos', `${String(numbers.counts.photos)}${photos === '' ? '' : ` (${photos})`}`],
    [
      'listings',
      `${String(numbers.counts.listings)} (${String(numbers.listingsWithMarketplaceId)} with a marketplace id)`,
    ],
    ['sales', `${String(numbers.counts.sales)} (${String(numbers.standing.salesCount)} stand)`],
    [
      'items sold',
      `${String(numbers.counts.saleItems)} (${String(numbers.standing.itemsSold)} in sales that stand)`,
    ],
    ['fee lines', String(numbers.counts.feeLines)],
    ['hauls', `${String(numbers.counts.hauls)} (${String(numbers.itemsInHauls)} items in them)`],
    ['items with a cost', String(numbers.itemsWithCost)],
    ['storage locations', String(numbers.counts.storageLocations)],
    ['expenses', String(numbers.counts.expenses)],
    ['price drop rules', String(numbers.counts.priceDropRules)],
  ];
  return [
    `Job: ${job}`,
    '',
    status.outcomes.length === 0
      ? 'Nothing recorded for this run yet.'
      : status.outcomes.map(outcomeText).join('\n\n'),
    '',
    'The account now:',
    formatTable(['Kind', 'Count'], account),
    '',
  ].join('\n');
}
