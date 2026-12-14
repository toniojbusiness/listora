import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { Button } from './Button.tsx';
import {
  CheckRow,
  DataTable,
  Fact,
  Facts,
  List,
  ListRow,
  Money,
  ProgressBar,
  Thumbnail,
  type TableColumn,
} from './data.tsx';

const usd = (amountCents: number) => ({ amountCents, currency: 'USD' }) as const;

describe('Money', () => {
  it('writes the API’s whole cents out', () => {
    render(
      <>
        <Money amount={usd(4800)} />
        <Money amount={usd(-547)} size="price" tone="brand" />
      </>,
    );
    expect(screen.getByText('$48.00').className).toBe('ds-money ds-money-row');
    expect(screen.getByText('-$5.47').className).toBe('ds-money ds-money-price ds-money-brand');
  });
});

describe('Facts', () => {
  it('is a list of labels and their values', () => {
    const { container } = render(
      <Facts layout="split">
        <Fact label="Sale price">
          <Money amount={usd(15200)} />
        </Fact>
        <Fact label="Transaction fee" note="Estimated">
          <Money amount={usd(-547)} />
        </Fact>
        <Fact label="Payout (estimated)" rule>
          <Money amount={usd(14653)} />
        </Fact>
      </Facts>,
    );
    expect(container.querySelector('dl')?.className).toBe('ds-facts ds-facts-split');
    const terms = [...container.querySelectorAll('dt')].map((term) => term.textContent);
    expect(terms).toEqual(['Sale price', 'Transaction fee', 'Payout (estimated)']);
    const values = [...container.querySelectorAll('dd')].map((value) => value.textContent);
    expect(values).toEqual(['$152.00', '-$5.47Estimated', '$146.53']);
    expect(container.querySelectorAll('.ds-fact-rule')).toHaveLength(1);
  });
});

describe('DataTable', () => {
  interface Line {
    readonly code: string;
    readonly title: string;
    readonly net: number;
  }
  const lines: Line[] = [
    { code: 'JR001', title: 'Blue denim jacket', net: 3840 },
    { code: 'JR002', title: 'Striped top', net: 2240 },
  ];
  const columns: TableColumn<Line>[] = [
    { id: 'code', header: 'Code', cell: (line) => line.code, rowHeader: true, sortable: true },
    { id: 'title', header: 'Item', cell: (line) => line.title },
    {
      id: 'net',
      header: 'Her share',
      align: 'end',
      sortable: true,
      cell: (line) => <Money amount={usd(line.net)} />,
    },
  ];

  it('is a table a screen reader can read across and down', () => {
    render(
      <DataTable
        caption="Statement for Client 1"
        columns={columns}
        rows={lines}
        rowKey={(line) => line.code}
        totals={{ net: <Money amount={usd(6080)} /> }}
        totalsLabel="Total"
      />,
    );
    const table = screen.getByRole('table', { name: 'Statement for Client 1' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Code', 'Item', 'Her share']);
    // Each row is named by its code; the totals row by its label.
    expect(
      within(table)
        .getAllByRole('rowheader')
        .map((cell) => cell.textContent),
    ).toEqual(['JR001', 'JR002', 'Total']);
    expect(within(table).getByText('$60.80')).toBeDefined();
    // The table draws the rows in the order given: it never sorts by itself.
    expect(
      within(table)
        .getAllByRole('row')
        .map((row) => row.textContent),
    ).toEqual([
      'CodeItemHer share',
      'JR001Blue denim jacket$38.40',
      'JR002Striped top$22.40',
      'Total$60.80',
    ]);
  });

  it('scrolls inside itself, and the keyboard can reach it', () => {
    render(
      <DataTable caption="Codes" columns={columns} rows={lines} rowKey={(line) => line.code} />,
    );
    const region = screen.getByRole('region', { name: 'Codes' });
    expect(region.getAttribute('tabindex')).toBe('0');
    expect(region.querySelector('tfoot')).toBeNull();
  });

  it('asks the caller for a column’s order, and says which way it is sorted', async () => {
    const onSort = vi.fn();
    render(
      <DataTable
        caption="Codes"
        columns={columns}
        rows={lines}
        rowKey={(line) => line.code}
        sort={{ column: 'net', direction: 'descending' }}
        onSort={onSort}
      />,
    );
    const headers = screen.getAllByRole('columnheader');
    expect(headers.map((header) => header.getAttribute('aria-sort'))).toEqual([
      'none',
      null,
      'descending',
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'Code' }));
    expect(onSort).toHaveBeenCalledWith('code');
    expect(screen.queryByRole('button', { name: 'Item' })).toBeNull();
  });
});

describe('List', () => {
  it('is a list whose rows go where their titles say', async () => {
    const onUndo = vi.fn();
    render(
      <MemoryRouter>
        <List label="Client 1’s items">
          <ListRow
            title="Madewell Blue Denim Trucker Jacket Size M"
            to="/items/i1"
            leading={<Thumbnail src={undefined} />}
            above={<span>JR001</span>}
            subtitle="Listed on Depop"
            trailing={<Button onClick={onUndo}>Undo</Button>}
          />
          <ListRow title="Not a link" />
        </List>
      </MemoryRouter>,
    );
    const list = screen.getByRole('list', { name: 'Client 1’s items' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(2);
    const link = within(list).getByRole('link', {
      name: 'Madewell Blue Denim Trucker Jacket Size M',
    });
    expect(link.getAttribute('href')).toBe('/items/i1');
    expect(within(list).getAllByRole('link')).toHaveLength(1);
    expect(within(list).getByText('Listed on Depop')).toBeDefined();
    // A button at the row's end is its own control.
    await userEvent.click(within(list).getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });
});

describe('Thumbnail', () => {
  it('is decoration, lazy, and falls back to a quiet mark with no photo or a broken one', () => {
    const { container, rerender } = render(<Thumbnail src="https://photos.listora.test/a.jpg" />);
    const image = container.querySelector('img');
    expect(image?.getAttribute('alt')).toBe('');
    expect(image?.getAttribute('loading')).toBe('lazy');
    expect(container.querySelector('.ds-thumbnail')?.getAttribute('aria-hidden')).toBe('true');
    if (image !== null) fireEvent.error(image);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
    // Another photo is tried again.
    rerender(<Thumbnail src="https://photos.listora.test/b.jpg" />);
    expect(container.querySelector('img')).not.toBeNull();
    rerender(<Thumbnail src={undefined} size="small" />);
    expect(container.querySelector('img')).toBeNull();
  });
});

describe('CheckRow', () => {
  function ToSort({ onUndo }: { readonly onUndo: () => void }) {
    const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set(['tee']));
    const tick = (id: string) => (checked: boolean) => {
      const next = new Set(ticked);
      if (checked) next.add(id);
      else next.delete(id);
      setTicked(next);
    };
    return (
      <List label="Items to sort">
        <CheckRow
          title="Madewell Mint Green Pocket Tee Size S"
          checked={ticked.has('tee')}
          onChange={tick('tee')}
          leading={<Thumbnail src={undefined} />}
          trailing={<Money amount={usd(1600)} />}
        />
        <CheckRow
          title="Uniqlo Khaki Wide Leg Trousers Size 28"
          checked={ticked.has('trousers')}
          onChange={tick('trousers')}
          subtitle="Ready to list"
          trailing={<Button onClick={onUndo}>Undo</Button>}
        />
        <CheckRow title="Already moved" checked={false} onChange={tick('moved')} disabled />
      </List>
    );
  }

  it('is a row of a list whose tick box is named by its title', () => {
    render(<ToSort onUndo={vi.fn()} />);
    const list = screen.getByRole('list', { name: 'Items to sort' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    const boxes = within(list).getAllByRole<HTMLInputElement>('checkbox');
    expect(boxes.map((box) => box.checked)).toEqual([true, false, false]);
    // Named by the title alone: the price and the status are read as the row's own text.
    expect(
      within(list).getByRole('checkbox', { name: 'Madewell Mint Green Pocket Tee Size S' }),
    ).toBe(boxes[0]);
    expect(within(list).getByText('$16.00')).toBeDefined();
    expect(within(list).getByText('Ready to list')).toBeDefined();
  });

  it('is ticked and unticked by a click or the keyboard, and tells the caller', async () => {
    render(<ToSort onUndo={vi.fn()} />);
    const tee = screen.getByRole<HTMLInputElement>('checkbox', {
      name: 'Madewell Mint Green Pocket Tee Size S',
    });
    const trousers = screen.getByRole<HTMLInputElement>('checkbox', {
      name: 'Uniqlo Khaki Wide Leg Trousers Size 28',
    });
    await userEvent.click(trousers);
    expect(trousers.checked).toBe(true);
    expect(trousers.closest('li')?.hasAttribute('data-checked')).toBe(true);
    tee.focus();
    await userEvent.keyboard(' ');
    expect(tee.checked).toBe(false);
    expect(tee.closest('li')?.hasAttribute('data-checked')).toBe(false);
  });

  it('leaves a button at its end its own click, and a disabled row alone', async () => {
    const onUndo = vi.fn();
    render(<ToSort onUndo={onUndo} />);
    const trousers = screen.getByRole<HTMLInputElement>('checkbox', {
      name: 'Uniqlo Khaki Wide Leg Trousers Size 28',
    });
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledTimes(1);
    expect(trousers.checked).toBe(false);
    const moved = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Already moved' });
    await userEvent.click(moved);
    expect(moved.checked).toBe(false);
  });
});

describe('ProgressBar', () => {
  const bar = (): HTMLElement => screen.getByRole('progressbar');
  const filled = (): string => bar().style.getPropertyValue('--ds-progress');

  it('draws a value of a total, and says both to a screen reader', () => {
    render(<ProgressBar value={3} total={8} label="3 of 8 items sold" />);
    expect(screen.getByRole('progressbar', { name: '3 of 8 items sold' })).toBe(bar());
    expect([
      bar().getAttribute('aria-valuemin'),
      bar().getAttribute('aria-valuenow'),
      bar().getAttribute('aria-valuemax'),
    ]).toEqual(['0', '3', '8']);
    expect(filled()).toBe('37.5%');
    expect(bar().getAttribute('data-tone')).toBe('brand');
  });

  it('is full past the total, empty below nothing, and empty for a total of nothing', () => {
    const { rerender } = render(<ProgressBar value={12} total={8} label="Sold" tone="success" />);
    expect(filled()).toBe('100%');
    expect(bar().getAttribute('aria-valuenow')).toBe('8');
    expect(bar().getAttribute('data-tone')).toBe('success');
    rerender(<ProgressBar value={-2} total={8} label="Sold" />);
    expect(filled()).toBe('0%');
    expect(bar().getAttribute('aria-valuenow')).toBe('0');
    rerender(<ProgressBar value={3} total={0} label="Sold" />);
    expect(filled()).toBe('0%');
    expect(bar().getAttribute('aria-valuemax')).toBe('0');
  });
});
