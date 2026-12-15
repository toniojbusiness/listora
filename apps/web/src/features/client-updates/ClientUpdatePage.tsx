import { useRef, useState } from 'react';
import { useParams } from 'react-router';

import { newIdempotencyKey } from '../../api/client.ts';
import { problemWords } from '../../api/problem.ts';
import {
  Banner,
  Button,
  ButtonLink,
  buttonClassName,
  Card,
  ChoiceChips,
  ErrorState,
  Icon,
  LoadingState,
  Page,
  Row,
  Section,
  Stack,
  toast,
} from '../../design/index.ts';
import { useClientUpdate, useRecordSent, useRemoveSent, useSetChannel } from './api.ts';
import './client-updates.css';
import { UpdateStanding } from './UpdateStanding.tsx';
import {
  addressFor,
  CHANNELS,
  clientHeading,
  clientLabel,
  knownChannel,
  mailLink,
  sendingWay,
  sentLine,
  wordsFor,
  type Channel,
  type ClientUpdate,
} from './words.ts';

const BACK = { to: '/updates', label: 'Client updates' } as const;

/** A client's update, by the client's id in the address. */
export function ClientUpdatePage() {
  const { clientId = '' } = useParams();
  // Another client's update starts with nothing of this one's: no chosen way, no pending log.
  return <ClientUpdateScreen key={clientId} clientId={clientId} />;
}

function ClientUpdateScreen({ clientId }: { readonly clientId: string }) {
  const query = useClientUpdate(clientId);
  if (query.data === undefined) {
    return (
      <Page title="Update" width="readable" back={BACK}>
        {query.isError ? (
          <ErrorState problem={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <LoadingState label="Loading the update" shape="cards" />
        )}
      </Page>
    );
  }
  return <WrittenUpdate clientId={clientId} update={query.data} />;
}

/**
 * The update the server wrote, as a text or as an email, with the ways to send it from a
 * computer, Copy, and the sent log. The seller reads it and sends it from their own number or
 * mail; nothing leaves from Listora.
 */
function WrittenUpdate({
  clientId,
  update,
}: {
  readonly clientId: string;
  readonly update: ClientUpdate;
}) {
  const setChannel = useSetChannel(clientId);
  const recordSent = useRecordSent(clientId);
  const removeSent = useRemoveSent(clientId);
  // The way whose words the screen shows: the client's own way until the seller picks another.
  const [chosen, setChosen] = useState<Channel>();
  const channel = chosen ?? knownChannel(update.channel) ?? 'text';
  // The key of the log line being made, kept across retries so it is made once.
  const logKey = useRef<string | undefined>(undefined);
  const wordsElement = useRef<HTMLParagraphElement>(null);

  const way = sendingWay(update, channel);
  const words = wordsFor(update, channel);
  const working = recordSent.isPending || removeSent.isPending;

  const choose = (next: Channel): void => {
    setChosen(next);
    // Shown either way; kept as the client's way only when they can be reached by it. While a
    // choice is still being saved, the way the server will hold is that one, not the answer
    // read before it: a choice made meanwhile is kept too, after it.
    const kept = setChannel.isPending ? setChannel.variables : update.channel;
    if (kept === next || addressFor(update, next) === undefined) return;
    setChannel.mutate(next, {
      onError: (problem) => {
        toast(
          `Couldn't keep ${next === 'text' ? 'text' : 'email'} as their way: ${problemWords(problem).message}`,
          { tone: 'danger' },
        );
      },
    });
  };

  const copy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(words);
      toast("Copied. Once you've sent it, press Mark as sent.");
    } catch {
      // The browser refused the clipboard: the words are selected, ready for her own copy.
      const element = wordsElement.current;
      if (element !== null) window.getSelection()?.selectAllChildren(element);
      toast("Your browser didn't allow the copy. The words are selected: copy them yourself.", {
        tone: 'danger',
      });
    }
  };

  const markSent = (): void => {
    logKey.current ??= newIdempotencyKey();
    recordSent.mutate(
      { idempotencyKey: logKey.current },
      {
        onSuccess: () => {
          logKey.current = undefined;
          toast('Marked as sent today.', { tone: 'success' });
        },
      },
    );
  };

  const undo = (sentId: string): void => {
    removeSent.mutate(sentId, {
      onError: (problem) => {
        toast(`Couldn't take it off the log: ${problemWords(problem).message}`, {
          tone: 'danger',
        });
      },
    });
  };

  return (
    <Page
      title={clientHeading(update.client)}
      subtitle={<UpdateStanding update={update} />}
      width="readable"
      back={BACK}
    >
      {recordSent.isError ? (
        <Banner
          tone="danger"
          action={
            <Button onClick={markSent} loading={recordSent.isPending}>
              Try again
            </Button>
          }
          onDismiss={() => {
            // Given up on: a later "Mark as sent" is a new line of the log, with a key of its own.
            logKey.current = undefined;
            recordSent.reset();
          }}
        >
          {`Couldn't log it as sent: ${problemWords(recordSent.error).message}`}
        </Banner>
      ) : null}
      {update.facts.owedEstimated ? (
        <Banner tone="warning" title="Their share is an estimate for now">
          A sale&apos;s fees are still estimated, so the update says &quot;about&quot;. Type the
          payout the site showed on that sale to make it final.
        </Banner>
      ) : null}

      <Section title="The message" detail="Written from their sales and items as they are now.">
        <Card>
          <Stack gap="sm">
            <ChoiceChips
              label="Show the update as"
              hideLabel
              options={CHANNELS}
              value={channel}
              onChange={choose}
            />
            {way.address === undefined ? null : <Labelled label="To" value={way.address} />}
            {channel === 'email' ? <Labelled label="Subject" value={update.email.subject} /> : null}
            <hr className="cu-rule" />
            <p className="cu-words" ref={wordsElement}>
              {words}
            </p>
          </Stack>
        </Card>
      </Section>

      <Section title="Send it">
        <Card>
          <Stack gap="sm">
            <p className="ds-type-subheadline ds-text-secondary cu-line">{way.detail}</p>
            {way.address === undefined ? (
              <Row>
                <ButtonLink to={`/clients/${update.client.id}`} variant="tertiary">
                  {`Open ${clientLabel(update.client)}'s page`}
                </ButtonLink>
              </Row>
            ) : null}
            {channel === 'email' ? (
              way.address === undefined ? (
                <Button variant="primary" size="large" fullWidth icon="mail" disabled>
                  Open email
                </Button>
              ) : (
                <a
                  className={buttonClassName({
                    variant: 'primary',
                    size: 'large',
                    fullWidth: true,
                  })}
                  href={mailLink(way.address, update.email.subject, update.email.body)}
                  onClick={() => {
                    // A mail program does not say whether the email went, so she says it herself.
                    toast("Opened in your mail program. Once it's sent, press Mark as sent.");
                  }}
                >
                  <span className="ds-button-content">
                    <Icon name="mail" />
                    <span>Open email</span>
                  </span>
                </a>
              )
            ) : null}
            <Button
              variant={way.opens ? 'secondary' : 'primary'}
              size="large"
              fullWidth
              icon="copy"
              onClick={() => void copy()}
            >
              Copy
            </Button>
            <p className="ds-type-footnote ds-text-secondary cu-line">
              Copy always works: paste the words anywhere, then mark the update as sent.
            </p>
            <Row>
              <Button
                variant="tertiary"
                onClick={markSent}
                loading={recordSent.isPending}
                disabled={removeSent.isPending}
              >
                Mark as sent
              </Button>
            </Row>
          </Stack>
        </Card>
      </Section>

      <Section title="Sent">
        <Card>
          <Stack gap="xs">
            {update.sent.length === 0 ? (
              <p className="ds-type-subheadline ds-text-secondary cu-line">No update sent yet.</p>
            ) : null}
            {update.sent.map((sent, index) => {
              const line = sentLine(sent);
              return (
                <Stack gap="xs" key={sent.id}>
                  {index > 0 ? <hr className="cu-rule" /> : null}
                  <div className="cu-sent-line">
                    <Row justify="between">
                      <span className="ds-type-subheadline">{line}</span>
                      {/* Only the latest line can be a slip worth undoing here. */}
                      {index === 0 ? (
                        <Button
                          variant="destructiveText"
                          aria-label={`Undo: take ${line} off the log`}
                          onClick={() => {
                            undo(sent.id);
                          }}
                          loading={removeSent.isPending}
                          disabled={working && !removeSent.isPending}
                        >
                          Undo
                        </Button>
                      ) : null}
                    </Row>
                  </div>
                </Stack>
              );
            })}
          </Stack>
        </Card>
      </Section>

      <p className="ds-type-footnote ds-text-secondary cu-line">
        Listora never sends anything itself. You send the update from your own number or mail, and
        can change the words before you do.
      </p>
    </Page>
  );
}

function Labelled({ label, value }: { readonly label: string; readonly value: string }) {
  return (
    <p className="cu-labelled">
      <span className="cu-labelled-label">{`${label}: `}</span>
      {value}
    </p>
  );
}
