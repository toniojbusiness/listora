// An in-memory clients API that behaves as the server does, for the screens' tests: numbers
// kept for good, letters unique, codes given in order and refused when taken, moves that take
// a code away, and an owner's page with what sold under what is still for sale (the iPad's
// FakeClientsService; docs/features/clients.md, "Codes" and "The order of a page").
import { errorResponse, type ApiHandler } from '../../../testing/app.tsx';
import type { Client, ItemSummary } from '../items.ts';
import { belongs, isForSale, isSold, type ItemsFilter } from '../items.ts';
import { checkTypedCode, codeNumber, formatCode } from '../rules.ts';
import { client as clientFixture } from './fixtures.ts';

export interface FakeServer {
  readonly handler: ApiHandler;
  clients: Client[];
  items: ItemSummary[];
  /** Every change the page sent: its method, path, and body. */
  readonly changes: { method: string; path: string; body: unknown }[];
  /** While set, every list of items is refused. */
  failItems: boolean;
  item(title: string): ItemSummary;
}

const json = (body: unknown, status = 200): Response => Response.json(body, { status });

export function fakeServer(seed: {
  readonly clients?: readonly Client[];
  readonly items?: readonly ItemSummary[];
}): FakeServer {
  const server: FakeServer = {
    clients: [...(seed.clients ?? [])],
    items: [...(seed.items ?? [])],
    changes: [],
    failItems: false,
    item: (title) => {
      const found = server.items.find((entry) => entry.title === title);
      if (found === undefined) throw new Error(`no item titled ${title}`);
      return found;
    },
    handler: async (request) => answer(request),
  };
  let highestNumber = Math.max(0, ...server.clients.map((entry) => entry.number));

  /** The clients as `listClients` answers them: the counts and next codes follow the items. */
  const listed = (): Client[] =>
    server.clients
      .toSorted((left, right) => left.number - right.number)
      .map((entry) => {
        const own = server.items.filter((item) => item.client?.id === entry.id);
        const used = own
          .filter((item) => item.clientCode?.startsWith(entry.codeLetters) === true)
          .map((item) => codeNumber(item.clientCode) ?? 0);
        // A next code she set: the first number at or after it that no item of the client has.
        let fromSet = codeNumber(entry.nextCodeSet);
        while (fromSet !== undefined && used.includes(fromSet)) fromSet += 1;
        // The two groups a client's page leads with, as the API counts them.
        const sold = own.filter(isSold).length;
        const forSale = own.filter(isForSale).length;
        return {
          ...entry,
          itemCount: own.length,
          forSaleItemCount: forSale,
          soldItemCount: sold,
          itemsNote: `${String(forSale)} for sale, ${String(sold)} sold`,
          nextCode: formatCode(
            entry.codeLetters,
            fromSet ??
              Math.max(codeNumber(entry.nextCode) ?? 1, ...used.map((number) => number + 1)),
          ),
        };
      });
  const sync = (): void => {
    server.clients = listed();
  };
  const lettersTaken = (letters: string, exceptId?: string): Client | undefined =>
    server.clients.find((entry) => entry.id !== exceptId && entry.codeLetters === letters);
  const taken = (letters: string, other: Client): Response =>
    errorResponse(
      409,
      'already_exists',
      `Client ${String(other.number)} already has the letters ${letters}.`,
    );
  const replaceItem = (next: ItemSummary): void => {
    server.items = server.items.map((item) => (item.id === next.id ? next : item));
  };
  const takeNextCode = (item: ItemSummary, owner: Client): ItemSummary => {
    sync();
    const current = server.clients.find((entry) => entry.id === owner.id) ?? owner;
    const coded = { ...item, clientCode: current.nextCode };
    replaceItem(coded);
    sync();
    return coded;
  };

  async function answer(request: Request): Promise<Response | undefined> {
    const url = new URL(request.url);
    const path = url.pathname;
    const body: unknown =
      request.method === 'GET' ? undefined : await request.json().catch(() => undefined);
    if (request.method !== 'GET') server.changes.push({ method: request.method, path, body });
    const fields = (body ?? {}) as Record<string, unknown>;

    if (path === '/v1/clients' && request.method === 'GET') {
      sync();
      return json({
        data: server.clients,
        unsortedItemCount: server.items.filter((item) => belongs(item, { kind: 'unsorted' }))
          .length,
        ownItemCount: server.items.filter((item) => item.ownership === 'own').length,
      });
    }
    if (path === '/v1/clients' && request.method === 'POST') {
      const letters = String(fields['codeLetters']).toUpperCase();
      const other = lettersTaken(letters);
      if (other !== undefined) return taken(letters, other);
      highestNumber += 1;
      const created = clientFixture(highestNumber, String(fields['name']), letters, {
        ...(fields as Partial<Client>),
        codeLetters: letters,
      });
      server.clients.push(created);
      return json(created, 201);
    }
    if (path === '/v1/client-code-letters') {
      const words = (url.searchParams.get('name') ?? '').toUpperCase().split(/\s+/u);
      const initials = words
        .map((word) => word.charAt(0))
        .join('')
        .slice(0, 2);
      if (initials.length < 2) return json({ letters: 'XX' });
      const letters =
        lettersTaken(initials) === undefined
          ? initials
          : initials + (words.at(-1)?.charAt(1) ?? 'X');
      return json({ initials, letters });
    }
    const nextCodeMatch = /^\/v1\/clients\/([^/]+)\/next-code$/u.exec(path);
    if (nextCodeMatch !== null && request.method === 'PUT') {
      const existing = server.clients.find((entry) => entry.id === nextCodeMatch[1]);
      if (existing === undefined)
        return errorResponse(404, 'not_found', 'There is no such client.');
      const kept: Client = { ...existing };
      delete kept.nextCodeSet;
      const code = fields['code'];
      const changed: Client =
        typeof code === 'string'
          ? { ...kept, nextCodeSet: formatCode(existing.codeLetters, codeNumber(code) ?? 1) }
          : // Following the items again: the code after the highest one, worked out in `listed`.
            { ...kept, nextCode: formatCode(existing.codeLetters, 1) };
      server.clients = server.clients.map((entry) => (entry.id === existing.id ? changed : entry));
      sync();
      return json(server.clients.find((entry) => entry.id === existing.id));
    }
    const clientMatch = /^\/v1\/clients\/([^/]+)$/u.exec(path);
    if (clientMatch !== null) {
      const existing = server.clients.find((entry) => entry.id === clientMatch[1]);
      if (existing === undefined)
        return errorResponse(404, 'not_found', 'There is no such client.');
      if (request.method === 'PUT') {
        const letters = String(fields['codeLetters']).toUpperCase();
        const other = lettersTaken(letters, existing.id);
        if (other !== undefined) return taken(letters, other);
        // A full replacement: a contact or payout detail left out is cleared.
        const kept: Client = { ...existing };
        delete kept.phone;
        delete kept.email;
        delete kept.payoutMethod;
        const changed: Client = {
          ...kept,
          ...(fields as Partial<Client>),
          codeLetters: letters,
          nextCode:
            letters === existing.codeLetters
              ? existing.nextCode
              : formatCode(letters, codeNumber(existing.nextCode) ?? 1),
        };
        server.clients = server.clients.map((entry) =>
          entry.id === existing.id ? changed : entry,
        );
        return json(changed);
      }
      if (request.method === 'DELETE') {
        if (server.items.some((item) => item.client?.id === existing.id)) {
          return errorResponse(409, 'invalid_state_transition', 'This client still has items.');
        }
        server.clients = server.clients.filter((entry) => entry.id !== existing.id);
        return new Response(null, { status: 204 });
      }
    }
    if (path === '/v1/items' && request.method === 'GET') {
      if (server.failItems) {
        return errorResponse(400, 'bad_request', 'Listora could not read these items.');
      }
      const ownership = url.searchParams.get('ownership');
      const clientId = url.searchParams.get('clientId');
      const filter: ItemsFilter =
        clientId !== null
          ? { kind: 'client', clientId }
          : ownership === 'client'
            ? { kind: 'clients' }
            : ownership === 'own'
              ? { kind: 'own' }
              : { kind: 'unsorted' };
      const sort = url.searchParams.get('sort');
      const byCode = (left: ItemSummary, right: ItemSummary): number =>
        (codeNumber(left.clientCode) ?? Infinity) - (codeNumber(right.clientCode) ?? Infinity);
      // An owner's page: what is still for sale, then what sold with the newest sale first (one
      // with no sale recorded after the dated ones), then what was given back or archived.
      const standing = (entry: ItemSummary): number =>
        isForSale(entry) ? 0 : isSold(entry) ? 1 : 2;
      const soldAt = (entry: ItemSummary): number =>
        isSold(entry) ? Date.parse(entry.sale?.soldAt ?? '') || -Infinity : 0;
      const byStanding = (left: ItemSummary, right: ItemSummary): number =>
        standing(left) - standing(right) || soldAt(right) - soldAt(left);
      const found = server.items.filter((item) => belongs(item, filter));
      const sorted =
        sort === 'client'
          ? found.toSorted(
              (left, right) =>
                (left.client?.number ?? 0) - (right.client?.number ?? 0) ||
                byStanding(left, right) ||
                byCode(left, right),
            )
          : sort === 'client_code'
            ? found.toSorted((left, right) => byStanding(left, right) || byCode(left, right))
            : found.toSorted(byStanding);
      // Pages of the size asked for, so a list longer than one page is read to its end.
      const limit = Number(url.searchParams.get('limit') ?? '25');
      const start = Number(url.searchParams.get('cursor') ?? '0');
      const next = start + limit;
      return json({
        data: sorted.slice(start, next),
        ...(next < sorted.length ? { nextCursor: String(next) } : {}),
      });
    }
    if (path === '/v1/item-owners' && request.method === 'POST') {
      const owner = fields['owner'] as { ownership: string; clientId?: string };
      const target = server.clients.find((entry) => entry.id === owner.clientId);
      const moved = (fields['itemIds'] as string[]).map((id) => {
        const item = server.items.find((entry) => entry.id === id);
        if (item === undefined) throw new Error(`no item ${id}`);
        // An item that changes hands loses the code it had from its former client.
        const { clientCode } = item;
        const rest: ItemSummary = { ...item };
        delete rest.client;
        delete rest.clientCode;
        if (owner.ownership === 'own' || target === undefined) {
          const own: ItemSummary = { ...rest, ownership: 'own' };
          replaceItem(own);
          return own;
        }
        const stays = item.client?.id === target.id;
        const next: ItemSummary = {
          ...rest,
          ownership: 'client',
          client: {
            id: target.id,
            number: target.number,
            name: target.name,
            codeLetters: target.codeLetters,
            color: target.color,
          },
          ...(stays && clientCode !== undefined ? { clientCode } : {}),
        };
        replaceItem(next);
        return fields['assignCodes'] === true && next.clientCode === undefined
          ? takeNextCode(next, target)
          : next;
      });
      sync();
      return json({ data: moved });
    }
    const codeMatch = /^\/v1\/items\/([^/]+)\/client-code$/u.exec(path);
    if (codeMatch !== null && request.method === 'PUT') {
      const item = server.items.find((entry) => entry.id === codeMatch[1]);
      const owner = server.clients.find((entry) => entry.id === item?.client?.id);
      if (item === undefined || owner === undefined) {
        return errorResponse(409, 'invalid_state_transition', "This item is not a client's.");
      }
      const code = fields['code'];
      if (typeof code !== 'string') {
        return json(item.clientCode === undefined ? takeNextCode(item, owner) : item);
      }
      const typed = checkTypedCode(code, owner.codeLetters);
      if (!typed.ok) return errorResponse(422, 'validation_failed', typed.message);
      if (server.items.some((other) => other.id !== item.id && other.clientCode === typed.value)) {
        return errorResponse(
          409,
          'already_exists',
          `Another item already has the code ${typed.value}. Type a different one, or take the next code.`,
        );
      }
      const coded = { ...item, clientCode: typed.value };
      replaceItem(coded);
      sync();
      return json(coded);
    }
    return undefined;
  }

  sync();
  return server;
}
