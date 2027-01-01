# The design language

The web's rendering of Listora's design system (Hang Tag on Forest and clay,
[docs/features/design.md](../../../../docs/features/design.md)): the tokens, the page's own
styles, the components, the icons, and the brand. The iPad's `DesignSystem` package is the
source, and tests here read its Swift sources, so the two cannot drift apart unseen.

A screen imports from the one entry and nowhere deeper:

```tsx
import { Button, Page, Section, toast } from '../../design/index.ts';
```

`src/main.tsx` loads that entry, so its CSS is on every page.

## Rules

- **Tokens by name.** Every color, size, and radius is a CSS variable named as the design
  system's token with `--` in front: `var(--surface)`, `var(--spacingMd)`, `var(--radiusLarge)`,
  `font: var(--typeHeadline)`. A feature's own CSS uses these and never a raw color.
- **Classes are `ds-`.** Everything here is under a `ds-` class. A feature never styles a `ds-`
  class or reaches inside a component; it asks for what is missing.
- **Words and math are the server's.** `StatusBadge` draws the server's label and tone;
  `Money` writes out the server's cents. Nothing here adds, splits, counts days, or decides
  that something is done.
- **Color is never the only mark.** A client's color always comes with their number or code in
  words; a status with its label.
- **Each section of a page has its own title.** A `Section` is a named region, so two on one
  page with the same title cannot be told apart by a screen reader: "Client 1's items", not
  "Items" three times.
- **No inline styles from data, no markup from text.** The page's content security policy
  allows neither.

## Tokens

| What          | Names                                                                                                  | Source             |
| ------------- | ------------------------------------------------------------------------------------------------------ | ------------------ |
| Color         | `--background`, `--surface`, `--surfaceSecondary`, `--separator`, `--textPrimary`, `--textSecondary`   | `Palette.swift`    |
|               | `--brand`, `--brandSoft`, `--onBrand`; `--success`, `--info`, `--warning`, `--danger`, each a `Soft`   |                    |
|               | `--onDanger`, `--thread`, `--rail`, `--stitch`, `--eyelet`, `--shadow`, `--scrim`, the media three     |                    |
| Client colors | `--clientCoralFill`, `--clientCoralOnFill`, `--clientCoralInk`, `--clientCoralSoft`, and so on for ten | `Palette.swift`    |
| Type          | `--fontDisplay` (Fraunces), `--fontBody`, `--fontMono`; `--typeLargeTitle` ... `--typeKeypad`          | `Typography.swift` |
| Space         | `--spacingXxs` 4, `Xs` 8, `Sm` 12, `Md` 16, `Lg` 24, `Xl` 32, `Xxl` 48, `Xxxl` 64                      | `Metrics.swift`    |
| Shape         | `--radiusTight` 3, `Small` 8, `Medium` 12, `Large` 20, `ExtraLarge` 28                                 | `Metrics.swift`    |
| Sizes         | `--layoutMinimumTapTarget` 44, `--layoutButtonHeight` 52, `--layoutCompactButtonHeight` 44,            | `Metrics.swift`    |
|               | `--layoutReadableWidth` 560                                                                            |                    |
| Depth         | `--elevationLow` (cards), `--elevationMedium` (floating bars), `--elevationHigh` (toasts, dialogs)     | `Elevation.swift`  |
| Motion        | `--motionStandard`, `--motionSnappy`, `--motionGentle`, `--motionClear`                                | `Motion.swift`     |
| The web's own | `--fieldBorder` (a field's edge, 3:1 on the page), `--cardBorder` (a card's hairline in dark mode)     | Mixes of the above |

Light and dark follow the computer's setting. Spacing and type are in `rem`, so they grow with
the browser's text size.

The type styles are also classes for text a screen draws itself: `ds-type-large-title`,
`ds-type-title`, `ds-type-title3`, `ds-type-headline`, `ds-type-number`, `ds-type-body`,
`ds-type-callout`, `ds-type-code`, `ds-type-subheadline`, `ds-type-emphasis`,
`ds-type-footnote`, `ds-type-metadata`, `ds-type-sku`, `ds-type-small-emphasis`,
`ds-type-caption`, `ds-type-label`, `ds-type-stamp`, `ds-type-eyebrow`, `ds-type-price`,
`ds-type-price-large`, `ds-type-amount-entry`, `ds-type-keypad`; and `ds-text-secondary` for
quiet text, `ds-visually-hidden` for words only a screen reader gets.

## Components

One line each. Every property is documented where the component is defined.

### Page and layout

| Component                                                 | Use                                                                                                                                                        |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Page`                                                    | A screen: `<Page title="Money" subtitle="This month" actions={...} back={{ to, label }}>`; it draws the one `h1` and names the tab.                        |
| `Section`                                                 | A part of a page under a small-capitals heading: `<Section title="Items" detail="..." action={...}>`; `headingLevel={3}` inside another section.           |
| `Card`                                                    | A surface that groups: `<Card>` (elevated), `variant="flat"` inside another card, `variant="ruled"` for dense places, `tone` to tint it.                   |
| `TagCard`                                                 | A card shaped like a price tag lying on its side, as the iPad's day cards: `<TagCard>...</TagCard>`; for a screen's few most important things.             |
| `LinkCard`                                                | A card that is one link, named by its title: `<LinkCard to title leading subtitle trailing>...</LinkCard>`; a button inside keeps its own click.           |
| `Stack`, `Row`                                            | Children in a column or a wrapping row, a spacing step apart: `<Stack gap="lg">`, `<Row justify="between">`.                                               |
| `AppFrame`, `SideNavList`, `SideNavSection`, `SideNavRow` | The signed-in frame as the iPad's sidebar, which `src/frame/Shell.tsx` draws: `<AppFrame brand nav foot>`; rows take an `icon` or a `mark`, and a `badge`. |

### Actions

| Component         | Use                                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Button`          | `<Button variant="primary" icon="plus" loading={saving}>`; kinds `primary`, `secondary` (default), `destructive`, `tertiary`, `destructiveText`. |
| `ButtonLink`      | A link to a page of the app that looks like a button: `<ButtonLink to="/sales/1">Open sale</ButtonLink>`.                                        |
| `IconButton`      | A round button that is only an icon; `label` is required: `<IconButton icon="plus" label="Add a client" />`.                                     |
| `buttonClassName` | The same look for an element that cannot be either: a `mailto:` link, a file input's label.                                                      |
| `Spinner`         | A turning ring for an action in progress inside a screen; a screen that is loading uses `LoadingState`.                                          |

### Forms

| Component           | Use                                                                                                                                                                     |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `TextField`         | One line with its label: `<TextField label="Name" hint="..." error={problem} value onChange />`; takes every `<input>` property.                                        |
| `TextArea`          | Several lines with their label.                                                                                                                                         |
| `SelectField`       | The browser's own menu with its label; its children are `<option>`s.                                                                                                    |
| `MoneyField`        | An amount typed as dollars and handed back as whole cents: `<MoneyField label="Payout" value={cents} onChange={setCents} />`.                                           |
| `Checkbox`          | A tick box with its words: `<Checkbox label="Include sold items" checked onChange />`.                                                                                  |
| `ChoiceChips`       | One choice of a few, as chips: `<ChoiceChips label="Updates" options={[{ value, label }]} value onChange />`; `hideLabel` for a bar.                                    |
| `ClientColorPicker` | The ten client colors as named swatches: `<ClientColorPicker label="Color" value={color} onChange={setColor} />`.                                                       |
| `ChoiceList`        | One choice of several, as rows with a mark and a line under the title: `<ChoiceList label="Move to" options={[{ value, title, subtitle, leading }]} value onChange />`. |

### Status, tags, and marks

| Component     | Use                                                                                                                                                        |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `StatusBadge` | The server's `statusDisplay`, in full: `<StatusBadge status={listing.statusDisplay} />`; `variant="inline"` at the end of a row.                           |
| `BrightTag`   | One short fact on a solid pill: `<BrightTag client="coral">JR001</BrightTag>`, `ink` for a price, `tone="success"` for a confirmed Sold.                   |
| `CodeChip`    | An item's code in its client's color: `<CodeChip code="JR044" color={color} />`; `color={null}` for an item that is no client's.                           |
| `Stamp`       | A rubber-stamp word for a mark that is not a status: `<Stamp>Soon</Stamp>`, `tone="danger"` for Urgent.                                                    |
| `ClientMark`  | A client's color as a dot or a monogram: `<ClientMark color={color} letters="JR" size="row" />`; `color={null}` with an `icon`.                            |
| `Avatar`      | A person's round picture: `<Avatar initials={avatarInitials([name, email])} imageUrl size="row" />`; with `color` it is a client's, on their shade.        |
| `Chip`        | A small label that is not a control: `<Chip>Front</Chip>`, `emphasis="prominent"` for the one that matters, `"muted"` beside a card's title.               |
| `StampMark`   | A symbol or a letter or two stamped in a ruled square, for a card with no photo: `<StampMark icon="link" tone="warning" />`, `<StampMark letters="eB" />`. |
| `IconTile`    | A symbol or a letter or two on a soft rounded tile: `<IconTile icon="mail" />` (quiet by default), `tone="info"`, `size="card"`.                           |

`clientColorNamed(client.color, client.number)` gives the color to draw for a client: the one
their record names, or the iPad's fallback for a name this build does not know.

### Data

| Component         | Use                                                                                                                                           |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `Money`           | A money figure from the API's cents: `<Money amount={sale.total} />`; `size="price"` or `"priceLarge"` in the display font.                   |
| `Facts`, `Fact`   | Labeled facts: `<Facts><Fact icon="mail" label="Email">...</Fact></Facts>`; `layout="split"` for fees and totals, `rule` above a total.       |
| `DataTable`       | Rows and columns: `<DataTable caption columns={[{ id, header, cell, align, rowHeader, sortable }]} rows rowKey totals />`; the caller sorts.  |
| `List`, `ListRow` | A ruled list: `<ListRow title to leading={<Thumbnail src />} above={<CodeChip />} subtitle trailing={...} />`; with `to` the row is one link. |
| `CheckRow`        | A row of a `List` that can be ticked, for choosing several: `<CheckRow title checked onChange leading={<Thumbnail src />} trailing={...} />`. |
| `ProgressBar`     | A value of a total as a filled bar: `<ProgressBar value={3} total={8} label="3 of 8 items sold" />`; the words beside it say the numbers.     |
| `Thumbnail`       | A small square photo for a row, with a quiet mark when there is none.                                                                         |
| `PhotoWall`       | The pinboard of photo cards, dealt as on the iPad: `<PhotoWall label items itemKey heightRatio>{(item) => <PhotoCard ... />}</PhotoWall>`.    |
| `PhotoCard`       | A large photo card: `<PhotoCard title to photoUrl aspectRatio clientColor tags={<><CodeChip /><BrightTag ink>$48.00</BrightTag></>} />`.      |

### States and feedback

| Component       | Use                                                                                                                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `LoadingState`  | A wait, as placeholders: `<LoadingState label="Loading your clients" shape="rows" />` (`rows`, `wall`, `cards`). Never a spinner.                                                                 |
| `Skeleton`      | One placeholder, for a screen that shapes its own.                                                                                                                                                |
| `EmptyState`    | Nothing here yet and the one next step: `<EmptyState title detail steps action icon />`; `heading="h1"` when it is the whole page.                                                                |
| `ErrorState`    | Something went wrong, in the API's words: `<ErrorState problem={query.error} onRetry={() => void query.refetch()} />`.                                                                            |
| `Banner`        | A message across a page or a card: `<Banner tone="warning" title action onDismiss>`; `danger` is announced at once.                                                                               |
| `Dialog`        | A form or details over the page: `<Dialog open onClose title actions={...} busy>`; the caller holds `open`.                                                                                       |
| `ConfirmDialog` | A question that removes nothing ("Mark as paid?"): `<ConfirmDialog open title message confirmLabel destructive onConfirm onCancel>`.                                                              |
| `RemovalDialog` | The one question before anything is ended, deleted, or hidden: the seller types "remove" before its button works: `<RemovalDialog open title message confirmLabel keepLabel onConfirm onCancel>`. |
| `toast`         | A passing confirmation: `toast('Copied')`, `toast('Marked as paid', { action: { label: 'Undo', onAction } })`. No provider needed.                                                                |

`src/frame/states.tsx` hands on these same `LoadingState`, `EmptyState`, and `ErrorState`, so a
screen that imports them from the frame gets the design's.

In a component test (jsdom) a `Dialog` is simply open, a `PhotoWall` has one column, and
`dismissToasts()` clears every toast between tests.

### Icons and brand

| Export                | Use                                                                                                                                |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `Icon`                | An icon by what it means: `<Icon name="money" />`; decoration unless `label` names it. The names are the keys of `icons`.          |
| `icons`               | The same icons as components, for a side-list row of a feature: `nav: [{ label: 'Money', to: '/money', icon: icons.money, ... }]`. |
| `Wordmark`, `Looptag` | The "listora" wordmark whose l is the mark, and the mark alone: `<Wordmark size={30} />`.                                          |

A new icon is added to `icons.tsx` under the name of what it means, never used from the icon
set directly.

## Files

```text
index.ts           The one entry: loads the CSS, exports everything above.
tokens.css         The tokens. base.css: the font and the page. type.css: the type classes.
tone.css, tone.ts  A tone and a client's color, handed to a component as its own variables.
client-color.ts    The ten names, the suggestion order, the fallback. money.ts: writing and
photo-wall.ts      reading amounts. The wall's columns and dealing.
icons.tsx          The icons by name.
brand/             The Looptag mark and the wordmark.
tag-shape.ts       A price tag's outline, as the iPad's TagShape.
components/        The components, each with its CSS and its test.
testing/           What the tests read (the iPad's Swift sources, the CSS), the contrast math,
                   and the gallery with its browser tests.
public/fonts/      Fraunces (WOFF2) and its license. public/favicon.*, apple-touch-icon.png: the site's icon.
```

## Checks

`npm run test:web` runs the unit and component tests with the rest of the web's tests.

| Check                                                                                                       | Where                   |
| ----------------------------------------------------------------------------------------------------------- | ----------------------- |
| Every color, the ten client colors, the type scale, spacing, radii, sizes, and depth are the iPad's         | `tokens.test.ts`        |
| Every text pair is 4.5:1 and every mark that carries meaning 3:1, in light and dark, for every client color | `contrast.test.ts`      |
| No style sheet names a raw color, uses a token that does not exist, styles a class that is not `ds-`,       | `css.test.ts`           |
| or loads anything the content security policy refuses; everything that moves respects reduced motion        |                         |
| The client colors, their suggestion order, and the fallback are the iPad's                                  | `client-color.test.ts`  |
| A wall is dealt as the iPad deals it                                                                        | `photo-wall.test.ts`    |
| A tag's outline, cut, eyelet, and stitched line are the iPad's                                              | `tag-shape.test.ts`     |
| Amounts are written and read exactly, with no floating-point number                                         | `money.test.ts`         |
| The mark and the wordmark are the geometry of `apps/ios/Brand/looptag-mark.svg` and `Wordmark.swift`        | `brand/brand.test.tsx`  |
| Each component's behavior, names, and roles                                                                 | `components/*.test.tsx` |

### The gallery, in real browsers

`testing/gallery/` is a page of its own that draws every component as a screen would, with
invented clients and items. It is never part of the app. One command builds it, serves it on
`127.0.0.1` under the deployed site's headers (so under the app's content security policy), and
drives it on Chromium and WebKit:

```sh
node apps/web/src/design/testing/run.ts                      # both browsers
node apps/web/src/design/testing/run.ts --project chromium   # arguments go to Playwright
```

It needs no API and no local stack. The browsers are the web app's own: install them once with
`npm run e2e:browsers`, run from `apps/web`. The gallery's port is `LISTORA_WEB_PORT` plus two.

| Check (`testing/gallery.spec.ts`)                                                                            |
| ------------------------------------------------------------------------------------------------------------ |
| The gallery is pictured in light and dark at phone, tablet, and desktop width, into                          |
| `.local/web/design-gallery-pictures/`; Fraunces loaded from the site; nothing was refused by the policy      |
| The accessibility scan (axe: WCAG 2.2 A and AA, and best practices) finds nothing, in light and dark, at two |
| widths, with a dialog open, with a toast showing, in the list view, and at twice the text size               |
| A dialog is the browser's modal: the keyboard never reaches the page behind, Escape closes it, the focus     |
| goes back; it starts in its first field; it fits a phone                                                     |
| A toast is announced, and leaves by itself; a question's toast can undo                                      |
| The side list folds under Menu in a narrow window; in a wide one its foot stays in sight in a short window   |
| The wall has the iPad's columns at each width and deals the cards in order                                   |
| A wide table scrolls inside itself; text at twice the size still fits; nothing moves with reduced motion     |

WebKit draws the inside of its own `<select>` with a style attribute and reports that against
the policy, once per page. The menu still draws and works (a test chooses from it), and the app
writes no style attribute of its own: Chromium, which runs the same code, reports nothing.
