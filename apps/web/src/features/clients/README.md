# The clients feature

The web's rendering of the iPad's Clients screens ([docs/features/clients.md](../../../../../docs/features/clients.md),
"The screens"): the same words, the same order, the same rules, read from the same API.

| Address                    | Screen                                                                                    | File               |
| -------------------------- | ----------------------------------------------------------------------------------------- | ------------------ |
| `/clients`                 | Everyone: each client's items, for sale then sold, then My own; Add client; other cards   | `EveryonePage.tsx` |
| `/clients/:clientId`       | A client's page: their details, Edit client, Check codes, their items, the other sections | `ClientPage.tsx`   |
| `/clients/:clientId/codes` | Check codes: the client's items by code, sold or not, the ones without a code first       | `ClientPage.tsx`   |
| `/clients/my-own`          | My own: the seller's own items                                                            | `MyOwnPage.tsx`    |
| `/clients/to-sort`         | To sort: tick the items that belong together and move them                                | `SortingPage.tsx`  |
| `?item=<id>` on any of the | The item sheet over the page: its code to type, whose it is, Move to another client or My | `ItemSheet.tsx`    |
| pages that list items      | own, and Open item when a feature has an item page (`/items/:itemId`)                     |                    |

Adding and editing a client is `ClientEditor.tsx`; where items go is `MoveItemsDialog.tsx`; the
codes typed after a move are `ItemCodesDialog.tsx` and `ItemCodeField.tsx`. Edit client also
sets the client's next code, in a call of its own (`setClientNextCode`), and the client's page
shows the server's sentence when codes in use were passed over (`nextCodeNote`).

## Rules it keeps

- **The server sorts and counts.** Lists are read whole, a page of 100 at a time up to 2,000
  items (`api.ts`), in the order the server sends them: what is still for sale, then what sold
  with the newest sale first, then what was given back
  ([clients.md](../../../../../docs/features/clients.md#the-order-of-a-page)). Everyone only
  cuts the clients' one list into groups. A client's page brings the ones for sale that still
  wait for a code to the top (`uncodedFirst` in `items.ts`); Check codes alone lines the items
  up by code itself, sold or not (`byCode`).
- **A sold item says what it sold for and when.** Its card and row show the sale's price in
  place of the list price and "Sold Dec 7", from `ItemSummary.sale`; with no sale recorded it
  is "Sold" at its list price.
- **No money is added and no day is counted.** A price is written out from the API's cents. The
  one sum is the item count beside Everyone's heading, from the counts the API sends.
- **Checks under the fields are the server's rules**, repeated so she reads what is wrong where
  it is wrong (`rules.ts`, after `apps/api/src/clients/letters.ts`). The server has the last
  word: letters or a code it says are taken show as its own sentence.
- **A change reads everything again** (`useChanged`), the clients first, so every list, count,
  and section on the page follows, whoever drew it.
- **Other features plug in through `sections.ts`** (the frame's `useFeatures`): a client's page draws every feature's
  `clientSections`, and a section with the id `items` or `inventory` takes the place of this
  feature's own Items section. Everyone draws every feature's `everyoneSections`.
- **An item's status label** is this feature's own table (`statusLabel`), the iPad's words: the
  API sends an item's status as a value, not as words.

## Tests

- `rules.test.ts`, `items.test.ts`: the checks, the codes, the order, the groups, what a sold
  item says.
- `clients.test.tsx`: every screen over an in-memory clients API that behaves as the server does
  (`testing/fake-server.ts`).
- `apps/web/e2e/clients.spec.ts`: in Chromium and WebKit against the local stack, under the
  deployed site's headers: adding a client and the letters warning, the color, deleting, To sort
  with the next codes, a typed code that clashes, Everyone by code, an item moved to My own, a
  title that looks like markup drawn as words, nothing refused by the content security policy,
  and a visitor who is not signed in getting only the sign-in.
