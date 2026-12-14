import { Card, Fact, Facts, Money, Section } from '../../design/index.ts';
import type { MoneyContent } from './money-content.ts';

/** Last week's own figure, beside this week's. The two are shown; neither is subtracted. */
function LastWeek({ money }: { readonly money: MoneyContent }) {
  if (money.lastWeek === undefined) return null;
  return (
    <p className="ds-type-subheadline ds-text-secondary">
      Last week: <Money amount={money.lastWeek} size="inherit" />
    </p>
  );
}

/**
 * This week's sales and profit next to last week's. A seller with clients is led with what they
 * keep, with the week's sales and the lines that add up to the figure under it, each as the
 * server named and signed it.
 */
export function MoneySummary({ money }: { readonly money: MoneyContent }) {
  const keep = money.keep;
  return (
    <Section title="This week" detail="The last 7 days, next to the 7 before.">
      <Card variant="ruled">
        <div className="today-money">
          {keep === undefined ? null : (
            <p className="ds-type-subheadline ds-text-secondary">{keep.title}</p>
          )}
          <div className="today-money-lead">
            <Money amount={keep === undefined ? money.sales : keep.amount} size="priceLarge" />
            <span className="ds-type-subheadline ds-text-secondary">{money.itemsSold}</span>
          </div>
          <LastWeek money={money} />
          {keep?.note === undefined ? null : (
            <p className="ds-type-footnote ds-text-secondary">{keep.note}</p>
          )}
        </div>
        {keep === undefined ? (
          <Facts layout="split">
            <Fact
              label="Profit"
              {...(money.profitNote === undefined ? {} : { note: money.profitNote })}
            >
              {money.profit === undefined ? (
                'Not known yet'
              ) : (
                <Money amount={money.profit} size="price" tone="brand" />
              )}
            </Fact>
          </Facts>
        ) : (
          <Facts layout="split">
            <Fact label="Sales">
              <Money amount={money.sales} />
            </Fact>
            {keep.parts.map((part) => (
              <Fact key={part.label} label={part.label}>
                <Money amount={part.amount} />
              </Fact>
            ))}
          </Facts>
        )}
      </Card>
    </Section>
  );
}
