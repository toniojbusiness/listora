// The whole app on a page, with a sign-in service and an API that live in the test.
import { render } from '@testing-library/react';
import { StrictMode } from 'react';

import { createApiClient } from '../api/client.ts';
import { App } from '../App.tsx';
import { createQueryClient, type AppServices } from '../app-context.tsx';
import type { WebConfig } from '../config/config.ts';
import type { WebFeature } from '../frame/feature.ts';
import { collectFeatures } from '../frame/features.ts';
import { Session } from '../session/session.ts';
import { FakeDriver, MemoryStore, TestClock } from '../session/testing/fakes.ts';

export const TEST_CONFIG: WebConfig = {
  apiBaseUrl: 'https://api.listora.test',
  photoBaseUrl: 'https://photos.listora.test',
  signIn: { driver: 'cognito', region: 'us-east-1', clientId: 'webclient' },
  idleSignOutMinutes: 30,
};

/** What the API in the test answers a request with; undefined means "no such route". */
export type ApiHandler = (request: Request) => Response | undefined | Promise<Response | undefined>;

export function errorResponse(
  status: number,
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
): Response {
  return Response.json(
    {
      error: {
        code,
        message,
        retryable: status === 429 || status >= 500,
        requestId: 'r1',
        ...extra,
      },
    },
    { status, headers: status === 401 ? { 'www-authenticate': 'Bearer' } : {} },
  );
}

export interface TestApp {
  readonly services: AppServices;
  readonly clock: TestClock;
  readonly driver: FakeDriver;
  readonly store: MemoryStore;
  /** Every request the page sent to the API, in order. */
  readonly requests: Request[];
  /** Draws the app at the address the test set with `history.pushState`. */
  draw(): ReturnType<typeof render>;
}

/**
 * How long the fake API holds each answer back, in milliseconds: `LISTORA_WEB_TEST_API_DELAY_MS`,
 * nothing by default. A test that reads what an answer brings before waiting for it passes on a
 * fast computer and fails on a busy CI runner; `LISTORA_WEB_TEST_API_DELAY_MS=150 npm run
 * test:web` shows every such test (docs/features/web.md, "Commands").
 */
const ANSWER_DELAY_MS = Number(process.env['LISTORA_WEB_TEST_API_DELAY_MS'] ?? '0');

/**
 * The app's services over fakes: the sign-in service of session/testing/fakes.ts, and an API
 * that is `handler` (a request it does not answer is `404`).
 */
export function testApp(
  options: {
    readonly handler?: ApiHandler;
    readonly features?: readonly WebFeature[];
  } = {},
): TestApp {
  const clock = new TestClock();
  const driver = new FakeDriver(clock);
  const store = new MemoryStore();
  const queryClient = createQueryClient();
  const session = new Session({
    driver,
    store,
    idleMs: TEST_CONFIG.idleSignOutMinutes * 60_000,
    now: clock.now,
    onEnd: () => {
      queryClient.clear();
    },
  });
  const requests: Request[] = [];
  const api = createApiClient({
    baseUrl: TEST_CONFIG.apiBaseUrl,
    session,
    fetch: async (request) => {
      requests.push(request);
      const answer = await options.handler?.(request);
      if (ANSWER_DELAY_MS > 0) await new Promise((done) => setTimeout(done, ANSWER_DELAY_MS));
      return answer ?? errorResponse(404, 'not_found', 'There is no such endpoint.');
    },
  });
  const services: AppServices = { config: TEST_CONFIG, session, api, queryClient };
  const features = collectFeatures(
    Object.fromEntries(
      (options.features ?? []).map((feature) => [
        `../features/${feature.name}/feature.ts`,
        { feature },
      ]),
    ),
  );
  return {
    services,
    clock,
    driver,
    store,
    requests,
    // In strict mode, as main.tsx draws it: effects run twice, as they do in development.
    draw: () =>
      render(
        <StrictMode>
          <App services={services} features={features} />
        </StrictMode>,
      ),
  };
}

/** An invented client, as `GET /v1/clients` lists them. */
export function clientFixture(number: number, codeLetters: string, color: string) {
  return {
    id: `client-${String(number)}`,
    number,
    name: `Invented Name ${String(number)}`,
    codeLetters,
    color,
    updateCadence: 'weekly',
    itemCount: 0,
    forSaleItemCount: 0,
    soldItemCount: 0,
    itemsNote: '0 for sale, 0 sold',
    nextCode: `${codeLetters}001`,
    createdAt: '2026-12-01T00:00:00Z',
    updatedAt: '2026-12-01T00:00:00Z',
  };
}
