// ============================================================================================
// THE PLACE FOR THE FRAME'S `saleSections` SLOT (coming: `WebFeature.saleSections`).
//
// A sale's page ends with the sections other features hand over for a sale, each given the
// sale's id: Money registers the split there. This is the one place the page draws them, below
// its own content.
//
// Until the slot lands in the frame, this file stands in for it with a read-only split of its
// own (`SaleSplit.tsx`), so a client's sale already shows each side's share. When the slot
// lands: draw every registered entry here, in the frame's order, and delete `SaleSplit.tsx`,
// so the split is drawn once, by Money. Nothing here imports from another feature's folder.
// ============================================================================================
import { SaleSplitSection } from './SaleSplit.tsx';
import { hasClientItem, type Sale } from './words.ts';

export function SaleSections({ sale }: { readonly sale: Sale }) {
  // The stand-in: only a sale with a client's item has a split to show.
  return hasClientItem(sale) ? <SaleSplitSection sale={sale} /> : null;
}
