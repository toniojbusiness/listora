/**
 * The phone's API (docs/features/phone-execution.md), on real Postgres: registering a device,
 * linking a marketplace that runs on the phone from it, what Link accounts and Marketplaces
 * then say (where it runs, and the phone-side state, never "Sign in again" for a session the
 * phone has not checked), claiming and answering the session check's phone run, the refusals
 * (an unknown device, an app that needs an update, a call the run is not waiting for), and
 * where a connection may run: a marketplace that refuses Listora's cloud stays on the phone
 * unless configured back, and then moves to the cloud and back. The phone runtime's own runs against the fake marketplace
 * sites are in @listora/automation (phone/work.int.test.ts).
 */
import { randomUUID } from 'node:crypto';

import { PHONE_RUNTIME_VERSION, PHONE_UNUSED_CLAIM_SECONDS } from '@listora/automation';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, fieldsOf, type TestApi } from '../test-support.ts';

const SELLER = 'phone-seller@example.com';
const NOW_SECONDS = Math.floor(Date.now() / 1000);

const depopCookie = {
  name: 'access_token',
  value: 'depop-session-secret',
  domain: '.depop.com',
  path: '/',
  expires: NOW_SECONDS + 86_400,
  httpOnly: true,
  secure: true,
  sameSite: 'lax',
} as const;

describe('the phone API (real Postgres)', () => {
  let api: TestApi;
  let token: string;
  const installationId = randomUUID();

  beforeAll(async () => {
    api = await createTestApi('phone');
    token = await api.signIn(SELLER);
  });

  afterAll(async () => {
    await api.close();
  });

  const register = (body: Record<string, unknown>, id = installationId) =>
    api.call('registerDevice', { token, params: { installationId: id }, body });
  const claim = (runtimeVersion = PHONE_RUNTIME_VERSION, id = installationId) =>
    api.call('claimPhoneRun', { token, body: { installationId: id, runtimeVersion } });
  const session = () =>
    api.call('getMarketplaceSession', { token, params: { marketplace: 'depop' } });
  const connection = () => api.call('getConnection', { token, params: { marketplace: 'depop' } });

  it('registers the device, and moves a push token to the installation that has it now', async () => {
    const registered = await register({
      name: "Tonio's iPhone",
      platform: 'ios',
      appVersion: '1.4.0',
      runtimeVersion: PHONE_RUNTIME_VERSION,
      pushToken: 'ab'.repeat(32),
      pushEnvironment: 'sandbox',
    });
    expect(registered.status).toBe(200);
    expect(registered.body).toMatchObject({
      installationId,
      name: "Tonio's iPhone",
      platform: 'ios',
      pushEnabled: true,
    });
    const other = randomUUID();
    expect(
      (await register({ name: 'Old iPhone', platform: 'ios', pushToken: 'ab'.repeat(32) }, other))
        .body,
    ).toMatchObject({ pushEnabled: true });
    expect((await register({ name: "Tonio's iPhone", platform: 'ios' })).body).toMatchObject({
      pushEnabled: false,
    });
    expect((await register({ name: '', platform: 'ios' })).status).toBe(422);
  });

  it("never moves a push token off another account's installation, except from the same one", async () => {
    const pushToken = 'cd'.repeat(32);
    const phone = randomUUID();
    expect(
      (await register({ name: "Tonio's iPhone", platform: 'ios', pushToken }, phone)).body,
    ).toMatchObject({ pushEnabled: true });
    const stranger = await api.signIn('push-stranger@example.com');
    const registerAs = (as: string, id: string) =>
      api.call('registerDevice', {
        token: as,
        params: { installationId: id },
        body: { name: 'Not your iPhone', platform: 'ios', pushToken },
      });
    // Someone who knows the token, from their own installation in their own account.
    expect((await registerAs(stranger, randomUUID())).body).toMatchObject({ pushEnabled: false });
    const holders = await api.db
      .selectFrom('app_device')
      .select(['installation_id'])
      .where('push_token', '=', pushToken)
      .execute();
    expect(holders).toEqual([{ installation_id: phone }]);
    // The same phone signed into the other account takes its token along.
    expect((await registerAs(stranger, phone)).body).toMatchObject({ pushEnabled: true });
    expect((await register({ name: "Tonio's iPhone", platform: 'ios' }, phone)).body).toMatchObject(
      { pushEnabled: false },
    );
  });

  it('runs a marketplace linked on the phone there, and says so on both screens', async () => {
    await register({
      name: "Tonio's iPhone",
      platform: 'ios',
      runtimeVersion: PHONE_RUNTIME_VERSION,
    });
    const linked = await api.call('linkMarketplaceSession', {
      token,
      params: { marketplace: 'depop' },
      body: { cookies: [depopCookie], installationId },
    });
    expect(linked.status).toBe(201);
    const runsHere = {
      location: 'phone',
      label: 'Listora works on it while the app is open',
      deviceInstallationId: installationId,
      deviceName: "Tonio's iPhone",
      cloudAllowed: false,
      cloudBlockedReason:
        'Depop only lets Listora in from your own device, so Listora works there while the app is open',
    };
    // Waiting there: the session check, the first sale check, and the import of the listings.
    expect(linked.body).toMatchObject({
      status: 'checking',
      statusDisplay: { tone: 'checking', label: 'Checking...' },
      execution: { ...runsHere, waiting: 3 },
    });
    expect((await connection()).body).toMatchObject({
      statusDisplay: { label: 'Checking...' },
      execution: runsHere,
    });

    // The phone claims the session check first and answers its one call: the page loaded.
    const claimed = await claim();
    expect(claimed.status).toBe(200);
    const run = claimed.body.run;
    expect(run).toMatchObject({
      purpose: 'session_check',
      marketplace: 'depop',
      call: { index: 0, input: { runtimeVersion: PHONE_RUNTIME_VERSION, name: 'health check' } },
    });
    if (run?.call === undefined) throw new Error('no call');
    const answer = {
      type: 'ran',
      result: { ok: true, mutated: false, steps: ['open the selling hub'] },
    };
    const answered = await api.call('answerPhoneCall', {
      token,
      params: { runId: run.id, index: String(run.call.index) },
      body: { installationId, answer },
    });
    expect(answered.status).toBe(200);
    expect(answered.body).toEqual({});
    // The same answer again changes nothing; the run is over.
    expect(
      (
        await api.call('answerPhoneCall', {
          token,
          params: { runId: run.id, index: '0' },
          body: { installationId, answer },
        })
      ).status,
    ).toBe(404);
    expect((await session()).body).toMatchObject({
      status: 'linked',
      statusDisplay: {
        tone: 'success',
        label: 'Linked',
        detail: 'Listora works on it while the app is open.',
      },
    });
  });

  it('refuses another device, an unknown one, and an app that needs an update', async () => {
    expect((await claim(PHONE_RUNTIME_VERSION, randomUUID())).status).toBe(404);
    const outdated = await claim(PHONE_RUNTIME_VERSION + 1);
    expect(outdated.status).toBe(409);
    expect(outdated.error.code).toBe('app_update_required');
    const otherPhone = randomUUID();
    await register({ name: 'iPad', platform: 'ios' }, otherPhone);
    // Nothing runs on it, so it is told to look again only rarely.
    expect((await claim(PHONE_RUNTIME_VERSION, otherPhone)).body).toEqual({
      nextClaimInSeconds: PHONE_UNUSED_CLAIM_SECONDS,
    });
    // An open app that names the runs it still runs, side by side, claims the same way.
    const open = await api.call('claimPhoneRun', {
      token,
      body: {
        installationId: otherPhone,
        runtimeVersion: PHONE_RUNTIME_VERSION,
        running: [randomUUID()],
        appOpen: true,
      },
    });
    expect(open.body).toEqual({ nextClaimInSeconds: PHONE_UNUSED_CLAIM_SECONDS });
    const malformed = await api.call('claimPhoneRun', {
      token,
      body: {
        installationId: otherPhone,
        runtimeVersion: PHONE_RUNTIME_VERSION,
        running: ['not-a-run'],
      },
    });
    expect(malformed.status).toBe(422);
  });

  it('knows a device per account: a second account on the same device registers it before it links or claims', async () => {
    const shared = randomUUID();
    const pushToken = 'ef'.repeat(32);
    const first = await api.signIn('phone-shared-first@example.com');
    const second = await api.signIn('phone-shared-second@example.com');
    const registerAs = (seller: string) =>
      api.call('registerDevice', {
        token: seller,
        params: { installationId: shared },
        body: {
          name: 'Shared iPad',
          platform: 'ios',
          runtimeVersion: PHONE_RUNTIME_VERSION,
          pushToken,
        },
      });
    const linkAs = (seller: string) =>
      api.call('linkMarketplaceSession', {
        token: seller,
        params: { marketplace: 'depop' },
        body: { cookies: [depopCookie], installationId: shared },
      });
    const claimAs = (seller: string) =>
      api.call('claimPhoneRun', {
        token: seller,
        body: { installationId: shared, runtimeVersion: PHONE_RUNTIME_VERSION },
      });
    const sessionOf = (seller: string) =>
      api.call('getMarketplaceSession', { token: seller, params: { marketplace: 'depop' } });
    const devices = () =>
      api.db
        .selectFrom('app_device')
        .select(['id', 'account_id', 'push_token'])
        .where('installation_id', '=', shared)
        .orderBy('created_at')
        .execute();

    // The first account registers the device and links Depop on it.
    expect((await registerAs(first)).body).toMatchObject({ pushEnabled: true });
    expect((await linkAs(first)).status).toBe(201);

    // The second account signs in on the same device, which keeps its installation id. Listora
    // knows the device for the first account only: nothing links, and no work is handed out.
    const refused = await linkAs(second);
    expect(refused.status).toBe(422);
    expect(refused.error).toMatchObject({
      code: 'validation_failed',
      message: 'Listora does not know this device yet. Try again in a moment.',
    });
    expect(fieldsOf(refused)).toEqual(['installationId']);
    expect((await claimAs(second)).status).toBe(404);
    expect(
      (
        await api.call('waitForPhoneWork', {
          token: second,
          query: { installationId: shared, waitSeconds: '1' },
        })
      ).status,
    ).toBe(404);
    expect((await sessionOf(second)).body).toMatchObject({ status: 'not_linked' });
    expect(await devices()).toHaveLength(1);

    // Once it registers, the device is the second account's too: a row of its own, with the
    // push token (the device is signed in to this account now). The first account's row stays.
    expect((await registerAs(second)).body).toMatchObject({
      installationId: shared,
      pushEnabled: true,
    });
    const [firstDevice, secondDevice] = await devices();
    expect(firstDevice?.account_id).not.toBe(secondDevice?.account_id);
    expect(firstDevice?.push_token).toBeNull();
    expect(secondDevice?.push_token).toBe(pushToken);

    // Now it links, and each account's Depop runs on its own row of the device.
    expect((await linkAs(second)).status).toBe(201);
    for (const seller of [first, second]) {
      expect((await sessionOf(seller)).body).toMatchObject({
        status: 'checking',
        execution: { location: 'phone', deviceInstallationId: shared, deviceName: 'Shared iPad' },
      });
    }
    const connections = await api.db
      .selectFrom('marketplace_connection')
      .select(['account_id', 'phone_device_id'])
      .where('phone_device_id', 'in', [firstDevice?.id ?? '', secondDevice?.id ?? ''])
      .execute();
    expect(connections).toHaveLength(2);
    expect(connections).toContainEqual({
      account_id: firstDevice?.account_id,
      phone_device_id: firstDevice?.id,
    });
    expect(connections).toContainEqual({
      account_id: secondDevice?.account_id,
      phone_device_id: secondDevice?.id,
    });

    // Each account claims only its own work, and an answer sent under the other account, as a
    // run that outlived a sign-out would send it, reaches no run.
    const firstRun = (await claimAs(first)).body.run;
    const secondRun = (await claimAs(second)).body.run;
    expect(firstRun).toMatchObject({ purpose: 'session_check', marketplace: 'depop' });
    expect(secondRun).toMatchObject({ purpose: 'session_check', marketplace: 'depop' });
    expect(firstRun?.id).not.toBe(secondRun?.id);
    const crossed = await api.call('answerPhoneCall', {
      token: second,
      params: { runId: firstRun?.id ?? '', index: '0' },
      body: {
        installationId: shared,
        answer: { type: 'ran', result: { ok: true, mutated: false, steps: [] } },
      },
    });
    expect(crossed.status).toBe(404);
    expect((await sessionOf(first)).body).toMatchObject({ status: 'checking' });
  });

  it('answers the open app the moment work is handed to its phone, and only waits otherwise', async () => {
    const seller = await api.signIn('phone-waiting@example.com');
    const phone = randomUUID();
    await api.call('registerDevice', {
      token: seller,
      params: { installationId: phone },
      body: { name: 'Waiting iPhone', platform: 'ios', runtimeVersion: PHONE_RUNTIME_VERSION },
    });
    const wait = (waitSeconds: number) =>
      api.call('waitForPhoneWork', {
        token: seller,
        query: { installationId: phone, waitSeconds: String(waitSeconds) },
      });

    // Nothing for this phone: the wait runs out.
    let started = Date.now();
    expect((await wait(1)).body).toEqual({ ready: false });
    expect(Date.now() - started).toBeGreaterThanOrEqual(900);

    // Linking Mercari on it hands its sign-in check to the phone: the wait ends at once.
    started = Date.now();
    const waiting = wait(15);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const linked = await api.call('linkMarketplaceSession', {
      token: seller,
      params: { marketplace: 'mercari' },
      body: { cookies: [{ ...depopCookie, domain: '.mercari.com' }], installationId: phone },
    });
    expect(linked.status).toBe(201);
    expect((await waiting).body).toEqual({ ready: true });
    expect(Date.now() - started).toBeLessThan(5_000);
    // Work that waits for it now answers at once, and the claim gets it.
    expect((await wait(15)).body).toEqual({ ready: true });
    expect(
      (
        await api.call('claimPhoneRun', {
          token: seller,
          body: { installationId: phone, runtimeVersion: PHONE_RUNTIME_VERSION, appOpen: true },
        })
      ).body.run,
    ).toMatchObject({ purpose: 'session_check', marketplace: 'mercari' });

    expect(
      (
        await api.call('waitForPhoneWork', {
          token: seller,
          query: { installationId: randomUUID(), waitSeconds: '1' },
        })
      ).status,
    ).toBe(404);
    expect((await wait(21)).status).toBe(422);
  });

  it('asks to link on the phone a marketplace no phone holds a session for', async () => {
    const seller = await api.signIn('phone-unlinked@example.com');
    const linked = await api.call('linkMarketplaceSession', {
      token: seller,
      params: { marketplace: 'mercari' },
      body: { cookies: [{ ...depopCookie, domain: '.mercari.com' }] },
    });
    expect(linked.body).toMatchObject({
      status: 'needs_relink',
      statusDisplay: { tone: 'action_needed', label: 'Not linked yet' },
      issue: { code: 'phone_link_needed' },
      execution: { location: 'phone', label: 'Link it in the Listora app to start' },
    });
  });

  it('refuses to move a marketplace that blocks cloud servers to the cloud', async () => {
    const refused = await api.call('setConnectionExecution', {
      token,
      params: { marketplace: 'depop' },
      body: { location: 'cloud' },
    });
    expect(refused.status).toBe(409);
    expect(refused.error).toMatchObject({
      code: 'marketplace_action_unavailable',
      message:
        'Depop only lets Listora in from your own device, so Listora works there while the app is open.',
    });
    expect((await connection()).body).toMatchObject({
      execution: {
        location: 'phone',
        label: 'Listora works on it while the app is open',
        cloudAllowed: false,
      },
    });
    expect((await session()).body).toMatchObject({
      execution: { location: 'phone', cloudAllowed: false },
    });
    expect(
      (
        await api.call('setConnectionExecution', {
          token,
          params: { marketplace: 'poshmark' },
          body: { location: 'phone' },
        })
      ).status,
    ).toBe(409);
  });
});

describe('a marketplace configured back to the cloud (real Postgres)', () => {
  let api: TestApi;

  beforeAll(async () => {
    api = await createTestApi('phone_cloud', {
      automationEnv: { AUTOMATION_DEPOP_CLOUD_ALLOWED: 'true' },
    });
  });

  afterAll(async () => {
    await api.close();
  });

  it('offers the cloud, and moves the connection there and back', async () => {
    const token = await api.signIn('phone-cloud@example.com');
    const installationId = randomUUID();
    await api.call('registerDevice', {
      token,
      params: { installationId },
      body: { name: "Sam's iPhone", platform: 'ios', runtimeVersion: PHONE_RUNTIME_VERSION },
    });
    const linked = await api.call('linkMarketplaceSession', {
      token,
      params: { marketplace: 'depop' },
      body: { cookies: [depopCookie], installationId },
    });
    expect(linked.body).toMatchObject({ execution: { location: 'phone', cloudAllowed: true } });
    expect(linked.body.execution).not.toHaveProperty('cloudBlockedReason');

    const moved = await api.call('setConnectionExecution', {
      token,
      params: { marketplace: 'depop' },
      body: { location: 'cloud' },
    });
    expect(moved.status).toBe(200);
    expect(moved.body).toMatchObject({
      execution: {
        location: 'cloud',
        label: 'Listora works on it for you, day and night',
        cloudAllowed: true,
      },
    });
    const claimed = await api.call('claimPhoneRun', {
      token,
      body: { installationId, runtimeVersion: PHONE_RUNTIME_VERSION },
    });
    // Nothing runs on the phone now, so it is told to look again only rarely.
    expect(claimed.body).toEqual({ nextClaimInSeconds: PHONE_UNUSED_CLAIM_SECONDS });
    const back = await api.call('setConnectionExecution', {
      token,
      params: { marketplace: 'depop' },
      body: { location: 'phone' },
    });
    expect(back.body).toMatchObject({
      execution: { location: 'phone', label: 'Listora works on it while the app is open' },
    });
  });
});
