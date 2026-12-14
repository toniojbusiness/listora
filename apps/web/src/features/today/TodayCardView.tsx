import { ButtonLink, Card, Icon, Stamp, StatusBadge, Thumbnail } from '../../design/index.ts';
import type { CardContent, CardFact } from './card-content.ts';

/** A fact as a chip; one the card calls out is drawn as a status that needs her. */
function FactChip({ fact }: { readonly fact: CardFact }) {
  if (fact.attention === true) {
    return <StatusBadge status={{ tone: 'action_needed', label: fact.text }} />;
  }
  return (
    <span className="today-chip">
      <Icon name={fact.icon} size={14} />
      {fact.text}
    </span>
  );
}

/**
 * One thing that needs the seller, as on the iPad: the item's photo or the kind's icon, how
 * urgent it is, the server's title and detail, its facts, and its one action.
 */
export function TodayCardView({ card }: { readonly card: CardContent }) {
  return (
    <Card>
      <article className="today-card" aria-label={card.title}>
        <div className="today-card-head">
          {card.thumbnailUrl === undefined ? (
            <span className="today-mark" data-attention={card.iconAttention} aria-hidden="true">
              <Icon name={card.icon} size={28} />
            </span>
          ) : (
            <Thumbnail src={card.thumbnailUrl} />
          )}
          <div className="today-card-words">
            {card.urgency === undefined && card.status === undefined ? null : (
              <div className="today-card-marks">
                {card.urgency === undefined ? null : (
                  <Stamp tone={card.urgency.tone}>{card.urgency.label}</Stamp>
                )}
                {card.status === undefined ? null : <StatusBadge status={card.status} />}
              </div>
            )}
            <h2 className="today-card-title">{card.title}</h2>
            {card.detail === undefined ? null : <p className="today-card-detail">{card.detail}</p>}
          </div>
        </div>
        {card.facts.length === 0 ? null : (
          <div className="today-card-facts">
            {card.facts.map((fact) => (
              <FactChip key={fact.text} fact={fact} />
            ))}
          </div>
        )}
        {card.action === undefined ? null : (
          <ButtonLink
            to={card.action.to}
            variant={card.primaryAction ? 'primary' : 'secondary'}
            fullWidth
          >
            {card.action.label}
          </ButtonLink>
        )}
      </article>
    </Card>
  );
}
