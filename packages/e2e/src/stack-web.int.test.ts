import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { E2E_EMAIL, stackEnvironment, startLocalStack, type LocalStack } from './stack.ts';

const WEB_ORIGIN = 'http://127.0.0.1:5173';

/** The stack as the web app's tests start it: the API serves that origin's pages. */
describe('local e2e stack with a web origin (real Postgres)', () => {
  let stack: LocalStack;
  let dir: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'listora-e2e-web-test-'));
    stack = await startLocalStack({ fakeAiFixturesDir: dir, webOrigin: WEB_ORIGIN });
  }, 60_000);

  afterAll(async () => {
    await stack.stop();
    await rm(dir, { recursive: true, force: true });
  });

  const get = (path: string, headers: Record<string, string>): Promise<Response> =>
    fetch(`${stack.apiUrl}${path}`, { headers });

  it('lets the web origin read the API’s answers, and no other origin', async () => {
    expect(stack.webOrigin).toBe(WEB_ORIGIN);
    const web = { authorization: `Bearer ${stack.webSeller?.accessToken ?? ''}` };

    const listed = await get('/v1/items', { ...web, origin: WEB_ORIGIN });
    expect(listed.status).toBe(200);
    expect(listed.headers.get('access-control-allow-origin')).toBe(WEB_ORIGIN);
    expect(listed.headers.get('cache-control')).toBe('no-store');

    const stranger = await get('/v1/items', { ...web, origin: 'http://127.0.0.1:5174' });
    expect(stranger.status).toBe(200);
    expect(stranger.headers.get('access-control-allow-origin')).toBeNull();

    const preflight = await fetch(`${stack.apiUrl}/v1/items`, {
      method: 'OPTIONS',
      headers: { origin: WEB_ORIGIN, 'access-control-request-method': 'POST' },
    });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-headers')).toContain('authorization');

    // A page, never a person.
    const anonymous = await get('/v1/items', { origin: WEB_ORIGIN });
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get('www-authenticate')).toBe('Bearer');
    expect(anonymous.headers.get('access-control-allow-origin')).toBe(WEB_ORIGIN);
  });

  it('signs the first seller in as the web app too: the same account, a browser’s token', async () => {
    expect(stack.webSeller?.email).toBe(E2E_EMAIL);
    expect(stack.webSeller?.accessToken).not.toBe(stack.accessToken);
    const app = { authorization: `Bearer ${stack.accessToken}` };
    const web = { authorization: `Bearer ${stack.webSeller?.accessToken ?? ''}` };

    // What the app's sign-in made, the web app's sign-in sees.
    const seeded = await fetch(`${stack.controlUrl}/items`, { method: 'POST' });
    const { id } = (await seeded.json()) as { id: string };
    expect((await get(`/v1/items/${id}`, web)).status).toBe(200);
    const connections = await get('/v1/connections/ebay', web);
    expect(await connections.json()).toMatchObject({ status: 'connected' });

    // Only a device runs her marketplaces.
    const refused = await get('/v1/phone-runtime', web);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ error: { code: 'forbidden' } });
    expect((await get('/v1/phone-runtime', app)).status).toBe(200);
  });

  it('hands the origin and the web seller to the command it runs', () => {
    expect(stackEnvironment(stack)).toMatchObject({
      LISTORA_E2E_WEB_ORIGIN: WEB_ORIGIN,
      LISTORA_E2E_WEB_ACCESS_TOKEN: stack.webSeller?.accessToken,
      LISTORA_E2E_ACCESS_TOKEN: stack.accessToken,
    });
  });
});
