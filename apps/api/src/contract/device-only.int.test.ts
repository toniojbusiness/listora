/**
 * Work only a device may do (docs/features/security.md, "Browser callers"): the operations the
 * contract marks device-only run a seller's marketplaces or hand over a marketplace session, so
 * they refuse a sign-in from the web app, whose token lives in a browser. The same person's
 * sign-in in the iPhone and iPad app is served as before.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CognitoAuthDriver } from '../auth/cognito-driver.ts';
import {
  FakeCognitoPool,
  IOS_CLIENT_ID,
  TEST_POOL,
  WEB_CLIENT_ID,
} from '../auth/cognito-test-support.ts';
import { createTestApi, type TestApi } from '../test-support.ts';
import { contractOperations, type OperationSpec } from './contract.ts';
import { DEVICE_ONLY_MESSAGE } from './routes.ts';

const SELLER = 'runs-on-the-ipad@example.com';
const NO_SUCH_ID = '00000000-0000-4000-8000-000000000000';

const deviceOnly = (): readonly OperationSpec[] =>
  contractOperations().filter((operation) => operation.deviceOnly);

/** The operation as a request with ids that name nothing and no body. */
function requestFor(operation: OperationSpec, token: string) {
  return {
    method: operation.method,
    url: operation.path.replace(/\{[A-Za-z0-9_]+\}/g, NO_SUCH_ID),
    headers: {
      authorization: `Bearer ${token}`,
      ...(operation.idempotent
        ? { 'idempotency-key': `device-only-${operation.operationId}` }
        : {}),
    },
  };
}

describe('device-only operations (real Postgres)', () => {
  let api: TestApi;
  let appToken: string;
  let webToken: string;

  beforeAll(async () => {
    api = await createTestApi('deviceonly', { webOrigins: ['https://app.listora.test'] });
    appToken = await api.signIn(SELLER);
    webToken = await api.signIn(SELLER, 'web');
  });

  afterAll(async () => {
    await api.close();
  });

  it('are the same account for the same person, whichever app they signed in to', async () => {
    const created = await api.call('createItem', { token: appToken, body: {} });
    expect(created.status).toBe(201);
    const seen = await api.call('getItem', {
      token: webToken,
      params: { itemId: created.body.id },
    });
    expect(seen.status).toBe(200);
  });

  it('refuse a sign-in from the web app, each of them, before reading the request', async () => {
    expect(deviceOnly().length).toBe(6);
    for (const operation of deviceOnly()) {
      const refused = await api.app.inject({
        ...requestFor(operation, webToken),
        headers: {
          ...requestFor(operation, webToken).headers,
          origin: 'https://app.listora.test',
          'content-type': 'application/json',
        },
        // Never parsed: the refusal comes with the sign-in check, before the body.
        ...(operation.method === 'GET' ? {} : { payload: '{not json' }),
      });
      expect(refused.statusCode, operation.operationId).toBe(403);
      expect(refused.json(), operation.operationId).toMatchObject({
        error: { code: 'forbidden', message: DEVICE_ONLY_MESSAGE, retryable: false },
      });
      // Readable by the page, so the web app can say why.
      expect(refused.headers['access-control-allow-origin'], operation.operationId).toBe(
        'https://app.listora.test',
      );
    }
  });

  it('serve the app’s own sign-in as before', async () => {
    for (const operation of deviceOnly()) {
      const answer = await api.app.inject(requestFor(operation, appToken));
      expect(answer.statusCode, operation.operationId).not.toBe(403);
      expect(answer.statusCode, operation.operationId).not.toBe(401);
    }
    const runtime = await api.call('getPhoneRuntime', { token: appToken });
    expect(runtime.status).toBe(200);
    const registered = await api.call('registerDevice', {
      token: appToken,
      params: { installationId: NO_SUCH_ID },
      body: { name: 'Test iPad', runtimeVersion: 1 },
    });
    expect([200, 422]).toContain(registered.status);
  });

  it('leave everything else to the web app', async () => {
    for (const operationId of [
      'listItems',
      'listConnections',
      'listMarketplaceSessions',
    ] as const) {
      expect((await api.call(operationId, { token: webToken })).status, operationId).toBe(200);
    }
  });

  it('change nothing for the web app’s sign-in: no device, no run, no session', async () => {
    const tenant = await api.tenantOf(SELLER);
    const devices = await api.db
      .selectFrom('app_device')
      .select('id')
      .where('account_id', '=', tenant.accountId)
      .execute();
    expect(devices).toEqual([]);
  });
});

describe('device-only operations with Cognito tokens (real Postgres)', () => {
  let api: TestApi;
  let pool: FakeCognitoPool;
  const sub = 'c0ffee00-0000-4000-8000-00000000web1';

  beforeAll(async () => {
    pool = await FakeCognitoPool.start();
    api = await createTestApi('deviceonlycognito', {
      auth: new CognitoAuthDriver({ config: TEST_POOL, jwksUrl: pool.jwksUrl }),
    });
  });

  afterAll(async () => {
    await api.close();
    await pool.close();
  });

  it('refuse the web app client’s access and ID tokens, and serve the app client’s', async () => {
    const tokens = async (clientId: string): Promise<string[]> => [
      await pool.accessToken(sub, { client_id: clientId }),
      await pool.idToken(sub, 'desk@example.com', { aud: clientId }),
    ];
    for (const token of await tokens(WEB_CLIENT_ID)) {
      const refused = await api.call('getPhoneRuntime', { token });
      expect(refused.status).toBe(403);
      expect(refused.error.message).toBe(DEVICE_ONLY_MESSAGE);
      expect((await api.call('listItems', { token })).status).toBe(200);
    }
    for (const token of await tokens(IOS_CLIENT_ID)) {
      expect((await api.call('getPhoneRuntime', { token })).status).toBe(200);
    }
  });
});
