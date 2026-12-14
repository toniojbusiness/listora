/**
 * The money screens' seed on the real local stack (docs/features/consignment.md): the control
 * endpoint's `POST /consignment/sale` gives a client of its own with one sold item whose fees
 * are an estimate, so the split is estimated and the statement cannot be paid; typing the
 * site's payout makes both final and is the sale's own payout; the statement is then paid.
 */
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { SeededClientSale } from './seed.ts';
import { startLocalStack, type LocalStack } from './stack.ts';

const ZONE = 'timeZone=America%2FNew_York';
const usd = (amountCents: number) => ({ amountCents, currency: 'USD' });

describe('the consignment seed (local e2e stack)', () => {
  let stack: LocalStack;
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'listora-e2e-consignment-'));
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

  async function seed(): Promise<SeededClientSale> {
    const response = await fetch(`${stack.controlUrl}/consignment/sale`, { method: 'POST' });
    expect(response.status).toBe(201);
    return (await response.json()) as SeededClientSale;
  }

  it('seeds a client sale with estimated fees, which a typed payout makes final and payable', async () => {
    const seeded = await seed();
    expect(seeded.client).toMatchObject({ name: 'Mo Vance' });
    expect(seeded.client.codeLetters).toMatch(/^Q[A-Z]{2}$/);
    expect(seeded.item.clientCode).toBe(`${seeded.client.codeLetters}001`);
    expect(seeded.salePriceCents).toBe(100_00);

    // Poshmark reports no fees: the split is from the fee table's 20%, and says so.
    const split = await api<{
      lines: { basis: string; net: unknown; clientShare: unknown }[];
      sitePayoutNeeded: boolean;
      sitePayoutAllowed: boolean;
    }>('GET', `/v1/consignment/sales/${seeded.saleId}/split?${ZONE}`);
    expect(split).toMatchObject({ sitePayoutNeeded: true, sitePayoutAllowed: true });
    expect(split.lines).toMatchObject([
      { basis: 'estimated', net: usd(80_00), clientShare: usd(32_00) },
    ]);

    const month = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/New_York',
      year: 'numeric',
      month: '2-digit',
    }).format(new Date());
    const statementPath = `/v1/consignment/clients/${seeded.client.id}/statements/${month}`;
    const open = await api<{ payBlocker?: string; totals: { lineCount: number } }>(
      'GET',
      `${statementPath}?${ZONE}`,
    );
    expect(open).toMatchObject({ payBlocker: 'estimated_lines', totals: { lineCount: 1 } });

    // The site paid $82.50: the split is final, and the sale's own payout is the one typed.
    const typed = await api<{ lines: unknown[]; sitePayoutNeeded: boolean }>(
      'PUT',
      `/v1/consignment/sales/${seeded.saleId}/site-payout?${ZONE}`,
      { payout: usd(82_50) },
    );
    expect(typed.sitePayoutNeeded).toBe(false);
    expect(typed.lines).toMatchObject([
      { basis: 'entered', net: usd(82_50), clientShare: usd(33_00), sellerShare: usd(49_50) },
    ]);
    expect(await api('GET', `/v1/sales/${seeded.saleId}`)).toMatchObject({
      feesEstimated: false,
      netProceeds: usd(82_50),
    });

    const ready = await api<{ payBlocker?: string; totals: { clientTotal: unknown } }>(
      'GET',
      `${statementPath}?${ZONE}`,
    );
    expect(ready.payBlocker).toBeUndefined();
    expect(ready.totals.clientTotal).toEqual(usd(33_00));
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(
      new Date(),
    );
    const paid = await api<{ status: string; payout: unknown }>('POST', `${statementPath}/payout`, {
      paidOn: today,
      timeZone: 'America/New_York',
      expectedTotal: usd(33_00),
    });
    expect(paid).toMatchObject({
      status: 'paid',
      payout: { amount: usd(33_00), method: { label: 'Venmo', handle: '@mo-vance' } },
    });

    // A second seed is a client of its own, so its statement holds its sale alone.
    const again = await seed();
    expect(again.client.id).not.toBe(seeded.client.id);
    expect(again.client.codeLetters).not.toBe(seeded.client.codeLetters);
  }, 60_000);
});
