// A scope's items where no other feature draws them: large photo cards, with a plain list for
// cross-checking a click away (the iPad's ScopeItemsView), in the server's order: what is still
// for sale, then what sold, then what was given back. Choosing one opens the item sheet.
import { useState } from 'react';

import { Button, ChoiceChips, Section, Stack } from '../../design/index.ts';
import { SaveStickersDialog } from '../items/StickerSaving.tsx';
import { useItems } from './api.ts';
import { ItemLines, ItemsBlock, type ItemsLayout } from './ItemLines.tsx';
import { isForSale, uncodedFirst, type ItemsFilter, type ItemSummary } from './items.ts';
import { ItemSheetHost } from './ItemSheet.tsx';
import { countOf } from './rules.ts';

const LAYOUTS: readonly { readonly value: ItemsLayout; readonly label: string }[] = [
  { value: 'wall', label: 'Photos' },
  { value: 'list', label: 'List' },
];

/**
 * How many items the list has, and "Save stickers" for the ones still for sale: what sold or went
 * back needs none. The items are read, never written.
 */
function ItemsBar({ items }: { readonly items: readonly ItemSummary[] }) {
  const [saving, setSaving] = useState(false);
  const forSale = items.filter(isForSale);
  if (items.length === 0) return null;
  return (
    <div className="clients-items-bar">
      <p className="clients-text ds-type-footnote ds-text-secondary">
        {countOf(items.length, 'item')}
      </p>
      {forSale.length === 0 ? null : (
        <Button
          icon="download"
          onClick={() => {
            setSaving(true);
          }}
        >
          Save stickers for what&apos;s for sale
        </Button>
      )}
      <SaveStickersDialog
        open={saving}
        items={forSale}
        onClose={() => {
          setSaving(false);
        }}
      />
    </div>
  );
}

export function ScopeItems({
  filter,
  label,
  emptyMessage,
}: {
  readonly filter: ItemsFilter;
  /** What the items are, for a screen reader: "Client 1's items". */
  readonly label: string;
  readonly emptyMessage?: string;
}) {
  const items = useItems(filter);
  const [layout, setLayout] = useState<ItemsLayout>('wall');
  return (
    <Section
      id="items"
      title="Items"
      action={
        <ChoiceChips
          label="Show items as"
          hideLabel
          options={LAYOUTS}
          value={layout}
          onChange={setLayout}
        />
      }
    >
      <ItemsBlock query={items}>
        {(list) => (
          <Stack gap="md">
            <ItemsBar items={list.items} />
            <ItemLines
              label={label}
              items={uncodedFirst(list.items)}
              layout={layout}
              isCutShort={list.isCutShort}
              {...(emptyMessage === undefined ? {} : { emptyMessage })}
            />
          </Stack>
        )}
      </ItemsBlock>
      <ItemSheetHost items={items.data?.items ?? []} ready={items.data !== undefined} />
    </Section>
  );
}
