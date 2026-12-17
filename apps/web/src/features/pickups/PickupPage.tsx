// One pickup: its dates and days left, then every item that came in it, as `PickupDetailView`
// on the iPad. Its day can be moved, and a pickup nothing came in can be deleted. Handing an
// item back ("Returned") is done in the app, where the marketplaces are linked.
import { useNavigate, useParams } from 'react-router';

import { problemWords } from '../../api/problem.ts';
import {
  Banner,
  Button,
  Card,
  ClientMark,
  clientColorNamed,
  RemovalDialog,
  ErrorState,
  LoadingState,
  Page,
  Section,
  toast,
} from '../../design/index.ts';
import { useDeletePickup, usePickup } from './clock.ts';
import { ChangeDayDialog, useDialog } from './PickupDialogs.tsx';
import { PickupFacts, PickupItems, pickupsPath, pickupTitle } from './PickupParts.tsx';
import './pickups.css';
import { clientLabel } from './words.ts';

export function PickupPage() {
  const { pickupId = '' } = useParams();
  const detail = usePickup(pickupId);
  const changeDay = useDialog();
  const confirmDelete = useDialog();
  const remove = useDeletePickup();
  const navigate = useNavigate();

  if (detail.isPending) {
    return (
      <Page title="Pickup" back={{ to: pickupsPath(), label: 'Pickups' }}>
        <LoadingState label="Loading the pickup" count={4} />
      </Page>
    );
  }
  if (detail.isError) {
    return (
      <Page title="Pickup" back={{ to: pickupsPath(), label: 'Pickups' }}>
        <ErrorState
          problem={detail.error}
          onRetry={() => {
            void detail.refetch();
          }}
        />
      </Page>
    );
  }

  const { pickup, items, today } = detail.data;
  const { client } = pickup;
  // The ones still with the seller, then the ones that sold or went back: the server's order.
  const out = items.filter((item) => item.stage !== 'done');
  const done = items.filter((item) => item.stage === 'done');
  const isEmpty = pickup.tally.items === 0;

  const deletePickup = (): void => {
    remove.mutate(
      { clientId: client.id, pickupId: pickup.id },
      {
        onSuccess: () => {
          toast('Pickup deleted');
          void navigate(pickupsPath(client.id), { replace: true });
        },
        onError: confirmDelete.close,
      },
    );
  };

  return (
    <Page
      title={pickupTitle(pickup, today)}
      subtitle={clientLabel(client)}
      lead={
        <ClientMark
          color={clientColorNamed(client.color, client.number)}
          letters={client.codeLetters}
          size="large"
        />
      }
      back={{ to: pickupsPath(client.id), label: `${clientLabel(client)}'s pickups` }}
      actions={
        <>
          <Button icon="calendar" onClick={changeDay.show}>
            Change the day
          </Button>
          {isEmpty ? (
            <Button variant="destructiveText" icon="delete" onClick={confirmDelete.show}>
              Delete pickup
            </Button>
          ) : null}
        </>
      }
    >
      {remove.isError ? (
        <Banner tone="danger" title="That didn't go through" onDismiss={remove.reset}>
          {problemWords(remove.error).message}
        </Banner>
      ) : null}
      <Card>
        <PickupFacts pickup={pickup} today={today} />
      </Card>
      {isEmpty ? (
        <p className="ds-type-subheadline ds-text-secondary pickups-line">
          Nothing came in this pickup yet. Items you add for this client and pickup show here.
        </p>
      ) : null}
      {out.length === 0 ? null : (
        <Section
          title="Still with you"
          detail="When you hand one back, mark it Returned in the Listora app."
        >
          <PickupItems label="Still with you" items={out} today={today} showsClient={false} />
        </Section>
      )}
      {done.length === 0 ? null : (
        <Section title="Sold or returned">
          <PickupItems label="Sold or returned" items={done} today={today} showsClient={false} />
        </Section>
      )}
      <ChangeDayDialog
        key={`day-${String(changeDay.formKey)}`}
        open={changeDay.open}
        onClose={changeDay.close}
        pickup={pickup}
        today={today}
      />
      <RemovalDialog
        open={confirmDelete.open}
        title="Delete this pickup?"
        message="Nothing came in it, so no item changes. The pickup leaves Listora for good."
        confirmLabel="Delete pickup"
        keepLabel="Keep the pickup"
        busy={remove.isPending}
        onConfirm={deletePickup}
        onCancel={confirmDelete.close}
      />
    </Page>
  );
}
