import { ButtonLink, Card, ErrorState, LoadingState, Stack } from '../../design/index.ts';
import type { Client } from '../../frame/feature.ts';
import { useClientUpdate } from './api.ts';
import './client-updates.css';
import { UpdateStanding } from './UpdateStanding.tsx';
import { sentLine } from './words.ts';

/**
 * The Update section of one client's page: whether they are due an update, the update in one
 * line, the last one sent, and the way to the written message. The clients feature draws the
 * section's heading; this is what stands under it.
 */
export function ClientUpdateSection({ client }: { readonly client: Client }) {
  const query = useClientUpdate(client.id);
  const update = query.data;
  const [latest] = update?.sent ?? [];
  return (
    <Stack gap="xs">
      <p className="ds-type-subheadline ds-text-secondary cu-line">
        Written for you. You send it from your own number or mail.
      </p>
      {update === undefined ? (
        query.isError ? (
          <ErrorState problem={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <LoadingState label="Loading the update" shape="rows" count={1} />
        )
      ) : (
        <Card>
          <Stack gap="sm">
            <p className="cu-line">
              <UpdateStanding update={update} />
            </p>
            <p className="ds-type-headline cu-line">{update.summary}</p>
            <p className="ds-type-metadata ds-text-secondary cu-line">
              {latest === undefined ? 'No update sent yet.' : sentLine(latest)}
            </p>
            <div>
              <ButtonLink
                to={`/client-updates/${client.id}`}
                variant={update.due.due ? 'primary' : 'secondary'}
                icon="updates"
              >
                Send update
              </ButtonLink>
            </div>
          </Stack>
        </Card>
      )}
    </Stack>
  );
}
