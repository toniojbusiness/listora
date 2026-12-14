import { SignInError, type Challenge, type Grant, type SignInDriver } from '../driver.ts';
import type { KeptSession, TabStore } from '../tab-store.ts';

/** A tab store in memory, so a test can read what would be kept. */
export class MemoryStore implements TabStore {
  kept: KeptSession | undefined;

  read(): KeptSession | undefined {
    return this.kept;
  }

  write(kept: KeptSession): void {
    this.kept = kept;
  }

  clear(): void {
    this.kept = undefined;
  }
}

/** A clock a test moves by hand. */
export class TestClock {
  ms = 1_700_000_000_000;
  readonly now = (): number => this.ms;

  advance(ms: number): void {
    this.ms += ms;
  }
}

/**
 * A sign-in service in memory that behaves like the pool's web client: the code is `123456`,
 * every refresh hands out a new refresh token and stops accepting the one it was given, and a
 * revoked token is refused.
 */
export class FakeDriver implements SignInDriver {
  readonly clock: TestClock;
  /** How long a bearer lasts. */
  bearerSeconds = 900;
  /** Refresh tokens that still work. */
  readonly live = new Set<string>();
  readonly revoked: string[] = [];
  refreshes = 0;
  /** Set to make the next call fail as if the service could not be reached. */
  unreachable = false;
  /** Set to make `revoke` fail with no answer. */
  revokeUnreachable = false;
  /** When set, `refresh` waits for it, so a test can act while a refresh is on its way. */
  refreshGate: Promise<void> | undefined;
  #issued = 0;

  constructor(clock: TestClock) {
    this.clock = clock;
  }

  requestCode(email: string): Promise<Challenge> {
    this.#reach();
    return Promise.resolve({ email, state: 'challenge' });
  }

  signIn(challenge: Challenge, code: string): Promise<Grant> {
    this.#reach();
    if (code !== '123456') {
      throw new SignInError(
        'invalid_code',
        "That code isn't right. Check the email and try again.",
      );
    }
    return Promise.resolve(this.#issue(challenge.email));
  }

  async refresh(refreshToken: string): Promise<Grant> {
    this.#reach();
    await this.refreshGate;
    this.refreshes += 1;
    if (!this.live.delete(refreshToken)) {
      throw new SignInError('unauthenticated', 'This sign-in has ended. Send a new code.');
    }
    return this.#issue('seller@example.com');
  }

  revoke(refreshToken: string): Promise<void> {
    if (this.revokeUnreachable) {
      return Promise.reject(new SignInError('unreachable', 'no answer', true));
    }
    this.live.delete(refreshToken);
    this.revoked.push(refreshToken);
    return Promise.resolve();
  }

  #reach(): void {
    if (this.unreachable) throw new SignInError('unreachable', 'no answer', true);
  }

  #issue(email: string): Grant {
    this.#issued += 1;
    const refreshToken = `refresh-${String(this.#issued)}`;
    this.live.add(refreshToken);
    return {
      bearer: `bearer-${String(this.#issued)}`,
      refreshToken,
      expiresAt: this.clock.now() + this.bearerSeconds * 1000,
      email,
    };
  }
}
