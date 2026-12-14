import { useSession, useSessionState } from '../../app-context.tsx';
import {
  Avatar,
  Button,
  ButtonLink,
  Card,
  ErrorState,
  Icon,
  List,
  ListRow,
  LoadingState,
  Page,
  Section,
  StatusBadge,
  avatarInitials,
} from '../../design/index.ts';
import { connectionsSummary } from './marketplaces.ts';
import { profileTitle } from './profile.ts';
import { useConnections, useProfile } from './queries.ts';
import './settings.css';

/** Who is signed in: the round mark, the name, the email, and the way to edit them. */
function ProfileCard({ signedInEmail }: { readonly signedInEmail: string }) {
  const profile = useProfile();
  if (profile.isPending)
    return <LoadingState label="Loading your profile" shape="rows" count={1} />;
  if (profile.isError) {
    return (
      <ErrorState
        problem={profile.error}
        onRetry={() => {
          void profile.refetch();
        }}
      />
    );
  }
  return (
    <Card padding="lg">
      <div className="settings-profile">
        <Avatar
          initials={avatarInitials([
            profile.data.displayName,
            profile.data.businessName,
            profile.data.email,
            signedInEmail,
          ])}
          size="large"
        />
        <div className="settings-profile-words">
          <p className="ds-type-title3">{profileTitle(profile.data)}</p>
          <p className="ds-type-subheadline ds-text-secondary">
            {profile.data.email ?? signedInEmail}
          </p>
        </div>
        <ButtonLink to="/settings/profile" icon="edit">
          Edit profile
        </ButtonLink>
      </div>
    </Card>
  );
}

/** The marketplaces row: how the connections are doing, in one line. */
function MarketplacesRow() {
  const connections = useConnections();
  // The row stands while the answer is on its way or failed; its page shows the problem.
  const summary =
    connections.data === undefined ? undefined : connectionsSummary(connections.data.data);
  return (
    <ListRow
      title="Linked marketplaces"
      to="/settings/marketplaces"
      leading={<Icon name="store" />}
      subtitle={summary?.text ?? 'Depop, Poshmark, Vinted, and eBay'}
      {...(summary?.needsAttention === true
        ? {
            trailing: (
              <StatusBadge
                variant="inline"
                status={{ tone: 'action_needed', label: 'Needs attention' }}
              />
            ),
          }
        : {})}
    />
  );
}

/**
 * Settings, as the iPad's: who is signed in, then the rows. The areas the iPad lists under
 * Business (clients, pickups, money, backup, client updates) are in the side list here.
 */
export function SettingsPage() {
  const session = useSession();
  const state = useSessionState();
  const email = state.status === 'signed_in' ? state.email : '';
  return (
    <Page title="Settings" width="readable">
      <ProfileCard signedInEmail={email} />
      <Section title="Marketplaces">
        <Card>
          <List>
            <MarketplacesRow />
          </List>
        </Card>
      </Section>
      <Section title="Selling">
        <Card>
          <List>
            <ListRow
              title="Listing layout"
              to="/settings/listing-layout"
              leading={<Icon name="document" />}
              subtitle="How Listora writes your listings on Depop, Poshmark, and Vinted"
            />
          </List>
        </Card>
      </Section>
      <Section title="Account">
        <div className="settings-account">
          <p className="ds-type-subheadline ds-text-secondary">
            Signing out here ends this computer's sign-in. Your iPad and iPhone stay signed in.
          </p>
          <Button
            variant="destructiveText"
            icon="signOut"
            onClick={() => {
              void session.signOut();
            }}
          >
            Sign out
          </Button>
        </div>
      </Section>
    </Page>
  );
}
