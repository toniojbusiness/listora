/**
 * The client updates screens' seed on the real local stack (docs/features/client-updates.md):
 * the control endpoint's `POST /client-updates/client` gives a client of its own who is due
 * their weekly update, whose update the API writes from their sold item, their items, and their
 * pickup; choosing how it goes is kept; and logging it as sent settles what was due, until the
 * line is taken off the log again.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { SeededClientUpdate } from './seed.ts';
import { startLocalStack, type LocalStack } from './stack.ts';

// The seed counts its days in UTC, so the test reads them there.
const ZONE = 'timeZone=UTC';

interface Update {
  due: { due: boolean; label: string };
  summary: string;
  channel?: string;
  reach: { channel: string; address: string }[];
  text: string;
  email: { subject: string; body: string };
  facts: Record<string, unknown>;
  sent: { id: string; sentOn: string; via: string }[];
}

describe('the client updates seed (local e2e stack)', () => {
  let stack: LocalStack;
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'listora-e2e-client-updates-'));
    stack = await startLocalStack({ fakeAiFixturesDir: dir, logDir: join(dir, 'logs') });
  }, 60_000);

  afterAll(async () => {
    await stack.stop();
    await rm(dir, { recursive: true, force: true });
  });

  async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
    const response = await fetch(`${stack.apiUrl}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${stack.accessToken}`,
        ...(method === 'POST' ? { 'idempotency-key': crypto.randomUUID() } : {}),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const text = await response.text();
    expect(response.ok, `${method} ${path}: ${text}`).toBe(true);
    return (text === '' ? undefined : JSON.parse(text)) as T;
  }

  async function seed(): Promise<SeededClientUpdate> {
    const response = await fetch(`${stack.controlUrl}/client-updates/client`, { method: 'POST' });
    expect(response.status).toBe(201);
    return (await response.json()) as SeededClientUpdate;
  }

  it('seeds a client due their update, which the API writes, addresses, and logs as sent', async () => {
    const seeded = await seed();
    expect(seeded.client).toMatchObject({ name: 'Dana Park' });
    expect(seeded.client.codeLetters).toMatch(/^W[A-Z]{2}$/);
    const path = `/v1/client-updates/${seeded.client.id}`;

    // Last sent ten days ago, weekly: due for three days. One item sold on estimated fees
    // (Poshmark's 20% of $100.00 leaves $80.00, 40% of it the client's), two more not listed
    // yet, and all that is unsold goes back ten days from now.
    const update = await api<Update>('GET', `${path}?${ZONE}`);
    expect(update.due).toEqual(expect.objectContaining({ due: true, label: 'Due 3 days ago' }));
    expect(update.summary).toBe('0 listed, 1 sold, about $32.00 owed');
    expect(update.channel).toBe('text');
    expect(update.reach).toEqual([
      { channel: 'text', address: seeded.phone },
      { channel: 'email', address: seeded.email },
    ]);
    expect(update.facts).toMatchObject({
      soldCount: 1,
      owed: { amountCents: 32_00, currency: 'USD' },
      owedEstimated: true,
      listedCount: 0,
      toListCount: 2,
      dueBackNowCount: 0,
      dueBackSoonCount: 2,
    });
    const lines = update.text.split('\n');
    expect(lines.slice(0, 8)).toEqual([
      "Hi Dana, here's this week's update on your items.",
      '',
      'Sold so far: 1',
      `- ${seeded.soldTitle}, $100.00`,
      "Your share so far: about $32.00 (final once the site's fees are in)",
      '',
      'Listed now: 0',
      'Not listed yet: 2',
    ]);
    expect(lines[8]).toMatch(/^Due back soon: 2 items on [A-Z][a-z]{2} \d{1,2}(, \d{4})?$/);
    expect(lines).toHaveLength(9);
    expect(update.email.subject).toMatch(/^Update on your items, [A-Z][a-z]{2} \d{1,2}$/);
    expect(update.email.body).toContain(
      `- ${seeded.soldTitle} (${seeded.client.codeLetters}001), sold `,
    );
    expect(update.sent).toMatchObject([{ via: 'text' }]);

    // The list has the client among the due.
    const list = await api<{
      data: { client: { id: string }; due: { due: boolean }; lastSent?: { via: string } }[];
      dueCount: number;
    }>('GET', `/v1/client-updates?${ZONE}`);
    expect(list.dueCount).toBeGreaterThanOrEqual(1);
    expect(list.data.find((row) => row.client.id === seeded.client.id)).toMatchObject({
      due: { due: true },
      lastSent: { via: 'text' },
    });

    // Email is kept as the client's way.
    const chosen = await api<Update>('PUT', `${path}/channel?${ZONE}`, { channel: 'email' });
    expect(chosen.channel).toBe('email');

    // Sent by email today: no longer due, and the log has it on top.
    const sent = await api<Update>('POST', `${path}/sent?${ZONE}`, { via: 'email' });
    expect(sent.due.due).toBe(false);
    expect(sent.due.label).toMatch(/^Next due /);
    expect(sent.sent.map((line) => line.via)).toEqual(['email', 'text']);
    const today = new Date().toISOString().slice(0, 10);
    expect(sent.sent[0]?.sentOn).toBe(today);

    // Marked by mistake: off the log, and due again.
    await api('DELETE', `${path}/sent/${sent.sent[0]?.id ?? ''}`);
    const undone = await api<Update>('GET', `${path}?${ZONE}`);
    expect(undone.due.due).toBe(true);
    expect(undone.sent).toHaveLength(1);
    expect(undone.channel).toBe('email');

    // A second seed is a client of its own.
    const again = await seed();
    expect(again.client.id).not.toBe(seeded.client.id);
    expect(again.client.codeLetters).not.toBe(seeded.client.codeLetters);
  }, 90_000);
});
