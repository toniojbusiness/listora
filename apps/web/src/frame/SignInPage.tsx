import { useId, useState, type SubmitEvent } from 'react';

import { problemWords } from '../api/problem.ts';
import { useConfig, useSession, useSessionState } from '../app-context.tsx';
import type { Challenge } from '../session/driver.ts';
import type { SessionState } from '../session/session.ts';

/** What the page says about why nobody is signed in, if there is something to say. */
export function signedOutNotice(state: SessionState, idleMinutes: number): string | undefined {
  if (state.status !== 'signed_out' || state.reason === undefined) return undefined;
  const minutes = idleMinutes === 1 ? '1 minute' : `${String(idleMinutes)} minutes`;
  const what = {
    signed_out: 'You are signed out.',
    idle: `You were signed out because Listora was not used for ${minutes}.`,
    ended: 'Your session has ended. Sign in again.',
  }[state.reason];
  return state.endedEverywhere
    ? what
    : `${what} Listora could not reach the sign-in service to end the session there too; it ends by itself soon.`;
}

/**
 * Sign-in: the email, then the code from the email. There is no password and no sign-up: only
 * someone who already has a Listora sign-in gets a code, and the page never says whether an
 * address has one.
 */
export function SignInPage() {
  const session = useSession();
  const notice = signedOutNotice(useSessionState(), useConfig().idleSignOutMinutes);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<Challenge>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const emailId = useId();
  const codeId = useId();
  const problemId = useId();

  const run = async (action: () => Promise<void>): Promise<void> => {
    setBusy(true);
    setProblem(undefined);
    try {
      await action();
    } catch (error) {
      setProblem(problemWords(error).message);
    } finally {
      setBusy(false);
    }
  };

  const sendCode = (): Promise<void> =>
    run(async () => {
      setChallenge(await session.requestCode(email));
      setCode('');
    });

  const onEmail = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void sendCode();
  };

  const onCode = (event: SubmitEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (challenge === undefined) return;
    void run(() => session.signIn(challenge, code));
  };

  return (
    <main className="sign-in">
      <h1 className="wordmark">Listora</h1>
      {notice === undefined ? null : (
        <p className="banner" role="status">
          {notice}
        </p>
      )}
      {challenge === undefined ? (
        <form onSubmit={onEmail} noValidate>
          <label htmlFor={emailId}>Email</label>
          <input
            id={emailId}
            name="email"
            type="email"
            autoComplete="username"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            required
            // The page has one job: the field is where typing starts.
            autoFocus
            value={email}
            aria-describedby={problem === undefined ? undefined : problemId}
            onChange={(event) => {
              setEmail(event.target.value);
            }}
          />
          <button
            type="submit"
            className="button button-primary"
            disabled={busy || email.trim() === ''}
          >
            Email me a code
          </button>
        </form>
      ) : (
        <form onSubmit={onCode} noValidate>
          <p>If {challenge.email} can sign in to Listora, a code is on its way to that inbox.</p>
          <label htmlFor={codeId}>Code from the email</label>
          <input
            id={codeId}
            name="code"
            type="text"
            autoComplete="one-time-code"
            inputMode="numeric"
            maxLength={12}
            required
            autoFocus
            value={code}
            aria-describedby={problem === undefined ? undefined : problemId}
            onChange={(event) => {
              setCode(event.target.value);
            }}
          />
          <button
            type="submit"
            className="button button-primary"
            disabled={busy || code.trim() === ''}
          >
            Sign in
          </button>
          <div className="sign-in-more">
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => {
                void sendCode();
              }}
            >
              Send a new code
            </button>
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={() => {
                setChallenge(undefined);
                setProblem(undefined);
              }}
            >
              Use a different email
            </button>
          </div>
        </form>
      )}
      {problem === undefined ? null : (
        <p id={problemId} className="field-problem" role="alert">
          {problem}
        </p>
      )}
    </main>
  );
}
