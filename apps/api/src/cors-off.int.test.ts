/**
 * An environment with no web app (`WEB_ORIGINS` unset, the default) answers the iPad and iPhone
 * app exactly as the API did before it learned to serve a browser: the same status, the same
 * headers, the same bytes, on every route of the contract. This file was written against the API
 * as it was before browser callers and has to keep passing unchanged, so nothing of
 * cors.ts reaches a deployment that did not ask for it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { contractOperations, type OperationSpec } from './contract/contract.ts';
import { createTestApi, type TestApi } from './test-support.ts';

/** A caller's request id is reused as the answer's, so two answers can be compared whole. */
const REQUEST_ID = 'unchanged-for-the-app';
const NO_SUCH_ID = '00000000-0000-4000-8000-000000000000';
/** What a browser adds to a request from a page, which nothing here may react to. */
const BROWSER_HEADERS = {
  origin: 'https://app.listora.test',
  'sec-fetch-mode': 'cors',
  'sec-fetch-site': 'cross-site',
};
/** Headers that only exist for browser callers; no answer may carry one. */
const BROWSER_ONLY =
  /^(access-control-|x-content-type-options$|cross-origin-|timing-allow-origin$)/;

interface Answer {
  status: number;
  headers: Record<string, unknown>;
  body: string;
}

function without(headers: Record<string, unknown>, name: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(headers).filter(([header]) => header !== name));
}

describe('with no web origin configured (real Postgres)', () => {
  let api: TestApi;
  let token: string;

  beforeAll(async () => {
    api = await createTestApi('corsoff');
    token = await api.signIn('ipad-seller@example.com');
  });

  afterAll(async () => {
    await api.close();
  });

  /** One request as the app sends it; the answer without its `date`. */
  const send = async (
    method: string,
    url: string,
    headers: Record<string, string> = {},
  ): Promise<Answer> => {
    const response = await api.app.inject({
      method: method as 'GET',
      url,
      headers: { 'x-request-id': REQUEST_ID, ...headers },
    });
    return {
      status: response.statusCode,
      headers: without(response.headers, 'date'),
      body: response.body,
    };
  };

  const urlOf = (operation: OperationSpec): string =>
    operation.path.replace(/\{[A-Za-z0-9_]+\}/g, NO_SUCH_ID);

  const errorAnswer = (
    status: number,
    code: string,
    message: string,
    headers: Record<string, string> = {},
  ): Answer => {
    const body = JSON.stringify({
      error: { code, message, retryable: false, requestId: REQUEST_ID },
    });
    return {
      status,
      headers: {
        'x-request-id': REQUEST_ID,
        ...headers,
        'content-type': 'application/json; charset=utf-8',
        'content-length': String(Buffer.byteLength(body)),
        connection: 'keep-alive',
      },
      body,
    };
  };

  it('refuses a request with no sign-in on every secured route, in the same bytes', async () => {
    const refusal = errorAnswer(401, 'unauthenticated', 'Sign in to continue.', {
      'www-authenticate': 'Bearer',
    });
    const secured = contractOperations().filter((operation) => operation.secured);
    expect(secured.length).toBeGreaterThan(150);
    for (const operation of secured) {
      for (const headers of [{}, BROWSER_HEADERS]) {
        const answer = await send(operation.method, urlOf(operation), headers);
        // A few routes say how their own answers are cached; that is theirs, as before.
        expect(
          { ...answer, headers: without(answer.headers, 'cache-control') },
          operation.operationId,
        ).toEqual(refusal);
      }
    }
  });

  it('answers a signed-in request the same with or without a browser’s headers', async () => {
    // Deleting the account would end the session the rest of the loop uses.
    const operations = contractOperations().filter((op) => op.operationId !== 'deleteAccount');
    for (const operation of operations) {
      const request = (extra: Record<string, string>, key: string): Promise<Answer> =>
        send(operation.method, urlOf(operation), {
          authorization: `Bearer ${token}`,
          ...(operation.idempotent ? { 'idempotency-key': `${operation.operationId}-${key}` } : {}),
          ...extra,
        });
      const plain = await request({}, 'plain');
      const browser = await request(BROWSER_HEADERS, 'browser');
      for (const answer of [plain, browser]) {
        expect(
          Object.keys(answer.headers).filter((name) => BROWSER_ONLY.test(name)),
          operation.operationId,
        ).toEqual([]);
        expect(JSON.stringify(answer.headers['vary'] ?? ''), operation.operationId).not.toMatch(
          /origin/i,
        );
      }
      expect(browser.status, operation.operationId).toBe(plain.status);
      // A request that made something answers with a new id each time; every other answer is
      // the same to the byte.
      if (operation.method === 'GET' || plain.status >= 400) {
        expect(browser, operation.operationId).toEqual(plain);
      } else {
        expect(Object.keys(browser.headers), operation.operationId).toEqual(
          Object.keys(plain.headers),
        );
      }
    }
  });

  it('answers the routes every caller meets in the bytes it always has', async () => {
    const listed = await send('GET', '/v1/items', { authorization: `Bearer ${token}` });
    expect(listed).toEqual({
      status: 200,
      headers: {
        'x-request-id': REQUEST_ID,
        'content-type': 'application/json; charset=utf-8',
        'content-length': '11',
        connection: 'keep-alive',
      },
      body: '{"data":[]}',
    });

    expect(await send('GET', '/health/live')).toEqual({
      status: 200,
      headers: {
        'x-request-id': REQUEST_ID,
        'content-type': 'application/json; charset=utf-8',
        'content-length': '15',
        connection: 'keep-alive',
      },
      body: '{"status":"ok"}',
    });
    expect(await send('GET', '/v1/no-such-thing', BROWSER_HEADERS)).toEqual(
      errorAnswer(
        404,
        'not_found',
        "The app asked for something Listora doesn't have. Close the app, open it again, and try once more.",
      ),
    );
    expect(await send('GET', '/storage/public/no-such-photo.jpg', BROWSER_HEADERS)).toEqual(
      errorAnswer(
        404,
        'not_found',
        "Listora can't find that object. It may have been removed. Go back and pull down to refresh.",
      ),
    );
  });

  it('has no answer for a browser’s preflight, from any origin, as before', async () => {
    const noEndpoint = errorAnswer(
      404,
      'not_found',
      "The app asked for something Listora doesn't have. Close the app, open it again, and try once more.",
    );
    for (const url of ['/v1/items', `/v1/items/${NO_SUCH_ID}`, '/health/live', '/no-such-thing']) {
      const preflight = await send('OPTIONS', url, {
        ...BROWSER_HEADERS,
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization,content-type,idempotency-key',
      });
      expect(preflight, url).toEqual(noEndpoint);
    }
  });
});
