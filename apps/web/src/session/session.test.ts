import { beforeEach, expect, test } from 'vitest';

import { SignInError } from './driver.ts';
import { Session, SignedOutError, type SessionState } from './session.ts';
import { FakeDriver, MemoryStore, TestClock } from './testing/fakes.ts';

const MINUTE = 60_000;
const IDLE_MS = 30 * MINUTE;

let clock: TestClock;
let driver: FakeDriver;
let store: MemoryStore;
let ended: number;
let session: Session;

function newSession(): Session {
  return new Session({
    driver,
    store,
    idleMs: IDLE_MS,
    now: clock.now,
    onEnd: () => {
      ended += 1;
    },
  });
}

async function signIn(): Promise<void> {
  await session.restore();
  await session.signIn(await session.requestCode('Seller@Example.com '), '123456');
}

/** Lets the promises a call started run to their end. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
}

beforeEach(() => {
  clock = new TestClock();
  driver = new FakeDriver(clock);
  store = new MemoryStore();
  ended = 0;
  session = newSession();
});

test('a tab that kept nothing starts signed out, with nothing to say', async () => {
  expect(session.getState()).toEqual({ status: 'restoring' });
  await session.restore();
  expect(session.getState()).toEqual({ status: 'signed_out', endedEverywhere: true });
});

test('signing in keeps the refresh token in the tab and the bearer only in memory', async () => {
  const seen: SessionState[] = [];
  session.subscribe(() => seen.push(session.getState()));
  await signIn();
  expect(session.getState()).toEqual({ status: 'signed_in', email: 'seller@example.com' });
  expect(seen.at(-1)).toEqual({ status: 'signed_in', email: 'seller@example.com' });
  expect(store.kept).toEqual({ refreshToken: 'refresh-1', lastActiveAt: clock.now() });
  expect(JSON.stringify(store.kept)).not.toContain('bearer');
  expect(await session.bearer()).toBe('bearer-1');
});

test('a wrong code signs nobody in', async () => {
  await session.restore();
  const challenge = await session.requestCode('seller@example.com');
  await expect(session.signIn(challenge, '000000')).rejects.toThrow("That code isn't right");
  expect(session.getState().status).toBe('signed_out');
  expect(store.kept).toBeUndefined();
});

test('a reload keeps the session by renewing the kept token, which is then replaced', async () => {
  await signIn();
  const reloaded = newSession();
  await reloaded.restore();
  expect(reloaded.getState()).toEqual({ status: 'signed_in', email: 'seller@example.com' });
  expect(store.kept?.refreshToken).toBe('refresh-2');
  expect(driver.live.has('refresh-1')).toBe(false);
  expect(await reloaded.bearer()).toBe('bearer-2');
});

test('a kept token the service refuses means signing in again', async () => {
  await signIn();
  driver.live.clear();
  const reloaded = newSession();
  await reloaded.restore();
  expect(reloaded.getState()).toEqual({
    status: 'signed_out',
    reason: 'ended',
    endedEverywhere: true,
  });
  expect(store.kept).toBeUndefined();
});

test('with no connection at load the kept sign-in stays for the next try', async () => {
  await signIn();
  driver.unreachable = true;
  const reloaded = newSession();
  await expect(reloaded.restore()).rejects.toBeInstanceOf(SignInError);
  expect(store.kept?.refreshToken).toBe('refresh-1');
  driver.unreachable = false;
  await reloaded.restore();
  expect(reloaded.getState().status).toBe('signed_in');
});

test('the bearer is renewed once when it is about to run out, however many ask', async () => {
  await signIn();
  clock.advance(14 * MINUTE + 30_000);
  session.touch();
  const bearers = await Promise.all([session.bearer(), session.bearer(), session.bearer()]);
  expect(bearers).toEqual(['bearer-2', 'bearer-2', 'bearer-2']);
  expect(driver.refreshes).toBe(1);
  expect(store.kept?.refreshToken).toBe('refresh-2');
});

test('the token life is whatever the service says, not a number in the page', async () => {
  driver.bearerSeconds = 3600;
  await signIn();
  clock.advance(20 * MINUTE);
  session.touch();
  expect(await session.bearer()).toBe('bearer-1');
  expect(driver.refreshes).toBe(0);
});

test('a bearer the API refused is renewed, and one already replaced is not renewed twice', async () => {
  await signIn();
  expect(await session.bearerAfterRefusal('bearer-1')).toBe('bearer-2');
  expect(await session.bearerAfterRefusal('bearer-1')).toBe('bearer-2');
  expect(driver.refreshes).toBe(1);
});

test('a refresh the service refuses ends the session and drops what was read', async () => {
  await signIn();
  driver.live.clear();
  clock.advance(15 * MINUTE);
  session.touch();
  await expect(session.bearer()).rejects.toBeInstanceOf(SignedOutError);
  expect(session.getState()).toEqual({
    status: 'signed_out',
    reason: 'ended',
    endedEverywhere: true,
  });
  expect(store.kept).toBeUndefined();
  expect(ended).toBe(1);
});

test('a refresh with no connection fails the request and keeps the session', async () => {
  await signIn();
  clock.advance(15 * MINUTE);
  session.touch();
  driver.unreachable = true;
  await expect(session.bearer()).rejects.toBeInstanceOf(SignInError);
  expect(session.getState().status).toBe('signed_in');
  driver.unreachable = false;
  expect(await session.bearer()).toBe('bearer-2');
});

test('a bearer refused right after a refresh ends the session', async () => {
  await signIn();
  session.refused();
  expect(session.getState()).toEqual({
    status: 'signed_out',
    reason: 'ended',
    endedEverywhere: true,
  });
});

test('signing out clears memory, the tab, and what was read, and revokes the token', async () => {
  await signIn();
  await session.signOut();
  expect(session.getState()).toEqual({
    status: 'signed_out',
    reason: 'signed_out',
    endedEverywhere: true,
  });
  expect(store.kept).toBeUndefined();
  expect(ended).toBe(1);
  expect(driver.revoked).toEqual(['refresh-1']);
  await expect(session.bearer()).rejects.toBeInstanceOf(SignedOutError);
  // The old refresh token is refused from then on.
  await expect(driver.refresh('refresh-1')).rejects.toThrow('This sign-in has ended');
});

test('everything is cleared before the service answers the revoke', async () => {
  await signIn();
  let release: () => void = () => undefined;
  const original = driver.revoke.bind(driver);
  driver.revoke = (token) =>
    new Promise<void>((done) => {
      release = () => {
        void original(token).then(done);
      };
    });
  const signingOut = session.signOut();
  expect(session.getState().status).toBe('signed_out');
  expect(store.kept).toBeUndefined();
  expect(ended).toBe(1);
  release();
  await signingOut;
});

test('signing out with no connection still clears everything, and says so', async () => {
  await signIn();
  driver.revokeUnreachable = true;
  await session.signOut();
  expect(session.getState()).toEqual({
    status: 'signed_out',
    reason: 'signed_out',
    endedEverywhere: false,
  });
  expect(store.kept).toBeUndefined();
});

test('thirty minutes without use signs out, and the token is revoked', async () => {
  await signIn();
  clock.advance(IDLE_MS - 1);
  session.checkIdle();
  expect(session.getState().status).toBe('signed_in');
  clock.advance(1);
  session.checkIdle();
  await settle();
  expect(session.getState()).toEqual({
    status: 'signed_out',
    reason: 'idle',
    endedEverywhere: true,
  });
  expect(driver.revoked).toEqual(['refresh-1']);
  expect(ended).toBe(1);
});

test('use starts the idle time again', async () => {
  await signIn();
  clock.advance(IDLE_MS - MINUTE);
  session.touch();
  clock.advance(IDLE_MS - MINUTE);
  session.checkIdle();
  expect(session.getState().status).toBe('signed_in');
  expect(store.kept?.lastActiveAt).toBe(clock.now() - (IDLE_MS - MINUTE));
});

test('a computer that slept past the idle time gives no token on waking', async () => {
  await signIn();
  clock.advance(2 * IDLE_MS);
  await expect(session.bearer()).rejects.toBeInstanceOf(SignedOutError);
  await settle();
  expect(session.getState()).toMatchObject({ status: 'signed_out', reason: 'idle' });
});

test('the first click after the idle time signs out instead of counting as use', async () => {
  await signIn();
  clock.advance(IDLE_MS);
  session.touch();
  await settle();
  expect(session.getState()).toMatchObject({ status: 'signed_out', reason: 'idle' });
});

test('a reload after the idle time does not bring the session back', async () => {
  await signIn();
  clock.advance(IDLE_MS);
  const reloaded = newSession();
  await reloaded.restore();
  expect(reloaded.getState()).toEqual({
    status: 'signed_out',
    reason: 'idle',
    endedEverywhere: true,
  });
  expect(store.kept).toBeUndefined();
  expect(driver.revoked).toEqual(['refresh-1']);
});

test('signing out while a refresh is on its way also ends the token it brings back', async () => {
  await signIn();
  clock.advance(15 * MINUTE);
  session.touch();
  let open: () => void = () => undefined;
  driver.refreshGate = new Promise<void>((done) => {
    open = done;
  });
  const asking = session.bearer();
  const rejected = expect(asking).rejects.toBeInstanceOf(SignedOutError);
  await session.signOut();
  open();
  await rejected;
  await settle();
  expect(session.getState().status).toBe('signed_out');
  expect(store.kept).toBeUndefined();
  expect(driver.live.size).toBe(0);
});

test('the email is cleaned before it is sent', async () => {
  await session.restore();
  const challenge = await session.requestCode('  Seller@Example.COM ');
  expect(challenge.email).toBe('seller@example.com');
});
