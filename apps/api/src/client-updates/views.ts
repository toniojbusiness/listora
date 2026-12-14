/** The contract's views of a client's update (docs/features/client-updates.md). */
import type {
  ClientUpdate,
  ClientUpdateReach,
  ClientUpdateSent,
  ClientUpdateSummary,
} from '@listora/api-contract';
import type { ClientUpdateChannel } from '@listora/db';

import type { ClientRow } from '../clients/repository.ts';
import { itemClientView } from '../clients/views.ts';
import { usd } from '../consignment/views.ts';
import type { Day } from './days.ts';
import { dueLabel, type UpdateDue } from './due.ts';
import type { UpdateFacts } from './facts.ts';
import { updateSummary, writeClientUpdate } from './message.ts';
import type { SentRow } from './repository.ts';

/** A client's update as the routes assemble it. */
export interface UpdateParts {
  client: ClientRow;
  facts: UpdateFacts;
  due: UpdateDue;
  /** The way the seller chose for the client, if they chose one. */
  chosenChannel: ClientUpdateChannel | undefined;
  /** The client's sent log, the newest first; for a summary, only its latest line. */
  sent: readonly SentRow[];
}

/** The ways the client's profile allows, a text first. */
export function reachOf(client: ClientRow): ClientUpdateReach[] {
  return [
    ...(client.phone === null ? [] : [{ channel: 'text' as const, address: client.phone }]),
    ...(client.email === null ? [] : [{ channel: 'email' as const, address: client.email }]),
  ];
}

/** The way the update goes: the chosen one while the profile still allows it, else the first. */
export function channelOf(
  client: ClientRow,
  chosen: ClientUpdateChannel | undefined,
): ClientUpdateChannel | undefined {
  const reach = reachOf(client);
  return reach.find((way) => way.channel === chosen)?.channel ?? reach[0]?.channel;
}

function sentView(row: SentRow): ClientUpdateSent {
  return {
    id: row.id,
    sentOn: row.sent_on,
    via: row.via,
    createdAt: row.created_at.toISOString(),
  };
}

function head(parts: UpdateParts, today: Day) {
  const channel = channelOf(parts.client, parts.chosenChannel);
  return {
    client: itemClientView(parts.client),
    cadence: parts.client.update_cadence,
    due: {
      due: parts.due.due,
      ...(parts.due.dueOn === null ? {} : { dueOn: parts.due.dueOn }),
      label: dueLabel(parts.due, today),
    },
    summary: updateSummary(parts.facts),
    ...(channel === undefined ? {} : { channel }),
  };
}

export function updateSummaryView(parts: UpdateParts, today: Day): ClientUpdateSummary {
  const latest = parts.sent[0];
  return {
    ...head(parts, today),
    ...(latest === undefined ? {} : { lastSent: sentView(latest) }),
  };
}

export function updateView(parts: UpdateParts, today: Day): ClientUpdate {
  const { facts } = parts;
  const written = writeClientUpdate(facts);
  return {
    ...head(parts, today),
    reach: reachOf(parts.client),
    text: written.text,
    email: written.email,
    facts: {
      soldCount: facts.sold.length,
      returnedCount: facts.returnedCount,
      owed: usd(facts.owedCents),
      owedEstimated: facts.estimated,
      ...(facts.lastPaidOn === null ? {} : { lastPaidOn: facts.lastPaidOn }),
      listedCount: facts.tally.listed,
      toListCount: facts.tally.toList,
      dueBackNowCount: facts.tally.backNow,
      dueBackSoonCount: facts.tally.backSoon,
      ...(facts.tally.backSoonFirstOn === null
        ? {}
        : { dueBackSoonOn: facts.tally.backSoonFirstOn }),
    },
    sent: parts.sent.map(sentView),
  };
}
