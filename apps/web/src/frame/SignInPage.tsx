import { useState, type SubmitEvent } from 'react';

import { problemWords } from '../api/problem.ts';
import { useConfig, useSession, useSessionState } from '../app-context.tsx';
import { Banner, Button, Card, Stack, TextField, Wordmark } from '../design/index.ts';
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

  // What went wrong, announced at once, under the field it is about.
  const trouble = problem === undefined ? null : <Banner tone="danger">{problem}</Banner>;

  return (
    <main className="sign-in">
      <h1 className="sign-in-brand">
        <Wordmark size={challenge === undefined ? 56 : 40} />
      </h1>
      {notice === undefined ? null : <Banner tone="info">{notice}</Banner>}
      <Card padding="lg">
        {challenge === undefined ? (
          <form onSubmit={onEmail} noValidate>
            <Stack>
              <TextField
                label="Email"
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
                onChange={(event) => {
                  setEmail(event.target.value);
                }}
              />
              {trouble}
              <Button
                type="submit"
                variant="primary"
                size="large"
                fullWidth
                loading={busy}
                disabled={email.trim() === ''}
              >
                Email me a code
              </Button>
            </Stack>
          </form>
        ) : (
          <form onSubmit={onCode} noValidate>
            <Stack>
              <p className="sign-in-sent">
                If {challenge.email} can sign in to Listora, a code is on its way to that inbox.
              </p>
              <TextField
                label="Code from the email"
                name="code"
                type="text"
                autoComplete="one-time-code"
                inputMode="numeric"
                maxLength={12}
                required
                autoFocus
                value={code}
                onChange={(event) => {
                  setCode(event.target.value);
                }}
              />
              {trouble}
              <Button
                type="submit"
                variant="primary"
                size="large"
                fullWidth
                loading={busy}
                disabled={code.trim() === ''}
              >
                Sign in
              </Button>
              <div className="sign-in-more">
                <Button
                  variant="tertiary"
                  disabled={busy}
                  onClick={() => {
                    void sendCode();
                  }}
                >
                  Send a new code
                </Button>
                <Button
                  variant="tertiary"
                  disabled={busy}
                  onClick={() => {
                    setChallenge(undefined);
                    setProblem(undefined);
                  }}
                >
                  Use a different email
                </Button>
              </div>
            </Stack>
          </form>
        )}
      </Card>
    </main>
  );
}
