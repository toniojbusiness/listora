/**
 * Integration-test helpers for other workspaces, imported as `@listora/automation/testing`.
 * Never imported by runtime code: the phone runtime's host played by headless Chromium, so a
 * test outside this package runs the phone's own code against the fake marketplace sites, as
 * the app's web view would.
 */
export { PlaywrightPhoneHost } from './phone/test-host.ts';
export { runPhoneCall } from './phone/runtime.ts';
