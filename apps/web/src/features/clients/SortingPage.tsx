// "To sort": the items that are no one's yet, which is every item from before clients existed
// and any made since without an owner. She ticks the ones that belong together and moves them
// to their client or to My own; each then takes the client's next code or the code already
// written down (the iPad's SortingView).
import { useState } from 'react';

import {
  Banner,
  Button,
  Card,
  ClientMark,
  Money,
  Page,
  Row,
  Stack,
  StatusBadge,
  Thumbnail,
  toast,
} from '../../design/index.ts';
import { MAX_ITEMS, useItems } from './api.ts';
import { ItemCodesDialog } from './ItemCodesDialog.tsx';
import { ItemsBlock } from './ItemLines.tsx';
import {
  displayTitle,
  statusDisplay,
  thumbnailUrl,
  type Client,
  type ItemSummary,
} from './items.ts';
import {
  itemsNeedingCode,
  MoveItemsDialog,
  moveSummary,
  type MoveOutcome,
} from './MoveItemsDialog.tsx';
import { countOf } from './rules.ts';

import './clients.css';

function TickRow({
  item,
  ticked,
  onToggle,
}: {
  readonly item: ItemSummary;
  readonly ticked: boolean;
  readonly onToggle: () => void;
}) {
  return (
    <li>
      <label className="clients-tick">
        <input
          type="checkbox"
          className="clients-tick-input"
          checked={ticked}
          onChange={onToggle}
        />
        <Thumbnail src={thumbnailUrl(item)} />
        <span className="clients-tick-title">{displayTitle(item)}</span>
        <span className="clients-tick-end">
          {item.listPrice === undefined ? null : <Money amount={item.listPrice} />}
          <StatusBadge variant="inline" status={statusDisplay(item)} />
        </span>
      </label>
    </li>
  );
}

export function SortingPage() {
  const list = useItems({ kind: 'unsorted' });
  const items = list.data?.items ?? [];
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [move, setMove] = useState<{ readonly round: number; readonly open: boolean }>({
    round: 0,
    open: false,
  });
  const [codes, setCodes] = useState<
    | {
        readonly round: number;
        readonly open: boolean;
        readonly items: readonly ItemSummary[];
        readonly client: Client;
      }
    | undefined
  >(undefined);

  // The ticked items, in the list's order; a tick of an item no longer in the list is dropped.
  const chosen = items.filter((item) => ticked.has(item.id));
  const allTicked = items.length > 0 && chosen.length === items.length;

  const toggle = (item: ItemSummary): void => {
    setTicked((before) => {
      const next = new Set(before);
      if (!next.delete(item.id)) next.add(item.id);
      return next;
    });
  };

  /** The items left the list. Those that went to a client without a code get their codes next. */
  const moved = (outcome: MoveOutcome): void => {
    setTicked(new Set());
    setMove((before) => ({ ...before, open: false }));
    toast(moveSummary(outcome));
    const waiting = itemsNeedingCode(outcome);
    const { client } = outcome;
    if (client !== undefined && waiting.length > 0) {
      setCodes((before) => ({
        round: (before?.round ?? 0) + 1,
        open: true,
        items: waiting,
        client,
      }));
    }
  };

  return (
    <Page
      title="To sort"
      subtitle="These items are no one's yet. Tick the ones that belong together, then move them to their client or to My own."
      lead={<ClientMark color={null} icon="toSort" size="large" />}
    >
      <ItemsBlock query={list}>
        {(read) =>
          read.items.length === 0 ? (
            <Banner tone="success" title="Everything is sorted">
              Every item is a client&apos;s or your own.
            </Banner>
          ) : (
            <Stack gap="md">
              <Row justify="between">
                <p className="clients-text ds-type-emphasis ds-text-secondary" role="status">
                  {chosen.length === 0
                    ? `${String(read.items.length)} to sort`
                    : `${String(chosen.length)} selected`}
                </p>
                <Row>
                  <Button
                    variant="tertiary"
                    onClick={() => {
                      setTicked(allTicked ? new Set() : new Set(read.items.map((item) => item.id)));
                    }}
                  >
                    {allTicked ? 'Clear' : 'Select all'}
                  </Button>
                  <Button
                    variant="primary"
                    disabled={chosen.length === 0}
                    onClick={() => {
                      setMove((before) => ({ round: before.round + 1, open: true }));
                    }}
                  >
                    {chosen.length === 0 ? 'Move' : `Move ${countOf(chosen.length, 'item')}`}
                  </Button>
                </Row>
              </Row>
              <Card>
                <ul className="clients-ticks" aria-label="Items to sort">
                  {read.items.map((item) => (
                    <TickRow
                      key={item.id}
                      item={item}
                      ticked={ticked.has(item.id)}
                      onToggle={() => {
                        toggle(item);
                      }}
                    />
                  ))}
                </ul>
              </Card>
              {read.isCutShort ? (
                <p className="clients-text ds-type-footnote ds-text-secondary">
                  Showing the first {MAX_ITEMS} items. Sort these to see the rest.
                </p>
              ) : null}
            </Stack>
          )
        }
      </ItemsBlock>
      <MoveItemsDialog
        key={move.round}
        open={move.open}
        items={chosen}
        onClose={() => {
          setMove((before) => ({ ...before, open: false }));
        }}
        onMoved={moved}
      />
      {codes === undefined ? null : (
        <ItemCodesDialog
          key={codes.round}
          open={codes.open}
          items={codes.items}
          client={codes.client}
          onClose={() => {
            setCodes((before) => (before === undefined ? before : { ...before, open: false }));
          }}
        />
      )}
    </Page>
  );
}
