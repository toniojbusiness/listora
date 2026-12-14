import { useId, useState, type CSSProperties, type ReactNode } from 'react';
import { Link } from 'react-router';

import { Icon, type IconName } from '../icons.tsx';
import { formatMoney, type MoneyAmount } from '../money.ts';
import './data.css';

export interface MoneyProps {
  /** The amount as the API sends it: whole cents and a currency. */
  readonly amount: MoneyAmount;
  /**
   * `row` is an amount in a row or a table, digits lined up (the default); `price` a price on a
   * card, in the display font; `priceLarge` the headline price of an item, a sale, or a day;
   * `inherit` takes the text around it.
   */
  readonly size?: 'row' | 'price' | 'priceLarge' | 'inherit';
  /** `brand` for the figure a page is about; `secondary` for one that is quieter than its row. */
  readonly tone?: 'primary' | 'brand' | 'secondary';
}

const MONEY_SIZE = {
  row: 'ds-money-row',
  price: 'ds-money-price',
  priceLarge: 'ds-money-price-large',
  inherit: '',
} as const;
const MONEY_TONE = {
  primary: '',
  brand: 'ds-money-brand',
  secondary: 'ds-money-secondary',
} as const;

/**
 * A money figure, written out from the API's whole cents: `$48.00`, `-$5.47`. It only writes
 * the amount; a sum, a split, or a share is the server's and arrives as its own amount.
 */
export function Money({ amount, size = 'row', tone = 'primary' }: MoneyProps) {
  return (
    <span className={['ds-money', MONEY_SIZE[size], MONEY_TONE[tone]].filter(Boolean).join(' ')}>
      {formatMoney(amount)}
    </span>
  );
}

export interface FactsProps {
  /**
   * `inline` puts each value right after its label, as a client's details (the default);
   * `split` puts the label at the start and the value at the end, as a sale's fees and payout.
   */
  readonly layout?: 'inline' | 'split';
  readonly children: ReactNode;
}

/** A list of labeled facts. Its children are `Fact`s. */
export function Facts({ layout = 'inline', children }: FactsProps) {
  return <dl className={`ds-facts ds-facts-${layout}`}>{children}</dl>;
}

export interface FactProps {
  readonly label: string;
  /** The value: words, a `Money`, a `StatusBadge`. */
  readonly children: ReactNode;
  readonly icon?: IconName;
  /** A quiet word under the value: "Estimated". */
  readonly note?: string;
  /** Draws a rule above this fact: the total under what it adds up. */
  readonly rule?: boolean;
}

/** One labeled fact of a `Facts` list. */
export function Fact({ label, children, icon, note, rule = false }: FactProps) {
  return (
    <div className={rule ? 'ds-fact ds-fact-rule' : 'ds-fact'}>
      <dt className="ds-fact-label">
        {icon === undefined ? null : <Icon name={icon} size={18} />}
        <span>{label}</span>
      </dt>
      <dd className="ds-fact-value">
        {children}
        {note === undefined ? null : <span className="ds-fact-note">{note}</span>}
      </dd>
    </div>
  );
}

export interface TableColumn<Row> {
  /** Unique among the table's columns; what `sort` and `totals` name. */
  readonly id: string;
  /** The column's heading. */
  readonly header: string;
  /** What the column shows for a row. */
  readonly cell: (row: Row) => ReactNode;
  /** `end` for amounts and counts: they line up at the column's end, digits level. */
  readonly align?: 'start' | 'end';
  /** The column that names its row (a title, a code): its cells are the row's headings. */
  readonly rowHeader?: boolean;
  /** The heading is a button that asks for this column's order (`onSort`). */
  readonly sortable?: boolean;
}

export interface TableSort {
  readonly column: string;
  readonly direction: 'ascending' | 'descending';
}

export interface DataTableProps<Row> {
  /** What the table is, for a screen reader and for the scrolling region's name. */
  readonly caption: string;
  readonly columns: readonly TableColumn<Row>[];
  readonly rows: readonly Row[];
  readonly rowKey: (row: Row) => string;
  /** The order the rows are in, which the caller (or the server) put them in. */
  readonly sort?: TableSort | undefined;
  /** A sortable heading was pressed. The caller reorders: the table never sorts by itself. */
  readonly onSort?: (column: string) => void;
  /** One last row of totals, by column id, as the server sent them. */
  readonly totals?: Readonly<Record<string, ReactNode>>;
  /** The totals row's heading, in its first column: "Total". */
  readonly totalsLabel?: string;
}

/**
 * A table of rows and columns, for what is read across as well as down: a statement's lines,
 * the sales of a year, the codes of a client. A table wider than its page scrolls inside itself,
 * and the keyboard can reach it to scroll. It draws the rows in the order given.
 */
export function DataTable<Row>({
  caption,
  columns,
  rows,
  rowKey,
  sort,
  onSort,
  totals,
  totalsLabel,
}: DataTableProps<Row>) {
  const alignClass = (column: TableColumn<Row>): string | undefined =>
    column.align === 'end' ? 'ds-table-end' : undefined;
  return (
    <div className="ds-table-scroll" role="region" aria-label={caption} tabIndex={0}>
      <table className="ds-table">
        <caption className="ds-visually-hidden">{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => {
              const sorted = sort?.column === column.id ? sort.direction : undefined;
              return (
                <th
                  key={column.id}
                  scope="col"
                  className={alignClass(column)}
                  aria-sort={column.sortable === true ? (sorted ?? 'none') : undefined}
                >
                  {column.sortable === true ? (
                    <button
                      type="button"
                      className="ds-table-sort"
                      onClick={() => {
                        onSort?.(column.id);
                      }}
                    >
                      <span>{column.header}</span>
                      <Icon
                        name={
                          sorted === undefined
                            ? 'sort'
                            : sorted === 'ascending'
                              ? 'sortAscending'
                              : 'sortDescending'
                        }
                        size={14}
                      />
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={rowKey(row)}>
              {columns.map((column) =>
                column.rowHeader === true ? (
                  <th key={column.id} scope="row" className={alignClass(column)}>
                    {column.cell(row)}
                  </th>
                ) : (
                  <td key={column.id} className={alignClass(column)}>
                    {column.cell(row)}
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
        {totals === undefined ? null : (
          <tfoot>
            <tr>
              {columns.map((column, index) =>
                index === 0 ? (
                  <th key={column.id} scope="row" className={alignClass(column)}>
                    {totals[column.id] ?? totalsLabel}
                  </th>
                ) : (
                  <td key={column.id} className={alignClass(column)}>
                    {totals[column.id]}
                  </td>
                ),
              )}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/** A small square photo for a row; a quiet mark stands in when there is none or it fails. */
export function Thumbnail({
  src,
  size = 'row',
}: {
  /** The photo's address; undefined until the item has one. */
  readonly src: string | undefined;
  /** `row` is 72 pixels, a list row's photo; `small` 44, for a dense row or a table. */
  readonly size?: 'row' | 'small';
}) {
  const [failed, setFailed] = useState<string | undefined>(undefined);
  return (
    <span className={`ds-thumbnail ds-thumbnail-${size}`} aria-hidden="true">
      {src === undefined || failed === src ? (
        <Icon name="noPhoto" size={size === 'row' ? 24 : 18} />
      ) : (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => {
            setFailed(src);
          }}
        />
      )}
    </span>
  );
}

/** A ruled list of rows. Its children are `ListRow`s; `label` names it for a screen reader. */
export function List({
  label,
  children,
}: {
  readonly label?: string;
  readonly children: ReactNode;
}) {
  return (
    <ul className="ds-list" aria-label={label}>
      {children}
    </ul>
  );
}

export interface ListRowProps {
  /** The row's main line. With `to` it is the link, and the whole row opens it. */
  readonly title: string;
  /** Where the row goes: a path of the app. */
  readonly to?: string;
  /** What stands before the words: a `Thumbnail`, a `ClientMark`. */
  readonly leading?: ReactNode;
  /** A line above the title: an item's `CodeChip`. */
  readonly above?: ReactNode;
  /** A quieter line under the title. */
  readonly subtitle?: ReactNode;
  /** What ends the row: a `Money` over a `StatusBadge`, a count, a button. */
  readonly trailing?: ReactNode;
}

/**
 * One row of a `List`: a photo or mark, a title with a line above and under it, and what ends
 * the row. A row with `to` is one link, named by its title; a button in `trailing` still works.
 */
export function ListRow({ title, to, leading, above, subtitle, trailing }: ListRowProps) {
  return (
    <li className={to === undefined ? 'ds-list-row' : 'ds-list-row ds-list-row-link'}>
      {leading}
      <div className="ds-list-row-body">
        {above === undefined ? null : <div className="ds-list-row-above">{above}</div>}
        {to === undefined ? (
          <span className="ds-list-row-title">{title}</span>
        ) : (
          <Link className="ds-list-row-title" to={to}>
            {title}
          </Link>
        )}
        {subtitle === undefined ? null : <div className="ds-list-row-subtitle">{subtitle}</div>}
      </div>
      {trailing === undefined ? null : <div className="ds-list-row-trailing">{trailing}</div>}
    </li>
  );
}

export interface CheckRowProps {
  /** The row's main line, which also names its tick box. */
  readonly title: string;
  readonly checked: boolean;
  /** The row was ticked or unticked. The caller keeps which rows are. */
  readonly onChange: (checked: boolean) => void;
  /** What stands before the words: a `Thumbnail`. */
  readonly leading?: ReactNode;
  /** A line above the title: an item's `CodeChip`. */
  readonly above?: ReactNode;
  /** A quieter line under the title. */
  readonly subtitle?: ReactNode;
  /** What ends the row: a `Money` over a `StatusBadge`. A button there keeps its own click. */
  readonly trailing?: ReactNode;
  readonly disabled?: boolean;
}

/**
 * A row of a `List` that can be ticked: a round tick box, a photo, a title, and what ends the
 * row, for choosing several of many (the items to move to a client). The whole row is the tick
 * box's target, and the tick box is named by the row's title.
 */
export function CheckRow({
  title,
  checked,
  onChange,
  leading,
  above,
  subtitle,
  trailing,
  disabled = false,
}: CheckRowProps) {
  const titleId = useId();
  return (
    <li className="ds-list-row ds-check-row" data-checked={checked ? '' : undefined}>
      <label className="ds-check-row-target">
        <input
          type="checkbox"
          className="ds-check-row-input"
          checked={checked}
          disabled={disabled}
          aria-labelledby={titleId}
          onChange={(event) => {
            onChange(event.target.checked);
          }}
        />
        <span className="ds-check-row-tick" aria-hidden="true">
          <Icon name="check" size={16} />
        </span>
      </label>
      {leading}
      <div className="ds-list-row-body">
        {above === undefined ? null : <div className="ds-list-row-above">{above}</div>}
        <span className="ds-list-row-title" id={titleId}>
          {title}
        </span>
        {subtitle === undefined ? null : <div className="ds-list-row-subtitle">{subtitle}</div>}
      </div>
      {trailing === undefined ? null : <div className="ds-list-row-trailing">{trailing}</div>}
    </li>
  );
}

export interface ProgressBarProps {
  /** How much is done, of `total`. Both are counts or amounts the server sent. */
  readonly value: number;
  readonly total: number;
  /** What the bar measures, in words, for a screen reader: "3 of 10 items sold". */
  readonly label: string;
  /** The filled part's tone: the brand's clay (the default), or `success` once it is confirmed. */
  readonly tone?: 'brand' | 'success' | 'info' | 'warning';
}

/**
 * How far something has come, as a filled part of a bar: a value of a total. It only draws the
 * two numbers it is given; the words beside it say them. A value past the total fills the bar,
 * and a total of nothing leaves it empty.
 */
export function ProgressBar({ value, total, label, tone = 'brand' }: ProgressBarProps) {
  const filled = total > 0 ? Math.min(Math.max(value / total, 0), 1) : 0;
  const share = { '--ds-progress': `${String(Math.round(filled * 1000) / 10)}%` } as CSSProperties;
  return (
    <div
      className="ds-progress"
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={Math.max(total, 0)}
      aria-valuenow={Math.min(Math.max(value, 0), Math.max(total, 0))}
      data-tone={tone}
      style={share}
    >
      <div className="ds-progress-fill" />
    </div>
  );
}
