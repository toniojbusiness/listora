// Small pieces the sales and reports screens share for drawing the server's amounts. They only
// write an amount out: no sum, split, or share is ever made here.
import type { ReactNode } from 'react';

import { Card, Fact, Facts, Money } from '../../design/index.ts';
import type { MoneyAmount, SellerKeep } from './words.ts';
import './sales.css';

/**
 * An amount that is taken off (a fee, a cost), written with a minus before it, as the iPad's
 * `MoneyRow(negative:)`: "-$17.50", and "$0.00" for nothing.
 */
export function Deducted({ amount }: { readonly amount: MoneyAmount }) {
  return (
    <span className="sales-amount">
      {amount.amountCents === 0 ? null : '-'}
      <Money amount={amount} size="inherit" />
    </span>
  );
}

/**
 * An amount in green, or in red when it is a loss: a profit, a share. `label` is written before
 * it in the same color: "Est. profit $1.90".
 */
export function Result({
  amount,
  size = 'row',
  label,
}: {
  readonly amount: MoneyAmount;
  readonly size?: 'row' | 'price';
  readonly label?: string;
}) {
  return (
    <span className={amount.amountCents < 0 ? 'sales-loss' : 'sales-gain'}>
      {label === undefined ? null : `${label} `}
      <Money amount={amount} size={size === 'price' ? 'price' : 'inherit'} />
    </span>
  );
}

/** "You keep", or "You keep (estimated)" while a sale it counts has estimated fees. */
export function keepTitle(keep: SellerKeep): string {
  return keep.estimated ? `${keep.label} (estimated)` : keep.label;
}

/**
 * What the seller keeps, large: the server's figure, or "Not known yet" while it is not final,
 * and the server's sentence about it.
 */
export function KeepFigure({ keep }: { readonly keep: SellerKeep }) {
  return (
    <>
      <p className="sales-figure">
        {keep.amount === undefined ? (
          <span className="ds-type-title">Not known yet</span>
        ) : (
          <Money amount={keep.amount} size="priceLarge" />
        )}
      </p>
      {keep.note === undefined ? null : <p className="sales-note">{keep.note}</p>}
    </>
  );
}

/** The lines that add up to what the seller keeps, each in the server's words and sign. */
export function KeepParts({ keep }: { readonly keep: SellerKeep }) {
  if (keep.parts.length === 0) return null;
  return (
    <Facts layout="split">
      {keep.parts.map((part, index) => (
        <Fact key={`${String(index)} ${part.label}`} label={part.label} rule={index === 0}>
          <Money amount={part.amount} />
        </Fact>
      ))}
    </Facts>
  );
}

/** A figure with its name over it, as the iPad's `ProfitStat` tiles. */
export function Stat({
  label,
  children,
}: {
  readonly label: string;
  readonly children: ReactNode;
}) {
  return (
    <Card variant="flat">
      <p className="sales-plain ds-type-subheadline ds-text-secondary">{label}</p>
      <p className="sales-plain ds-type-number">{children}</p>
    </Card>
  );
}
