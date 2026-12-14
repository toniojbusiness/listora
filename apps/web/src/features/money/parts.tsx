// The parts the money screens share: the month's stepper, where a statement stands, a
// statement's row, and one line of a split. Every amount is drawn as the server sent it.
import type { ReactNode } from 'react';

import {
  Button,
  ButtonLink,
  CodeChip,
  IconButton,
  List,
  ListRow,
  Money,
  StatusBadge,
  clientColorNamed,
  formatMoney,
  type ClientColorName,
} from '../../design/index.ts';
import { monthTitle, shiftMonth } from './month.ts';
import {
  isEstimated,
  isReturn,
  itemsText,
  lineMarks,
  lineName,
  lineOccurred,
  marketplaceName,
  rateText,
  standing,
  type ConsignmentLine,
  type ItemClient,
  type StatementSummary,
} from './words.ts';

import './money.css';

/**
 * A statement's id in an address. A statement is one client's month and has no id of its own
 * (an open one is computed on read), so it is named by both: `<clientId>_<YYYY-MM>`.
 */
export function statementId(clientId: string, month: string): string {
  return `${clientId}_${month}`;
}

/** The client and month a statement's id names; undefined for anything else. */
export function parseStatementId(
  id: string | undefined,
): { readonly clientId: string; readonly month: string } | undefined {
  const match = /^(.+)_(\d{4}-(?:0[1-9]|1[0-2]))$/.exec(id ?? '');
  if (match?.[1] === undefined || match[2] === undefined) return undefined;
  return { clientId: match[1], month: match[2] };
}

/** Where a client's statement for a month lives in the app: `/money/statements/:statementId`. */
export function statementPath(clientId: string, month: string): string {
  return `/money/statements/${encodeURIComponent(statementId(clientId, month))}`;
}

/** Where every statement of a client is listed. */
export function statementsPath(clientId: string): string {
  return `/money/statements?client=${encodeURIComponent(clientId)}`;
}

/** The Money screen for a month. */
export function moneyPath(month?: string): string {
  return month === undefined ? '/money' : `/money?month=${encodeURIComponent(month)}`;
}

/** The supplies log of a month. */
export function suppliesPath(month: string): string {
  return `/money/supplies?month=${encodeURIComponent(month)}`;
}

/** Where a sale's own page lives (the sales feature's). */
export function salePath(saleId: string): string {
  return `/sales/${encodeURIComponent(saleId)}`;
}

/** The color a client's mark and codes are drawn in. */
export function colorOf(client: ItemClient): ClientColorName {
  return clientColorNamed(client.color, client.number);
}

/**
 * The month a screen shows, with a step to the month before and after: "< November 2026 >". It
 * never steps past the month that contains today.
 */
export function MonthStepper({
  month,
  currentMonth,
  onChange,
}: {
  readonly month: string;
  readonly currentMonth: string;
  readonly onChange: (month: string) => void;
}) {
  return (
    <div className="money-stepper">
      <IconButton
        icon="back"
        label="Previous month"
        variant="outlined"
        onClick={() => {
          onChange(shiftMonth(month, -1));
        }}
      />
      <h2 className="money-stepper-month" aria-live="polite">
        {monthTitle(month)}
      </h2>
      <IconButton
        icon="chevronRight"
        label="Next month"
        variant="outlined"
        disabled={month >= currentMonth}
        onClick={() => {
          onChange(shiftMonth(month, 1));
        }}
      />
    </div>
  );
}

/**
 * Where a statement stands, in a few words: what is owed, that it was paid and when, or why
 * there is nothing to pay. The amount is the payout's once paid, else the client's total.
 */
export function Standing({ statement }: { readonly statement: StatementSummary }) {
  return (
    <span className="money-standing">
      <Money amount={statement.payout?.amount ?? statement.totals.clientTotal} />
      <StatusBadge status={standing(statement)} />
    </span>
  );
}

/** A client's statements as rows, each opening its statement. */
export function StatementRows({
  statements,
  label,
}: {
  readonly statements: readonly StatementSummary[];
  readonly label: string;
}) {
  return (
    <List label={label}>
      {statements.map((statement) => (
        <ListRow
          key={statement.month}
          title={monthTitle(statement.month)}
          to={statementPath(statement.clientId, statement.month)}
          subtitle={`${itemsText(statement.totals.lineCount)} on it`}
          trailing={<Standing statement={statement} />}
        />
      ))}
    </List>
  );
}

/**
 * What a line's amounts say, in a sentence. Each figure is the server's own: the sale price,
 * what was left to share after fees and shipping, and the seller's share of it. A return's
 * amounts are negative as sent.
 */
function lineSums(line: ConsignmentLine): string {
  if (isReturn(line)) {
    return `Takes back a sale that was paid out. What was shared changes by ${formatMoney(line.net)}, your share by ${formatMoney(line.sellerShare)}.`;
  }
  return `Sold for ${formatMoney(line.salePrice)}. ${formatMoney(line.net)} left to share after fees and shipping. You keep ${formatMoney(line.sellerShare)}.`;
}

/**
 * One line of a statement: the item, when and where it sold, what was left to share, and each
 * side's share. A line still from estimated fees says so and offers to type the payout its site
 * showed; a return's amounts are negative.
 */
export function StatementLine({
  line,
  year,
  color,
  onTypePayout,
  busy = false,
}: {
  readonly line: ConsignmentLine;
  /** The year the line's day is shown without. */
  readonly year: number | undefined;
  readonly color: ClientColorName;
  /** Opens the payout entry for the line's sale; undefined when the line takes none. */
  readonly onTypePayout?: (() => void) | undefined;
  readonly busy?: boolean;
}) {
  const name = lineName(line);
  const marks = lineMarks(line, year);
  const actions: ReactNode[] = [];
  if (onTypePayout !== undefined) {
    actions.push(
      <Button key="payout" icon="payout" onClick={onTypePayout} disabled={busy}>
        {`Type the payout ${marketplaceName(line.marketplace)} showed`}
      </Button>,
    );
  }
  if (line.saleId !== undefined) {
    actions.push(
      <ButtonLink key="sale" variant="tertiary" to={salePath(line.saleId)}>
        See the sale
      </ButtonLink>,
    );
  }
  return (
    <li className="money-line">
      <div className="money-line-head">
        <div>
          <p className="money-line-name">{name}</p>
          <div className="money-line-meta">
            {line.clientCode === undefined ? null : (
              <CodeChip code={line.clientCode} color={color} />
            )}
            <span>{lineOccurred(line, year)}</span>
          </div>
        </div>
        <span className="money-standing">
          <Money amount={line.clientShare} />
          <span className="money-note">{`Client's ${rateText(line.clientShareBasisPoints)}`}</span>
        </span>
      </div>
      <p className="money-note">{lineSums(line)}</p>
      {marks.length === 0 ? null : (
        <div className="money-line-marks">
          {marks.map((mark) => (
            <StatusBadge key={mark.label} status={mark} />
          ))}
        </div>
      )}
      {actions.length === 0 ? null : <div className="money-line-actions">{actions}</div>}
    </li>
  );
}

/** Whether a line of an open statement takes the payout its site showed. */
export function takesPayout(line: ConsignmentLine, statementOpen: boolean): boolean {
  return statementOpen && isEstimated(line) && !isReturn(line) && line.saleId !== undefined;
}
