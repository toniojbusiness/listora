import { useQuery } from '@tanstack/react-query';
import { Link, Outlet } from 'react-router';

import { unwrap } from '../api/problem.ts';
import { useApi, useSession, useSessionState } from '../app-context.tsx';
import {
  AppFrame,
  Button,
  ClientMark,
  SideNavList,
  SideNavRow,
  SideNavSection,
  Skeleton,
  Wordmark,
  clientColorNamed,
} from '../design/index.ts';
import type { Client, FramePart, NavRow } from './feature.ts';
import { EmptyState, ErrorState, OfflineBanner } from './states.tsx';

/** The query every part of the app reads the clients through, so one answer serves them all. */
export const CLIENTS_QUERY_KEY = ['clients'] as const;

/** The seller's clients, by number. Screens that list clients read them with this hook. */
export function useClients() {
  const api = useApi();
  return useQuery({
    queryKey: CLIENTS_QUERY_KEY,
    queryFn: async ({ signal }) => unwrap(await api.GET('/v1/clients', { signal })),
  });
}

/**
 * A client's row: their color as a mark with their code letters on it, and "Client 1". The
 * name shows only on the client's own page, as on the iPad. The color is never the only mark:
 * the number is in words, and the letters are on the mark.
 */
function ClientRow({ client }: { readonly client: Client }) {
  return (
    <SideNavRow
      to={`/clients/${client.id}`}
      label={`Client ${String(client.number)}`}
      mark={
        <ClientMark
          // A shade this build does not know falls back as the iPad's does, so a client has
          // the same color on both.
          color={clientColorNamed(client.color, client.number)}
          letters={client.codeLetters}
          size="row"
        />
      }
    />
  );
}

/**
 * The rows under the Clients heading, as on the iPad: Everyone, each client by number, My own,
 * and To sort, which is there only while something is waiting to be sorted. While the clients
 * load or fail, what stands in their place.
 */
function ClientRows() {
  const clients = useClients();
  if (clients.isPending) {
    return (
      <li>
        {/* Placeholders shaped like the rows to come: a mark and a line each. */}
        <div className="frame-side-loading" role="status">
          <span className="ds-visually-hidden">Loading your clients</span>
          {[0, 1].map((row) => (
            <div className="frame-side-loading-row" key={row}>
              <Skeleton shape="circle" />
              <Skeleton width="long" />
            </div>
          ))}
        </div>
      </li>
    );
  }
  if (clients.isError) {
    return (
      <li className="frame-side-state">
        <ErrorState
          problem={clients.error}
          onRetry={() => {
            void clients.refetch();
          }}
        />
      </li>
    );
  }
  const { data, unsortedItemCount } = clients.data;
  return (
    <>
      <SideNavRow
        to="/clients"
        end
        label="Everyone"
        mark={<ClientMark color={null} icon="everyone" size="row" />}
      />
      {data.length === 0 ? (
        <li className="frame-side-state">
          <p className="ds-type-subheadline ds-text-secondary">No clients yet.</p>
        </li>
      ) : (
        data.map((client) => <ClientRow key={client.id} client={client} />)
      )}
      <SideNavRow
        to="/clients/my-own"
        label="My own"
        mark={<ClientMark color={null} icon="own" size="row" />}
      />
      {unsortedItemCount > 0 ? (
        <SideNavRow
          to="/clients/to-sort"
          label="To sort"
          mark={<ClientMark color={null} icon="toSort" size="row" />}
          badge={{ count: unsortedItemCount, label: 'to sort' }}
        />
      ) : null}
    </>
  );
}

/**
 * The signed-in frame: the side list, as the iPad's sidebar (the wordmark, the areas, the
 * clients by number with their colors, then who is signed in), and the current screen beside it.
 */
export function Shell({
  nav,
  parts = [],
}: {
  readonly nav: readonly NavRow[];
  /** What features draw over every screen (`FramePart`): dialogs that open by themselves. */
  readonly parts?: readonly FramePart[];
}) {
  const session = useSession();
  const state = useSessionState();
  return (
    <AppFrame
      brand={
        <Link to="/">
          <Wordmark />
        </Link>
      }
      nav={
        <>
          {nav.length === 0 ? null : (
            <SideNavList>
              {nav.map((row) => (
                <SideNavRow
                  key={row.to}
                  to={row.to}
                  end={row.end ?? row.to === '/'}
                  label={row.label}
                  {...(row.icon === undefined ? {} : { icon: row.icon })}
                />
              ))}
            </SideNavList>
          )}
          <SideNavSection title="Clients">
            <ClientRows />
          </SideNavSection>
        </>
      }
      foot={
        <>
          <span className="frame-email ds-type-footnote ds-text-secondary">
            {state.status === 'signed_in' ? state.email : ''}
          </span>
          <Button
            onClick={() => {
              void session.signOut();
            }}
          >
            Sign out
          </Button>
        </>
      }
    >
      <OfflineBanner />
      <Outlet />
      {parts.map(({ id, Component }) => (
        <Component key={id} />
      ))}
    </AppFrame>
  );
}

/** The home page until a feature claims it. */
export function Welcome() {
  return (
    <EmptyState heading="h1" title="Listora" detail="Choose a client or an area from the list." />
  );
}
