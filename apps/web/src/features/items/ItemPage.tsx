// An item's page: its photos, where it stands, each marketplace listing's status in the
// server's own words, its cost and profit as the server sends them, its details (which Edit
// changes), and everything that happened to it. Listing, ending, and repricing stay in the app:
// this page changes the item's details. The one thing it sends to a marketplace is a listing
// that did not go through, again, from that listing's details (docs/features/failed-posts.md).
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router';

import { unwrap } from '../../api/problem.ts';
import { useApi } from '../../app-context.tsx';
import {
  BrightTag,
  Button,
  ButtonLink,
  Card,
  ClientMark,
  CodeChip,
  EmptyState,
  ErrorState,
  Fact,
  Facts,
  Icon,
  List,
  ListRow,
  LoadingState,
  Money,
  Page,
  Section,
  Stack,
  StatusBadge,
  clientColorNamed,
  formatMoney,
  statusLook,
  type IconName,
} from '../../design/index.ts';
import { ExternalLink, safeExternalUrl } from '../../frame/ExternalLink.tsx';
import { didNotGoThrough } from './failed-listings.ts';
import { FailedListingDialog } from './FailedListingDialog.tsx';
import { FailedListings } from './FailedListings.tsx';
import { ItemEditDialog } from './ItemEditDialog.tsx';
import { ItemPhotos } from './ItemPhotos.tsx';
import { ItemPhotosDialog } from './ItemPhotosDialog.tsx';
import { SameItemAnswer } from './SameItemAnswer.tsx';
import { SoldItem } from './SoldItem.tsx';
import { measurementTitle, measurementValue, orderedMeasurements } from './measurements.ts';
import {
  RETURNED_REASON,
  activitySource,
  activityTone,
  binLabel,
  conditionLabel,
  dayInWords,
  humanize,
  isSold,
  itemTitle,
  lastChangeLine,
  marketplaceName,
  modeLabel,
  noListingsNote,
  standingLabel,
  timestampInWords,
  type ActivityEntry,
  type Item,
  type Listing,
} from './words.ts';
import './items.css';

/** How many lines of activity one answer holds. */
const ACTIVITY_PAGE_SIZE = 10;

/** One marketplace the item is on: how Listora works with it, and its status as the server words it. */
function ListingCard({
  listing,
  answers,
  onCheck,
}: {
  readonly listing: Listing;
  /** Her "same item" answers about listings on this marketplace. */
  readonly answers: NonNullable<Item['sameItemAnswers']>;
  /** Opens the details of a listing that did not go through. */
  readonly onCheck: (listingId: string) => void;
}) {
  const name = marketplaceName(listing.marketplace);
  const lastChange = lastChangeLine(listing);
  // Only an address a link from data may open is offered: anything else is not shown as one.
  const address =
    listing.externalUrl === undefined ? undefined : safeExternalUrl(listing.externalUrl);
  return (
    <li className="items-marketplace">
      <Card variant="flat">
        <Stack gap="xs">
          <div className="items-marketplace-head">
            <h3 className="ds-type-headline">{name}</h3>
            {listing.variant === undefined ? null : (
              <Money amount={listing.variant.price} tone="secondary" />
            )}
          </div>
          <p className="items-note">{modeLabel(listing)}</p>
          <div>
            <StatusBadge status={listing.statusDisplay} showDetail />
          </div>
          {lastChange === null ? null : <p className="items-note">{lastChange}</p>}
          {didNotGoThrough(listing) ? (
            <div>
              <Button
                onClick={() => {
                  onCheck(listing.id);
                }}
              >
                Check details
              </Button>
            </div>
          ) : null}
          {address === undefined ? null : (
            <p>
              <ExternalLink href={address} className="items-link">
                See it on {name}
              </ExternalLink>
            </p>
          )}
          {answers.map((answer) => (
            <SameItemAnswer key={answer.listingId} answer={answer} />
          ))}
        </Stack>
      </Card>
    </li>
  );
}

function Marketplaces({
  item,
  folded,
  onCheck,
}: {
  readonly item: Item;
  /** Starts folded away, with a button that shows it. */
  readonly folded: boolean;
  readonly onCheck: (listingId: string) => void;
}) {
  const note = item.returnedOn === undefined ? noListingsNote(item) : RETURNED_REASON;
  const [open, setOpen] = useState(!folded);
  return (
    <Section
      title="Marketplaces"
      {...(open
        ? { detail: 'A change shows as done only once the marketplace confirms it, or you do.' }
        : {})}
      {...(folded
        ? {
            action: (
              <Button
                variant="tertiary"
                aria-expanded={open}
                aria-label={open ? 'Hide marketplaces' : 'Show marketplaces'}
                onClick={() => {
                  setOpen((shown) => !shown);
                }}
              >
                {open ? 'Hide' : 'Show'}
              </Button>
            ),
          }
        : {})}
    >
      {!open ? null : item.listings.length === 0 ? (
        <div className="items-marketplace">
          <Card variant="flat">
            <Stack gap="xxs">
              <p className="ds-type-emphasis">Not listed</p>
              {note === null ? null : <p className="items-note">{note}</p>}
              <p className="items-note">Listing and ending are done in the Listora app.</p>
            </Stack>
          </Card>
        </div>
      ) : (
        <ul className="items-marketplaces" aria-label="Marketplaces">
          {item.listings.map((listing) => (
            <ListingCard
              key={listing.id}
              listing={listing}
              answers={(item.sameItemAnswers ?? []).filter(
                (answer) => answer.marketplace === listing.marketplace,
              )}
              onCheck={onCheck}
            />
          ))}
        </ul>
      )}
    </Section>
  );
}

/** List price, cost, and the sale's profit: each an amount the server sent, none worked out here. */
function CostAndProfit({ item }: { readonly item: Item }) {
  const { details, haul, saleSummary } = item;
  return (
    <Section title="Cost and profit">
      <Card>
        <Facts layout="split">
          <Fact label="List price">
            {details.listPrice === undefined ? 'Not set' : <Money amount={details.listPrice} />}
          </Fact>
          <Fact
            label="Cost"
            {...(haul === undefined
              ? {}
              : {
                  note: `Its share of a ${formatMoney(haul.total)} haul of ${String(haul.itemCount)}`,
                })}
          >
            {details.cost === undefined ? 'Not set' : <Money amount={details.cost} />}
          </Fact>
          {saleSummary === undefined ? null : (
            <Fact label="Sold for">
              <Money amount={saleSummary.salePrice} />
              <Link to={`/sales/${encodeURIComponent(saleSummary.saleId)}`} className="items-link">
                See the sale
              </Link>
            </Fact>
          )}
          {saleSummary?.profit === undefined ? null : (
            <Fact
              label="Profit"
              rule
              {...(saleSummary.feesEstimated === true ? { note: 'With estimated fees' } : {})}
            >
              <Money amount={saleSummary.profit} />
            </Fact>
          )}
          {details.purchaseSource === undefined ? null : (
            <Fact label="Bought at">{details.purchaseSource}</Fact>
          )}
        </Facts>
      </Card>
    </Section>
  );
}

function Details({ item }: { readonly item: Item }) {
  const { details, client, pickup } = item;
  return (
    <Section title="Details">
      <Card>
        <Stack gap="md">
          <Facts layout="split">
            {client === undefined ? null : (
              <Fact label="Client">
                <Link to={`/clients/${encodeURIComponent(client.id)}`} className="items-client">
                  <ClientMark
                    color={clientColorNamed(client.color, client.number)}
                    letters={client.codeLetters}
                    size="row"
                  />
                  <span>Client {client.number}</span>
                </Link>
              </Fact>
            )}
            {pickup === undefined ? null : (
              <Fact label="Picked up">
                <Link to={`/pickups/${encodeURIComponent(pickup.id)}`} className="items-link">
                  {dayInWords(pickup.pickedUpOn)}
                </Link>
              </Fact>
            )}
            <Fact label="Bin">
              {item.storageLocation === undefined ? 'None' : binLabel(item.storageLocation)}
            </Fact>
            {details.brand === undefined ? null : <Fact label="Brand">{details.brand}</Fact>}
            <Fact label="Size">{details.sizeLabel ?? 'Not set'}</Fact>
            {/* The measurements belong with the size: a buyer reads them as the size. */}
            {orderedMeasurements(details.measurements, details.category).map((measurement) => (
              <Fact key={measurement.name} label={measurementTitle(measurement.name)}>
                {measurementValue(measurement)}
              </Fact>
            ))}
            {details.condition === undefined ? null : (
              <Fact label="Condition">{conditionLabel(details.condition)}</Fact>
            )}
            {details.colors === undefined || details.colors.length === 0 ? null : (
              <Fact label="Colors">{details.colors.map(humanize).join(', ')}</Fact>
            )}
            {details.materials === undefined || details.materials.length === 0 ? null : (
              <Fact label="Materials">{details.materials.map(humanize).join(', ')}</Fact>
            )}
          </Facts>
          {details.description === undefined || details.description === '' ? null : (
            <p className="items-description">{details.description}</p>
          )}
        </Stack>
      </Card>
    </Section>
  );
}

/** What kind of thing happened, as an icon; the iPad's choice for each kind. */
const ACTIVITY_ICONS: Readonly<Record<string, IconName | undefined>> = {
  sale: 'money',
  delist: 'tag',
  task: 'tasks',
  operation: 'refresh',
  package: 'package',
};

/**
 * One line: an icon for what happened, in the outcome's tone (only a confirmed outcome looks
 * done), the server's words, then who did it and when. The words carry what happened; the icon
 * only repeats it, so it is decoration.
 */
function ActivityLine({ entry }: { readonly entry: ActivityEntry }) {
  const kind: string = entry.kind;
  const icon = (Object.hasOwn(ACTIVITY_ICONS, kind) ? ACTIVITY_ICONS[kind] : undefined) ?? 'edit';
  return (
    <ListRow
      title={entry.title}
      leading={
        <span
          className="items-activity-icon"
          data-tone={statusLook(activityTone(entry.outcome)).tone}
        >
          <Icon name={icon} size={20} />
        </span>
      }
      subtitle={
        <>
          {entry.detail === undefined ? null : <span className="items-line">{entry.detail}</span>}
          <span className="items-line ds-type-metadata">
            {activitySource(entry)} · {timestampInWords(entry.at)}
          </span>
        </>
      }
    />
  );
}

function Activity({ itemId }: { readonly itemId: string }) {
  const api = useApi();
  const activity = useInfiniteQuery({
    queryKey: ['items', 'activity', itemId],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) =>
      unwrap(
        await api.GET('/v1/items/{itemId}/activity', {
          params: {
            path: { itemId },
            query: {
              limit: ACTIVITY_PAGE_SIZE,
              ...(pageParam === undefined ? {} : { cursor: pageParam }),
            },
          },
          signal,
        }),
      ),
    getNextPageParam: (last) => last.nextCursor,
  });
  const entries = new Map<string, ActivityEntry>();
  for (const page of activity.data?.pages ?? []) {
    for (const entry of page.data) {
      if (!entries.has(entry.id)) entries.set(entry.id, entry);
    }
  }
  return (
    <Section title="Activity" detail="Every step Listora took with this item, and when">
      {activity.isPending ? (
        <LoadingState label="Loading activity" />
      ) : activity.isError && entries.size === 0 ? (
        <ErrorState
          problem={activity.error}
          onRetry={() => {
            void activity.refetch();
          }}
        />
      ) : entries.size === 0 ? (
        <EmptyState
          icon="clock"
          title="Nothing yet"
          detail="What Listora does with this item shows here."
        />
      ) : (
        <Stack gap="md">
          <List label="Activity">
            {[...entries.values()].map((entry) => (
              <ActivityLine key={entry.id} entry={entry} />
            ))}
          </List>
          {activity.hasNextPage ? (
            <div className="items-more">
              <Button
                loading={activity.isFetchingNextPage}
                onClick={() => {
                  void activity.fetchNextPage();
                }}
              >
                Show older activity
              </Button>
            </div>
          ) : null}
        </Stack>
      )}
    </Section>
  );
}

const BACK = { to: '/items', label: 'Inventory' } as const;

export function ItemPage() {
  const api = useApi();
  const { itemId = '' } = useParams();
  const item = useQuery({
    queryKey: ['items', 'item', itemId],
    queryFn: async ({ signal }) =>
      unwrap(await api.GET('/v1/items/{itemId}', { params: { path: { itemId } }, signal })),
  });
  // Each opening of the form starts from the item as it is then.
  const [editing, setEditing] = useState({ open: false, opened: 0 });
  const [editingPhotos, setEditingPhotos] = useState({ open: false, opened: 0 });
  // The details of a listing of this item that did not go through.
  const [checking, setChecking] = useState({ listingId: '', open: false });

  if (item.isPending) {
    return (
      <Page title="Item" back={BACK}>
        <LoadingState label="Loading the item" shape="cards" />
      </Page>
    );
  }
  if (item.isError) {
    return (
      <Page title="Item" back={BACK}>
        <Stack gap="md">
          <ErrorState
            problem={item.error}
            onRetry={() => {
              void item.refetch();
            }}
          />
          <div>
            <ButtonLink to={BACK.to}>Back to the inventory</ButtonLink>
          </div>
        </Stack>
      </Page>
    );
  }

  const shown = item.data;
  const color =
    shown.client === undefined ? null : clientColorNamed(shown.client.color, shown.client.number);
  return (
    <Page
      title={itemTitle(shown.details.title)}
      back={BACK}
      actions={
        <Button
          icon="edit"
          onClick={() => {
            setEditing((current) => ({ open: true, opened: current.opened + 1 }));
          }}
        >
          Edit
        </Button>
      }
    >
      <div className="items-item">
        <div className="items-item-photos">
          <ItemPhotos photos={shown.photos} />
          {shown.photos.length === 0 ? null : (
            <div>
              <Button
                icon="photo"
                onClick={() => {
                  setEditingPhotos((current) => ({ open: true, opened: current.opened + 1 }));
                }}
              >
                Edit photos
              </Button>
            </div>
          )}
        </div>
        <Stack gap="lg">
          <div className="items-item-head">
            <div className="items-row-tags">
              {shown.clientCode === undefined ? null : (
                <CodeChip code={shown.clientCode} color={color} />
              )}
              {isSold(shown) ? (
                <BrightTag tone="success" icon="check">
                  {standingLabel(shown)}
                </BrightTag>
              ) : (
                <BrightTag>{standingLabel(shown)}</BrightTag>
              )}
            </div>
            {shown.details.listPrice === undefined ? null : (
              <Money amount={shown.details.listPrice} size="priceLarge" />
            )}
          </div>
          {isSold(shown) ? <SoldItem item={shown} /> : null}
          {/* Once it sold, its listings are no longer what the page is for: they are folded away. */}
          <Marketplaces
            key={isSold(shown) ? 'sold' : 'for-sale'}
            item={shown}
            folded={isSold(shown)}
            onCheck={(listingId) => {
              setChecking({ listingId, open: true });
            }}
          />
          <CostAndProfit item={shown} />
          <Details item={shown} />
        </Stack>
      </div>
      <Activity itemId={shown.id} />
      <FailedListings />
      {checking.listingId === '' ? null : (
        <FailedListingDialog
          key={checking.listingId}
          listingId={checking.listingId}
          open={checking.open}
          onClose={() => {
            setChecking((current) => ({ ...current, open: false }));
          }}
        />
      )}
      <ItemPhotosDialog
        key={`photos-${String(editingPhotos.opened)}`}
        item={shown}
        open={editingPhotos.open}
        onClose={() => {
          setEditingPhotos((current) => ({ ...current, open: false }));
        }}
      />
      <ItemEditDialog
        key={editing.opened}
        item={shown}
        refreshing={item.isFetching}
        open={editing.open}
        onClose={() => {
          setEditing((current) => ({ ...current, open: false }));
        }}
      />
    </Page>
  );
}
