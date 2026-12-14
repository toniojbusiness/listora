// The Pickups section of a client's page: "New pickup", then that client's clock. The clients
// feature draws the section's heading and puts this under it (src/frame/feature.ts).
import { Button, ErrorState, LoadingState, Row, Stack } from '../../design/index.ts';
import type { Client } from '../../frame/feature.ts';
import { usePickupClock } from './clock.ts';
import { NewPickupDialog, useDialog } from './PickupDialogs.tsx';
import './pickups.css';
import { PickupsClock } from './PickupsClock.tsx';

export function PickupsSection({ client }: { readonly client: Client }) {
  const clock = usePickupClock(client.id);
  const newPickup = useDialog();

  if (clock.isPending) return <LoadingState label="Loading pickups" shape="cards" count={2} />;
  if (clock.isError) {
    return (
      <ErrorState
        problem={clock.error}
        onRetry={() => {
          void clock.refetch();
        }}
      />
    );
  }
  return (
    <Stack gap="md">
      <Row justify="between">
        <p className="ds-type-subheadline ds-text-secondary pickups-line">
          {clock.data.pickups.length === 0
            ? 'No pickups yet. Add one the day you collect a bag: its 90 days start then.'
            : 'Each bag you collected, and its 90 days.'}
        </p>
        <Button icon="plus" onClick={newPickup.show}>
          New pickup
        </Button>
      </Row>
      <PickupsClock clock={clock.data} showsClient={false} headingLevel={3} />
      <NewPickupDialog
        key={newPickup.formKey}
        open={newPickup.open}
        onClose={newPickup.close}
        today={clock.data.today}
        clientId={client.id}
      />
    </Stack>
  );
}
