// Pickups as a screen of their own: every client's, or one client's with `?clientId=` (where a
// Today card about a pickup leads). As `PickupsScreen` on the iPad.
import { useSearchParams } from 'react-router';

import { Button, EmptyState, ErrorState, LoadingState, Page } from '../../design/index.ts';
import { useClients } from '../../frame/Shell.tsx';
import { usePickupClock } from './clock.ts';
import { NewPickupDialog, useDialog } from './PickupDialogs.tsx';
import { PickupsClock } from './PickupsClock.tsx';
import { clientLabel } from './words.ts';

export function PickupsPage() {
  const [params] = useSearchParams();
  const clientId = params.get('clientId') ?? undefined;
  const clock = usePickupClock(clientId);
  const clients = useClients();
  const newPickup = useDialog();

  // "Client 1's pickups" once the client is known, from the side list's answer or the clock's.
  const client =
    clientId === undefined
      ? undefined
      : (clients.data?.data.find((candidate) => candidate.id === clientId) ??
        clock.data?.pickups[0]?.client);
  const title = client === undefined ? 'Pickups' : `${clientLabel(client)}'s pickups`;
  const back =
    client === undefined ? undefined : { to: `/clients/${client.id}`, label: clientLabel(client) };

  if (clock.isPending) {
    return (
      <Page title={title} {...(back === undefined ? {} : { back })}>
        <LoadingState label="Loading pickups" shape="cards" />
      </Page>
    );
  }
  if (clock.isError) {
    return (
      <Page title={title} {...(back === undefined ? {} : { back })}>
        <ErrorState
          problem={clock.error}
          onRetry={() => {
            void clock.refetch();
          }}
        />
      </Page>
    );
  }

  const everyClient = clients.data?.data;
  const canAdd = clientId !== undefined || (everyClient !== undefined && everyClient.length > 0);
  const add = canAdd ? (
    <Button variant="primary" icon="plus" onClick={newPickup.show}>
      New pickup
    </Button>
  ) : undefined;

  return (
    <Page
      title={title}
      {...(back === undefined ? {} : { back })}
      {...(add === undefined || clock.data.pickups.length === 0 ? {} : { actions: add })}
    >
      {clock.data.pickups.length === 0 ? (
        <EmptyState
          icon="pickups"
          title="No pickups yet"
          detail={
            canAdd
              ? "Add a pickup the day you collect a bag from a client. Its 90 days start then: 2 weeks to list, a heads-up at day 75, and what hasn't sold goes back at day 90."
              : 'A pickup is a bag you collect from a client. Add a client first; then add a pickup the day you collect their bag, and its 90 days start.'
          }
          action={add}
        />
      ) : (
        <PickupsClock clock={clock.data} showsClient={clientId === undefined} />
      )}
      <NewPickupDialog
        key={newPickup.formKey}
        open={newPickup.open}
        onClose={newPickup.close}
        today={clock.data.today}
        clientId={clientId}
        clients={everyClient}
      />
    </Page>
  );
}
