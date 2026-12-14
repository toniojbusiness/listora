import {
  loadOpenLines,
  loadPaidStatements,
  type ConsignmentLine,
  type PaidStatement,
} from '@listora/consignment';
import type { DbExecutor } from '@listora/db';
import type { FastifyInstance } from 'fastify';

import { findClient, listClientRows, type ClientRow } from '../clients/repository.ts';
import { sellerDay, type SellerDay } from '../consignment/checks.ts';
import { contractRoute } from '../contract/routes.ts';
import { notFound, validationFailed } from '../errors.ts';
import type { ApiRouteContext } from '../features.ts';
import { loadProfile } from '../profile/repository.ts';
import { dayIn } from '../profit/routes.ts';
import type { Tenant } from '../tenancy.ts';
import { byDue, updateDue } from './due.ts';
import { itemTally, unpaidFacts, type ItemCountRow } from './facts.ts';
import {
  deleteSent,
  insertSent,
  loadChannels,
  loadItemCounts,
  loadLatestSent,
  loadSentLog,
  saveChannel,
  type SentRow,
} from './repository.ts';
import { reachOf, updateSummaryView, updateView, type UpdateParts } from './views.ts';

/**
 * Client updates (docs/features/client-updates.md): who is due one (`listClientUpdates`), the
 * update written for a client (`getClientUpdate`), how it goes to them
 * (`setClientUpdateChannel`), and the sent log (`recordClientUpdateSent`,
 * `deleteClientUpdateSent`). The wording and the due rules are here, on the server, so every
 * app shows the same message and the same list. Nothing here sends a message, and nothing
 * reaches a marketplace or a messaging service: the seller sends the update themselves.
 */
export function registerClientUpdatesRoutes(app: FastifyInstance, deps: ApiRouteContext): void {
  contractRoute(app, deps, 'listClientUpdates', async ({ tenant, db, query }) => {
    const day = sellerDay(query.timeZone, deps.now());
    const [clients, books, latest] = await Promise.all([
      listClientRows(db, tenant),
      loadBooks(db, tenant, day),
      loadLatestSent(db, tenant),
    ]);
    const rows = clients
      .map((client) => {
        const sent = latest.get(client.id);
        return updateParts(client, books, day, sent === undefined ? [] : [sent]);
      })
      .sort((a, b) =>
        byDue({ due: a.due, number: a.client.number }, { due: b.due, number: b.client.number }),
      );
    return {
      status: 200,
      body: {
        data: rows.map((parts) => updateSummaryView(parts, day.today)),
        dueCount: rows.filter((parts) => parts.due.due).length,
      },
    };
  });

  contractRoute(app, deps, 'getClientUpdate', async ({ tenant, db, params, query }) => {
    const day = sellerDay(query.timeZone, deps.now());
    const client = await findClient(db, tenant, params.clientId);
    if (!client) throw notFound('Client');
    return { status: 200, body: await clientUpdate(db, tenant, client, day) };
  });

  contractRoute(
    app,
    deps,
    'setClientUpdateChannel',
    async ({ tenant, db, params, query, body }) => {
      const day = sellerDay(query.timeZone, deps.now());
      const client = await findClient(db, tenant, params.clientId);
      if (!client) throw notFound('Client');
      if (!reachOf(client).some((way) => way.channel === body.channel)) {
        const missing = body.channel === 'text' ? 'phone number' : 'email address';
        throw validationFailed(
          [{ field: 'channel', message: `the client has no ${missing}` }],
          `Client ${String(client.number)} has no ${missing}. Add one on their profile first.`,
        );
      }
      await saveChannel(db, tenant, client.id, body.channel);
      return { status: 200, body: await clientUpdate(db, tenant, client, day) };
    },
  );

  contractRoute(
    app,
    deps,
    'recordClientUpdateSent',
    async ({ tenant, db, params, query, body }) => {
      const day = sellerDay(query.timeZone, deps.now());
      const client = await findClient(db, tenant, params.clientId);
      if (!client) throw notFound('Client');
      await insertSent(db, tenant, { clientId: client.id, sentOn: day.today, via: body.via });
      return { status: 201, body: await clientUpdate(db, tenant, client, day) };
    },
  );

  contractRoute(app, deps, 'deleteClientUpdateSent', async ({ tenant, db, params }) => {
    if (!(await deleteSent(db, tenant, params.clientId, params.sentId))) {
      throw notFound('A sent update');
    }
    return { status: 204 };
  });
}

/** What the clients' updates are written from, of one client or of all. */
interface Books {
  sellerName: string | null;
  unpaid: Map<string, ConsignmentLine[]>;
  paid: Map<string, PaidStatement[]>;
  items: Map<string, ItemCountRow[]>;
  channels: Awaited<ReturnType<typeof loadChannels>>;
}

async function loadBooks(
  db: DbExecutor,
  tenant: Tenant,
  day: SellerDay,
  filter: { clientId?: string } = {},
): Promise<Books> {
  const [profile, unpaid, paid, items, channels] = await Promise.all([
    loadProfile(db, tenant),
    loadOpenLines(db, tenant.accountId, day.timeZone, filter),
    loadPaidStatements(db, tenant.accountId, filter),
    loadItemCounts(db, tenant, filter),
    loadChannels(db, tenant, filter),
  ]);
  return {
    sellerName: profile.displayName,
    unpaid: Map.groupBy(unpaid, (line) => line.clientId),
    paid: Map.groupBy(paid, (statement) => statement.clientId),
    items: Map.groupBy(items, (row) => row.clientId),
    channels,
  };
}

function updateParts(
  client: ClientRow,
  books: Books,
  day: SellerDay,
  sent: readonly SentRow[],
): UpdateParts {
  const unpaid = books.unpaid.get(client.id) ?? [];
  const paid = books.paid.get(client.id) ?? [];
  const tally = itemTally(books.items.get(client.id) ?? [], day.today);
  const latestOf = (pick: (statement: PaidStatement) => string): string | null =>
    paid.map(pick).sort().at(-1) ?? null;
  return {
    client,
    facts: {
      clientName: client.name,
      sellerName: books.sellerName,
      cadence: client.update_cadence,
      today: day.today,
      ...unpaidFacts(unpaid),
      lastPaidOn: latestOf((statement) => statement.paidOn),
      payoutLabel: client.payout_label,
      tally,
    },
    due: updateDue({
      cadence: client.update_cadence,
      today: day.today,
      clientSince: dayIn(day.timeZone, client.created_at),
      lastSentOn: sent[0]?.sent_on ?? null,
      latestPaidMonth: latestOf((statement) => statement.month),
      hasItems: tally.items > 0 || unpaid.length > 0,
    }),
    chosenChannel: books.channels.get(client.id),
    sent,
  };
}

/** The client's update as it is now. */
async function clientUpdate(db: DbExecutor, tenant: Tenant, client: ClientRow, day: SellerDay) {
  const [books, sent] = await Promise.all([
    loadBooks(db, tenant, day, { clientId: client.id }),
    loadSentLog(db, tenant, client.id),
  ]);
  return updateView(updateParts(client, books, day, sent), day.today);
}
