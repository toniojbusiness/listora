// "Everyone": every client's items and the seller's own lined up together for cross-checking,
// a group per client by number, each client's items by code, as the server sorts them; then My
// own. It costs two lists however many clients there are (the iPad's EveryoneView). Add client
// is here, and before the first client the page says what a client is.
import { useState } from 'react';

import {
  Button,
  Card,
  ClientMark,
  ErrorState,
  LoadingState,
  Page,
  Row,
  Section,
  Stack,
} from '../../design/index.ts';
import { MAX_ITEMS, useDirectory, useItems } from './api.ts';
import { ClientEditor } from './ClientEditor.tsx';
import { ItemLines, ItemsBlock } from './ItemLines.tsx';
import { clientLabel, colorOf, everyoneGroups, type EveryoneGroup } from './items.ts';
import { ItemSheetHost } from './ItemSheet.tsx';
import { countOf } from './rules.ts';
import { useEveryoneSections } from './sections.ts';

import './clients.css';

/**
 * A group's heading. A client's group says the server's two numbers (`8 for sale, 4 sold`, in
 * `note`); My own counts its items.
 */
function GroupHeader({
  group,
  note,
}: {
  readonly group: EveryoneGroup;
  readonly note: string | undefined;
}) {
  const { client } = group;
  return (
    <Row gap="xs">
      {client === undefined ? (
        <ClientMark color={null} icon="own" size="row" />
      ) : (
        <ClientMark color={colorOf(client)} letters={client.codeLetters} size="row" />
      )}
      <h2 className="clients-group-heading ds-type-title3">
        {client === undefined ? 'My own' : `${clientLabel(client)} - ${client.name}`}
      </h2>
      <span className="ds-type-metadata ds-text-secondary">
        {note ?? countOf(group.items.length, 'item')}
      </span>
    </Row>
  );
}

function Group({
  group,
  note,
}: {
  readonly group: EveryoneGroup;
  readonly note?: string | undefined;
}) {
  const { client } = group;
  return (
    <Stack gap="xs">
      <GroupHeader group={group} note={note} />
      <ItemLines
        label={client === undefined ? 'My own items' : `${clientLabel(client)}'s items`}
        items={group.items}
        emptyMessage={client === undefined ? 'None of your own items yet.' : 'No items yet.'}
      />
    </Stack>
  );
}

export function EveryonePage() {
  const directory = useDirectory();
  const clientItems = useItems({ kind: 'clients' });
  const ownItems = useItems({ kind: 'own' });
  const sections = useEveryoneSections();
  const [adding, setAdding] = useState(false);
  const [addRound, setAddRound] = useState(0);
  const add = (): void => {
    setAddRound((round) => round + 1);
    setAdding(true);
  };

  const groups = everyoneGroups(
    directory.clients,
    clientItems.data?.items ?? [],
    ownItems.data?.items ?? [],
  );
  const ownGroup = groups.at(-1);
  const clientGroups = groups.slice(0, -1);
  const itemCount = directory.clients.reduce(
    (count, client) => count + client.itemCount,
    directory.ownItemCount,
  );

  return (
    <Page
      title="Everyone"
      subtitle={
        directory.hasLoaded
          ? `${countOf(directory.clients.length, 'client')} · ${countOf(itemCount, 'item')}`
          : undefined
      }
      lead={<ClientMark color={null} icon="everyone" size="large" />}
      actions={
        <Button variant="primary" icon="plus" onClick={add}>
          Add client
        </Button>
      }
    >
      {directory.query.isError ? (
        <ErrorState
          problem={directory.query.error}
          onRetry={() => {
            void directory.query.refetch();
          }}
        />
      ) : null}
      {directory.hasLoaded && directory.clients.length === 0 ? (
        <Card>
          <Stack gap="sm">
            <h2 className="clients-text ds-type-title3">No clients yet</h2>
            <p className="clients-text ds-type-subheadline ds-text-secondary">
              A client is someone whose items you sell for them. Each gets a number, code letters
              for their items, and a color of their own.
            </p>
            <div>
              <Button variant="primary" icon="plus" onClick={add}>
                Add your first client
              </Button>
            </div>
          </Stack>
        </Card>
      ) : null}
      {!directory.hasLoaded && !directory.query.isError ? (
        <LoadingState label="Loading your clients" />
      ) : null}
      {directory.hasLoaded ? (
        <>
          <ItemsBlock query={clientItems}>
            {(list) => (
              <Stack gap="lg">
                {clientGroups.map((group) => (
                  <Group
                    key={group.client?.id ?? 'own'}
                    group={group}
                    note={
                      directory.clients.find((client) => client.id === group.client?.id)?.itemsNote
                    }
                  />
                ))}
                {list.isCutShort ? (
                  <p className="clients-text ds-type-footnote ds-text-secondary">
                    Showing the first {MAX_ITEMS} of your clients&apos; items.
                  </p>
                ) : null}
              </Stack>
            )}
          </ItemsBlock>
          <ItemsBlock query={ownItems}>
            {(list) =>
              ownGroup === undefined ? null : (
                <Stack gap="xs">
                  <GroupHeader group={ownGroup} note={undefined} />
                  <ItemLines
                    label="My own items"
                    items={ownGroup.items}
                    emptyMessage="None of your own items yet."
                    isCutShort={list.isCutShort}
                  />
                </Stack>
              )
            }
          </ItemsBlock>
        </>
      ) : null}
      {/* What the other features say about all the clients together, under the items. */}
      {sections.map((section) => (
        <Section key={section.id} id={section.id} title={section.title}>
          <section.Component />
        </Section>
      ))}
      <ItemSheetHost
        items={[...(clientItems.data?.items ?? []), ...(ownItems.data?.items ?? [])]}
        ready={clientItems.data !== undefined && ownItems.data !== undefined}
      />
      <ClientEditor
        key={addRound}
        open={adding}
        client={undefined}
        onClose={() => {
          setAdding(false);
        }}
      />
    </Page>
  );
}
