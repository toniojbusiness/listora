// One item, opened from a clients list: whose it is, its code to change, moving it to another
// client or to the seller's own, and the item's own page (the iPad's ItemSheet).
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';

import {
  BrightTag,
  Button,
  ButtonLink,
  Dialog,
  formatMoney,
  Row,
  Section,
  Stack,
  Thumbnail,
} from '../../design/index.ts';
import { useDirectory } from './api.ts';
import { ItemCodeField } from './ItemCodeField.tsx';
import { ItemCodeTag } from './ItemLines.tsx';
import {
  clientHeading,
  displayTitle,
  isSold,
  statusLabel,
  thumbnailUrl,
  type ItemSummary,
} from './items.ts';
import { MoveItemsDialog } from './MoveItemsDialog.tsx';
import { itemPagePath } from './sections.ts';

import './clients.css';

/** The search parameter that names the item whose sheet is open. */
export const ITEM_PARAM = 'item';

function ownerWords(item: ItemSummary): string {
  if (item.ownership === 'client') {
    return item.client === undefined ? 'A client' : clientHeading(item.client);
  }
  return item.ownership === 'own' ? 'My own' : 'To sort';
}

function ItemSheet({
  item,
  open,
  onClose,
}: {
  readonly item: ItemSummary;
  readonly open: boolean;
  readonly onClose: () => void;
}) {
  const directory = useDirectory();
  // The item as the server last answered it: a move or a new code shows at once.
  const [current, setCurrent] = useState(item);
  const [moving, setMoving] = useState(false);
  const [moveRound, setMoveRound] = useState(0);
  const client = directory.client(current.client?.id);
  const itemPage = itemPagePath(current.id);

  return (
    <>
      <Dialog
        open={open && !moving}
        onClose={onClose}
        title={current.clientCode ?? 'Item'}
        actions={
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        }
      >
        <Stack gap="lg">
          <div className="clients-item-head">
            <Thumbnail src={thumbnailUrl(current)} />
            <div className="clients-item-head-words">
              <p className="clients-item-head-title ds-type-title3">{displayTitle(current)}</p>
              <Row gap="xs">
                <ItemCodeTag item={current} />
                {current.listPrice === undefined ? null : (
                  <BrightTag ink>{formatMoney(current.listPrice)}</BrightTag>
                )}
                {isSold(current) ? (
                  <BrightTag tone="success">{statusLabel(current)}</BrightTag>
                ) : (
                  <BrightTag>{statusLabel(current)}</BrightTag>
                )}
              </Row>
            </div>
          </div>
          {client === undefined || current.ownership !== 'client' ? null : (
            <Section title="Code">
              <ItemCodeField
                key={client.id}
                item={current}
                client={client}
                onSaved={(code) => {
                  setCurrent((before) => ({ ...before, clientCode: code }));
                }}
              />
            </Section>
          )}
          <Section title="Belongs to">
            <Stack gap="sm">
              <p className="ds-type-headline">{ownerWords(current)}</p>
              <div>
                <Button
                  onClick={() => {
                    setMoveRound((round) => round + 1);
                    setMoving(true);
                  }}
                >
                  Move to another client or My own
                </Button>
              </div>
            </Stack>
          </Section>
          {itemPage === undefined ? null : (
            <div>
              <ButtonLink to={itemPage} variant="tertiary" icon="tag">
                Open item
              </ButtonLink>
            </div>
          )}
        </Stack>
      </Dialog>
      <MoveItemsDialog
        key={moveRound}
        open={open && moving}
        items={[current]}
        onClose={() => {
          setMoving(false);
        }}
        onMoved={(outcome) => {
          const latest = outcome.moved[0];
          if (latest !== undefined) setCurrent(latest);
          setMoving(false);
        }}
      />
    </>
  );
}

/**
 * The item sheet of a page: open while the address names an item (`?item=<id>`), which is what
 * a row or a card of the page links to. The item is one of the page's own; once open, the sheet
 * keeps it even when a move takes it off the page behind. An address that names an item the
 * page does not have is put right.
 */
export function ItemSheetHost({
  items,
  ready,
}: {
  /** Every item the page lists. */
  readonly items: readonly ItemSummary[];
  /** The page's lists were read, so an item that is not among them is not on this page. */
  readonly ready: boolean;
}) {
  const [params, setParams] = useSearchParams();
  const id = params.get(ITEM_PARAM);
  // The sheet stays on the page, closed, between two items, so the browser closes it as a
  // dialog and the keyboard goes back to the row that opened it.
  const [sheet, setSheet] = useState<
    { readonly item: ItemSummary; readonly round: number; readonly open: boolean } | undefined
  >(undefined);
  const found = id === null ? undefined : items.find((item) => item.id === id);
  const isOpen = sheet?.open === true && sheet.item.id === id;
  const unknown = id !== null && ready && found === undefined && !isOpen;

  useEffect(() => {
    if (id === null) {
      setSheet((before) => (before?.open === true ? { ...before, open: false } : before));
    } else if (found !== undefined) {
      setSheet((before) =>
        before?.open === true && before.item.id === id
          ? before
          : { item: found, round: (before?.round ?? 0) + 1, open: true },
      );
    }
  }, [id, found]);

  const close = useCallback((): void => {
    setParams(
      (before) => {
        const next = new URLSearchParams(before);
        next.delete(ITEM_PARAM);
        return next;
      },
      { replace: true },
    );
  }, [setParams]);
  useEffect(() => {
    if (unknown) close();
  }, [unknown, close]);

  return sheet === undefined ? null : (
    <ItemSheet key={sheet.round} item={sheet.item} open={isOpen} onClose={close} />
  );
}
