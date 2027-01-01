// A client's page: headed "Client 1 - Jane Roe - JR" with their mark and item count, a card of
// what she keeps about them with Edit client and Check codes, their items, then the sections
// the other features hand over (pickups, money, updates), each drawn by the feature that owns
// it (the iPad's ClientPageView).
import { useState, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router';

import {
  Button,
  ButtonLink,
  Card,
  ClientMark,
  EmptyState,
  ErrorState,
  Fact,
  Facts,
  LoadingState,
  Page,
  Row,
  Section,
  Stack,
} from '../../design/index.ts';
import { useAnchorInView } from '../../frame/anchor.ts';
import { useDirectory, useItems } from './api.ts';
import { cadenceTitle, ClientEditor } from './ClientEditor.tsx';
import { ItemLines, ItemsBlock } from './ItemLines.tsx';
import { byCode, clientHeading, clientLabel, colorOf, type Client } from './items.ts';
import { ItemSheetHost } from './ItemSheet.tsx';
import { EVERYONE_PATH, clientCodesPath, clientPath } from './paths.ts';
import { countOf } from './rules.ts';
import { ScopeItems } from './ScopeItems.tsx';
import { ITEMS_SECTION_IDS, useClientSections } from './sections.ts';

/** The states a client's page has before there is a client to show; undefined once there is. */
function useClientOfPage(): { readonly client: Client | undefined; readonly state: ReactNode } {
  const { clientId } = useParams();
  const directory = useDirectory();
  const client = directory.client(clientId);
  if (client !== undefined) return { client, state: undefined };
  if (!directory.hasLoaded) {
    return {
      client,
      state: directory.query.isError ? (
        <ErrorState
          problem={directory.query.error}
          onRetry={() => {
            void directory.query.refetch();
          }}
        />
      ) : (
        <LoadingState label="Loading this client" />
      ),
    };
  }
  return {
    client,
    state: (
      <EmptyState
        heading="h1"
        icon="everyone"
        title="This client isn't here"
        detail="They may have been deleted, here or on the iPad."
        action={<ButtonLink to={EVERYONE_PATH}>Go to Everyone</ButtonLink>}
      />
    ),
  };
}

/** What she keeps about a client: when they want updates, how they are paid, how to reach them. */
function ClientDetailsCard({
  client,
  onEdit,
}: {
  readonly client: Client;
  readonly onEdit: () => void;
}) {
  const payout = client.payoutMethod;
  return (
    <Card variant="flat">
      <Stack gap="sm">
        <Facts>
          <Fact icon="updates" label="Updates">
            {cadenceTitle(client.updateCadence)}
          </Fact>
          <Fact icon="payout" label="Paid by">
            {payout === undefined
              ? 'Not set'
              : payout.handle === undefined
                ? payout.label
                : `${payout.label} ${payout.handle}`}
          </Fact>
          {client.phone === undefined ? null : (
            <Fact icon="phone" label="Phone">
              {client.phone}
            </Fact>
          )}
          {client.email === undefined ? null : (
            <Fact icon="mail" label="Email">
              {client.email}
            </Fact>
          )}
          <Fact icon="code" label="Next code">
            {client.nextCode}
          </Fact>
        </Facts>
        {client.nextCodeNote === undefined ? null : (
          <p className="clients-text ds-type-footnote ds-text-secondary">{client.nextCodeNote}</p>
        )}
        {client.salesNote === undefined ? null : (
          <p className="clients-text ds-type-footnote ds-text-secondary">{client.salesNote}</p>
        )}
        <Row>
          <Button onClick={onEdit}>Edit client</Button>
          <ButtonLink to={clientCodesPath(client.id)} variant="tertiary">
            Check codes
          </ButtonLink>
        </Row>
      </Stack>
    </Card>
  );
}

export function ClientPage() {
  const navigate = useNavigate();
  const { client, state } = useClientOfPage();
  const [editing, setEditing] = useState(false);
  const [editRound, setEditRound] = useState(0);
  const sections = useClientSections();
  // A link to one section of the page (`/clients/<id>#pickups`, from a Today card) shows it.
  useAnchorInView(client !== undefined);
  if (client === undefined) return state;

  // The items come first: another feature's section when one draws them, otherwise this one's.
  const drawsItems = !sections.some((section) => ITEMS_SECTION_IDS.includes(section.id));
  return (
    <Page
      title={clientHeading(client)}
      subtitle={client.itemsNote ?? countOf(client.itemCount, 'item')}
      lead={<ClientMark color={colorOf(client)} letters={client.codeLetters} size="large" />}
    >
      <ClientDetailsCard
        client={client}
        onEdit={() => {
          setEditRound((round) => round + 1);
          setEditing(true);
        }}
      />
      {drawsItems ? (
        <ScopeItems
          // Another client's page is another list, with its own choice of wall or list.
          key={client.id}
          filter={{ kind: 'client', clientId: client.id }}
          label={`${clientLabel(client)}'s items`}
        />
      ) : null}
      {sections.map((section) => (
        <Section key={section.id} id={section.id} title={section.title}>
          <section.Component client={client} />
        </Section>
      ))}
      <ClientEditor
        key={`${client.id}-${String(editRound)}`}
        open={editing}
        client={client}
        onClose={() => {
          setEditing(false);
        }}
        onDeleted={() => {
          void navigate(EVERYONE_PATH, { replace: true });
        }}
      />
    </Page>
  );
}

/**
 * Check codes: one client's items lined up by code, sold or not, the ones still without a code
 * first, since those need her, and which code the next new item takes (the iPad's
 * ClientCodesView).
 */
export function ClientCodesPage() {
  const { client, state } = useClientOfPage();
  const { clientId = '' } = useParams();
  const items = useItems({ kind: 'client', clientId });
  if (client === undefined) return state;
  return (
    <Page
      title={`${clientLabel(client)}'s codes`}
      subtitle={`Choose an item to change its code. The next new item takes ${client.nextCode}.`}
      back={{ to: clientPath(client.id), label: clientLabel(client) }}
    >
      <ItemsBlock query={items}>
        {(list) => (
          <ItemLines
            label={`${clientLabel(client)}'s items by code`}
            items={byCode(list.items)}
            isCutShort={list.isCutShort}
          />
        )}
      </ItemsBlock>
      <ItemSheetHost items={items.data?.items ?? []} ready={items.data !== undefined} />
    </Page>
  );
}
