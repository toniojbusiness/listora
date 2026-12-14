import { useQuery } from '@tanstack/react-query';
import type { CSSProperties } from 'react';
import { Link, NavLink, Outlet } from 'react-router';

import { unwrap } from '../api/problem.ts';
import { useApi, useSession, useSessionState } from '../app-context.tsx';
import type { Client, NavRow } from './feature.ts';
import { EmptyState, ErrorState, LoadingState, OfflineBanner } from './states.tsx';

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

/** `coral` as the design system's token name for its fill, `--clientCoralFill`. */
function clientFill(color: string): string {
  const name = /^[a-z]+$/.test(color) ? color : 'unknown';
  return `var(--client${name.charAt(0).toUpperCase()}${name.slice(1)}Fill)`;
}

/**
 * A client's row: their color, "Client 1", and their code letters. The name shows only on the
 * client's own page, as on the iPad. The color is never the only mark: the number is in words.
 */
function ClientRow({ client }: { readonly client: Client }) {
  // A shade this build does not know has no token, and the mark falls back to a neutral one.
  const mark = { '--mark-fill': clientFill(client.color) } as CSSProperties;
  return (
    <li>
      <NavLink to={`/clients/${client.id}`} className="side-row">
        <span className="client-mark" style={mark} aria-hidden="true" />
        <span>Client {client.number}</span>
        <span className="side-row-end">{client.codeLetters}</span>
      </NavLink>
    </li>
  );
}

function ClientList() {
  const clients = useClients();
  if (clients.isPending) return <LoadingState label="Loading your clients" />;
  if (clients.isError) {
    return (
      <ErrorState
        problem={clients.error}
        onRetry={() => {
          void clients.refetch();
        }}
      />
    );
  }
  if (clients.data.data.length === 0) {
    return <p className="side-note">No clients yet.</p>;
  }
  return (
    <ul className="side-list">
      {clients.data.data.map((client) => (
        <ClientRow key={client.id} client={client} />
      ))}
    </ul>
  );
}

/**
 * The signed-in frame: the side list on the left, as the iPad's sidebar (the areas, then the
 * clients by number with their colors, then who is signed in), and the current screen beside it.
 */
export function Shell({ nav }: { readonly nav: readonly NavRow[] }) {
  const session = useSession();
  const state = useSessionState();
  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to the page
      </a>
      <nav className="side" aria-label="Listora">
        <Link to="/" className="wordmark">
          Listora
        </Link>
        {nav.length === 0 ? null : (
          <ul className="side-list">
            {nav.map((row) => (
              <li key={row.to}>
                <NavLink to={row.to} className="side-row" end={row.to === '/'}>
                  {row.icon === undefined ? null : <row.icon className="side-row-icon" />}
                  <span>{row.label}</span>
                </NavLink>
              </li>
            ))}
          </ul>
        )}
        <h2 className="side-heading">Clients</h2>
        <ClientList />
        <div className="side-foot">
          <span className="side-email">{state.status === 'signed_in' ? state.email : ''}</span>
          <button
            type="button"
            className="button"
            onClick={() => {
              void session.signOut();
            }}
          >
            Sign out
          </button>
        </div>
      </nav>
      <main id="main" className="page" tabIndex={-1}>
        <OfflineBanner />
        <Outlet />
      </main>
    </div>
  );
}

/** The home page until a feature claims it. */
export function Welcome() {
  return (
    <EmptyState heading="h1" title="Listora" detail="Choose a client or an area from the list." />
  );
}
