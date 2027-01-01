// To pull (docs/features/pack-check.md, "Pulling"): the sold items still on the shelf, by bin in
// walking order, marking one pulled by typing the code on its sticker, and under them the items
// already pulled, each with "Put it back". Every sentence and every count on the page is the
// server's: what a code means, the day an item sold, how many are left, how many are pulled.
import { useRef, useState, type ReactNode, type SubmitEvent } from 'react';

import { problemWords } from '../../api/problem.ts';
import {
  Banner,
  Button,
  Card,
  clientColorNamed,
  CodeChip,
  EmptyState,
  ErrorState,
  List,
  ListRow,
  LoadingState,
  Page,
  Row,
  Section,
  Stack,
  statusLook,
  TextField,
  Thumbnail,
  type ClientColorName,
} from '../../design/index.ts';
import type { Client } from '../../frame/feature.ts';
import { useClients } from '../../frame/Shell.tsx';
import {
  PullKeys,
  usePullItem,
  usePullList,
  usePutBack,
  useTurnPackCheckOn,
  type PullBin,
  type PullItem,
  type PullScan,
} from './api.ts';
import './pulls.css';

/** The item's title; without one, how Pack check names it. */
function itemName(entry: PullItem): string {
  return entry.item.title ?? entry.item.description;
}

/** The color of the client whose letters start the code; none for a code no client's. */
function codeColor(code: string, clients: readonly Client[] | undefined): ClientColorName | null {
  const letters = /^[A-Z]+/.exec(code)?.[0];
  const client = clients?.find((candidate) => candidate.codeLetters === letters);
  return client === undefined ? null : clientColorNamed(client.color, client.number);
}

export function ToPullPage() {
  const list = usePullList();
  const clients = useClients();
  const pull = usePullItem();
  const putBack = usePutBack();
  const turnOn = useTurnPackCheckOn();
  const [code, setCode] = useState('');
  const [answer, setAnswer] = useState<PullScan | undefined>(undefined);
  const [failure, setFailure] = useState<string | undefined>(undefined);
  const [keys] = useState(() => new PullKeys());
  const field = useRef<HTMLInputElement>(null);

  const scan = (scanned: string): void => {
    const sent = scanned.trim();
    if (sent === '' || pull.isPending) return;
    setFailure(undefined);
    pull.mutate(
      { code: sent, idempotencyKey: keys.keyFor(sent) },
      {
        onSuccess: (scanAnswer) => {
          keys.answered();
          setAnswer(scanAnswer);
          setCode('');
          field.current?.focus();
        },
        onError: (problem) => {
          setFailure(problemWords(problem).message);
        },
      },
    );
  };

  /** "Put it back", under the pull just made and on each row of the Pulled list. */
  const undo = (saleId: string | undefined, itemId: string | undefined): void => {
    if (saleId === undefined || itemId === undefined || putBack.isPending) return;
    setFailure(undefined);
    putBack.mutate(
      { saleId, itemId },
      {
        onSuccess: setAnswer,
        onError: (problem) => {
          setFailure(problemWords(problem).message);
        },
      },
    );
  };

  if (list.isPending) {
    return (
      <Page title="To pull">
        <LoadingState label="Loading the items to pull" shape="rows" />
      </Page>
    );
  }
  if (list.isError) {
    return (
      <Page title="To pull">
        <ErrorState
          problem={list.error}
          onRetry={() => {
            void list.refetch();
          }}
        />
      </Page>
    );
  }

  const { data } = list;
  if (!data.enabled) {
    return (
      <Page title="To pull">
        <EmptyState
          icon="package"
          title="Pack check is off"
          detail={data.summary}
          action={
            <Button
              variant="primary"
              loading={turnOn.isPending}
              onClick={() => {
                turnOn.mutate();
              }}
            >
              Turn Pack check on
            </Button>
          }
        />
        {turnOn.isError ? (
          <Banner tone="danger" title="Pack check is still off">
            {problemWords(turnOn.error).message}
          </Banner>
        ) : null}
      </Page>
    );
  }

  return (
    // With nothing on the list, the one line stands under "Nothing to pull" instead.
    <Page title="To pull" {...(data.bins.length === 0 ? {} : { subtitle: data.summary })}>
      <Stack gap="lg">
        <Card>
          <form
            className="pulls-form"
            onSubmit={(event: SubmitEvent<HTMLFormElement>) => {
              event.preventDefault();
              scan(code);
            }}
          >
            <Stack gap="md">
              <TextField
                ref={field}
                label="Code on the sticker"
                hint="Type the code on the item's sticker, like JR014. Small letters, a space, or a dash are fine."
                value={code}
                onChange={(event) => {
                  setCode(event.target.value);
                }}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={200}
              />
              <Row>
                <Button
                  type="submit"
                  variant="primary"
                  loading={pull.isPending}
                  disabled={code.trim() === ''}
                >
                  Mark as pulled
                </Button>
              </Row>
            </Stack>
          </form>
        </Card>
        {failure === undefined ? null : (
          <Banner tone="danger" title="That did not go through">
            {failure}
          </Banner>
        )}
        {answer === undefined ? null : (
          <Banner tone={statusLook(answer.tone).tone} title={answer.headline}>
            <Stack gap="sm">
              {answer.detail === undefined ? null : <span>{answer.detail}</span>}
              {answer.canPutBack ? (
                <Row>
                  <Button
                    icon="undo"
                    loading={putBack.isPending}
                    onClick={() => {
                      undo(answer.order?.saleId, answer.item?.itemId);
                    }}
                  >
                    Put it back
                  </Button>
                </Row>
              ) : null}
            </Stack>
          </Banner>
        )}
        {data.bins.length === 0 ? (
          <EmptyState
            icon="package"
            title={data.readyOrders === 0 ? 'Nothing to pull' : 'Everything is pulled'}
            detail={data.summary}
          />
        ) : (
          data.bins.map((bin) => (
            <BinSection
              key={bin.code ?? ''}
              bin={bin}
              clients={clients.data?.data}
              busy={pull.isPending}
              onPull={(entry) => {
                // Her own tap on the row is the scan of that item's sticker.
                scan(`LISTORA:${entry.item.sku}`);
              }}
            />
          ))
        )}
        {data.pulledItems.length === 0 ? null : (
          <Section title="Pulled" detail={data.pulledSummary}>
            <List label="Pulled">
              {data.pulledItems.map((entry) => (
                <PullRow
                  key={`${entry.saleId} ${entry.item.itemId}`}
                  entry={entry}
                  clients={clients.data?.data}
                  action={
                    <Button
                      icon="undo"
                      disabled={putBack.isPending}
                      aria-label={`Put it back: ${itemName(entry)}`}
                      onClick={() => {
                        undo(entry.saleId, entry.item.itemId);
                      }}
                    >
                      Put it back
                    </Button>
                  }
                />
              ))}
            </List>
          </Section>
        )}
      </Stack>
    </Page>
  );
}

/** One sold item of an order to pack: its photo, its code, its name, and the day it sold. */
function PullRow({
  entry,
  clients,
  action,
}: {
  readonly entry: PullItem;
  readonly clients: readonly Client[] | undefined;
  readonly action: ReactNode;
}) {
  const { clientCode } = entry.item;
  return (
    <ListRow
      title={itemName(entry)}
      to={`/items/${entry.item.itemId}`}
      leading={<Thumbnail src={entry.item.thumbnailUrl} />}
      {...(clientCode === undefined
        ? {}
        : { above: <CodeChip code={clientCode} color={codeColor(clientCode, clients)} /> })}
      subtitle={
        entry.orderItems > 1
          ? `${entry.sold}. ${String(entry.orderPulled)} of ${String(entry.orderItems)} items of its order pulled.`
          : entry.sold
      }
      trailing={action}
    />
  );
}

function BinSection({
  bin,
  clients,
  busy,
  onPull,
}: {
  readonly bin: PullBin;
  readonly clients: readonly Client[] | undefined;
  readonly busy: boolean;
  readonly onPull: (entry: PullItem) => void;
}) {
  return (
    <Section title={bin.title} {...(bin.label === undefined ? {} : { detail: bin.label })}>
      <List label={bin.title}>
        {bin.items.map((entry) => (
          <PullRow
            key={`${entry.saleId} ${entry.item.itemId}`}
            entry={entry}
            clients={clients}
            action={
              <Button
                disabled={busy}
                aria-label={`I pulled it: ${itemName(entry)}`}
                onClick={() => {
                  onPull(entry);
                }}
              >
                I pulled it
              </Button>
            }
          />
        ))}
      </List>
    </Section>
  );
}
