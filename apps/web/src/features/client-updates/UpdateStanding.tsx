import { StatusBadge } from '../../design/index.ts';
import { cadenceTitle, type ClientUpdate } from './words.ts';

/**
 * Whether an update is due, in the server's own sentence ("Due 3 days ago", "Next due Dec 25").
 * Due is something only the seller can move on, so it takes that tone; the words carry it.
 */
export function DueLabel({ due }: { readonly due: ClientUpdate['due'] }) {
  return (
    <StatusBadge
      variant="inline"
      status={{ label: due.label, tone: due.due ? 'action_needed' : 'neutral' }}
    />
  );
}

/**
 * When the client wants their update and whether one is due, as the server says it. Words on one
 * line, so it can stand under a page's title or at the head of a card.
 */
export function UpdateStanding({
  update,
}: {
  readonly update: Pick<ClientUpdate, 'cadence' | 'due'>;
}) {
  return (
    <>
      <DueLabel due={update.due} />{' '}
      <span className="ds-type-subheadline ds-text-secondary">{cadenceTitle(update.cadence)}</span>
    </>
  );
}
