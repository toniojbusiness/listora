// A scope's items where no other feature draws them: large photo cards, with a plain list for
// cross-checking a click away (the iPad's ScopeItemsView), in the server's order: what is still
// for sale, then what sold, then what was given back. Choosing one opens the item sheet.
import { useState } from 'react';

import { ChoiceChips, Section } from '../../design/index.ts';
import { useItems } from './api.ts';
import { ItemLines, ItemsBlock, type ItemsLayout } from './ItemLines.tsx';
import { uncodedFirst, type ItemsFilter } from './items.ts';
import { ItemSheetHost } from './ItemSheet.tsx';

const LAYOUTS: readonly { readonly value: ItemsLayout; readonly label: string }[] = [
  { value: 'wall', label: 'Photos' },
  { value: 'list', label: 'List' },
];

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
          <ItemLines
            label={label}
            items={uncodedFirst(list.items)}
            layout={layout}
            isCutShort={list.isCutShort}
            {...(emptyMessage === undefined ? {} : { emptyMessage })}
          />
        )}
      </ItemsBlock>
      <ItemSheetHost items={items.data?.items ?? []} ready={items.data !== undefined} />
    </Section>
  );
}
