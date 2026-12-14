import { Icon } from '../../design/index.ts';
import './client-updates.css';
import { cadenceTitle, type ClientUpdate } from './words.ts';

/**
 * Whether an update is due, in the server's own sentence ("Due 3 days ago", "Next due Dec 25"),
 * as the iPad's `StatusLabel` draws it: a mark and the words in one tone, with no pill. Due is
 * something only the seller can move on, so it takes that tone; the words carry the meaning.
 *
 * A private stand-in: the design language has the pill (`StatusBadge`) and the plain words, not
 * yet this one.
 */
export function DueLabel({ due }: { readonly due: ClientUpdate['due'] }) {
  return (
    <span className={due.due ? 'cu-due cu-due-now' : 'cu-due'}>
      <Icon name={due.due ? 'actionNeeded' : 'neutral'} size={16} />
      <span>{due.label}</span>
    </span>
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
    <span className="cu-standing">
      <DueLabel due={update.due} />
      <span className="ds-type-subheadline ds-text-secondary">{cadenceTitle(update.cadence)}</span>
    </span>
  );
}
