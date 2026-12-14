// The pieces the pickups screens are drawn from: a pickup's card, and an item's row. They show
// the server's dates, days, and words as sent (words.ts), as `PickupCardView` and
// `PickupItemRow` do on the iPad.
import { Link } from 'react-router';

import {
  BrightTag,
  Card,
  ClientMark,
  clientColorNamed,
  CodeChip,
  Icon,
  List,
  ListRow,
  Money,
  Row,
  Stack,
  StatusBadge,
  Thumbnail,
} from '../../design/index.ts';
import './pickups.css';
import {
  clientLabel,
  dayLabel,
  itemDaysLeft,
  itemName,
  itemStateWords,
  pickupDaysLeft,
  stillUpWords,
  tallyLine,
  type ClockItem,
  type ClockPickup,
  type DaysLeftLook,
} from './words.ts';

/** The page of one pickup. */
export function pickupPath(pickupId: string): string {
  return `/pickups/${encodeURIComponent(pickupId)}`;
}

/** The page of every pickup, or of one client's. */
export function pickupsPath(clientId?: string): string {
  return clientId === undefined ? '/pickups' : `/pickups?clientId=${encodeURIComponent(clientId)}`;
}

/** An item's own page, which the items feature draws. */
function itemPath(itemId: string): string {
  return `/items/${encodeURIComponent(itemId)}`;
}

/** "Picked up Dec 1". */
export function pickupTitle(pickup: ClockPickup, today: string): string {
  return `Picked up ${dayLabel(pickup.pickedUpOn, today)}`;
}

function DaysLeftTag({ look }: { readonly look: DaysLeftLook }) {
  return (
    <BrightTag icon={look.icon} tone={look.tone}>
      {look.label}
    </BrightTag>
  );
}

/**
 * A pickup's clock in tags, then its items in a line: the days left, "Finish listing by" (a
 * warning once that day passed with items still to list), and "Goes back". A pickup whose items
 * all sold or went back has no clock left to show.
 */
export function PickupFacts({
  pickup,
  today,
}: {
  readonly pickup: ClockPickup;
  readonly today: string;
}) {
  const finishListingBy = `Finish listing by ${dayLabel(pickup.finishListingBy, today)}`;
  return (
    <Stack gap="sm">
      {pickup.open ? (
        <Row gap="xs">
          <DaysLeftTag look={pickupDaysLeft(pickup)} />
          {pickup.listingOverdue ? (
            <StatusBadge status={{ tone: 'action_needed', label: finishListingBy }} />
          ) : (
            <BrightTag icon="calendar">{finishListingBy}</BrightTag>
          )}
          <BrightTag icon="undo">{`Goes back ${dayLabel(pickup.goesBackOn, today)}`}</BrightTag>
        </Row>
      ) : null}
      <p className="ds-type-subheadline ds-text-secondary pickups-line">
        {tallyLine(pickup.tally)}
      </p>
    </Stack>
  );
}

/**
 * One pickup as a card that opens it: the day the bag was collected, whose it was where the
 * list mixes clients, its clock, and its items in a line. A finished pickup reads quieter.
 */
export function PickupCard({
  pickup,
  today,
  showsClient,
}: {
  readonly pickup: ClockPickup;
  readonly today: string;
  /** True where the list holds several clients' pickups, so each card says whose it is. */
  readonly showsClient: boolean;
}) {
  const { client } = pickup;
  return (
    <li className="pickups-card">
      <Card variant={pickup.open ? 'elevated' : 'flat'}>
        <Stack gap="sm">
          <div className="pickups-card-head">
            {showsClient ? (
              <ClientMark
                color={clientColorNamed(client.color, client.number)}
                letters={client.codeLetters}
                size="row"
              />
            ) : null}
            <div className="pickups-card-heading">
              <Link
                className={
                  pickup.open
                    ? 'pickups-card-link ds-type-headline'
                    : 'pickups-card-link ds-type-headline ds-text-secondary'
                }
                to={pickupPath(pickup.id)}
              >
                {pickupTitle(pickup, today)}
              </Link>
              {showsClient ? (
                <span className="ds-type-subheadline ds-text-secondary">{clientLabel(client)}</span>
              ) : null}
            </div>
            <Icon name="chevronRight" size={18} className="pickups-card-chevron" />
          </div>
          <PickupFacts pickup={pickup} today={today} />
        </Stack>
      </Card>
    </li>
  );
}

/** Pickups as cards, side by side where the window is wide enough. */
export function PickupCards({
  label,
  pickups,
  today,
  showsClient,
}: {
  /** What the list is, for a screen reader: "Pickups", "Finished pickups". */
  readonly label: string;
  readonly pickups: readonly ClockPickup[];
  readonly today: string;
  readonly showsClient: boolean;
}) {
  return (
    <ul className="pickups-cards" aria-label={label}>
      {pickups.map((pickup) => (
        <PickupCard key={pickup.id} pickup={pickup} today={today} showsClient={showsClient} />
      ))}
    </ul>
  );
}

/**
 * Items on the clock as rows: the photo, the code, the name, the state and the price in a line,
 * and under them the days left in the server's words, whose it is where the list mixes clients,
 * and where a returned item is still up. A row opens its item.
 */
export function PickupItems({
  label,
  items,
  today,
  showsClient,
}: {
  /** What the list is, for a screen reader: "Give back". */
  readonly label: string;
  readonly items: readonly ClockItem[];
  readonly today: string;
  /** True where the list holds several clients' items, so each row says whose it is. */
  readonly showsClient: boolean;
}) {
  return (
    <Card>
      <List label={label}>
        {items.map((item) => {
          const name = itemName(item);
          const color = clientColorNamed(item.client.color, item.client.number);
          const stillUp = stillUpWords(item);
          return (
            <ListRow
              key={item.id}
              title={name}
              to={itemPath(item.id)}
              leading={<Thumbnail src={item.thumbnailUrl} />}
              above={
                item.clientCode === undefined || item.clientCode === name ? undefined : (
                  <CodeChip code={item.clientCode} color={color} />
                )
              }
              subtitle={
                <Stack gap="xs">
                  <span>
                    {itemStateWords(item, today)}
                    {item.listPrice === undefined ? null : (
                      <>
                        {' · '}
                        <Money amount={item.listPrice} size="inherit" />
                      </>
                    )}
                  </span>
                  <Row gap="xs">
                    <DaysLeftTag look={itemDaysLeft(item)} />
                    {showsClient ? (
                      <BrightTag client={color}>{clientLabel(item.client)}</BrightTag>
                    ) : null}
                    {stillUp === undefined ? null : (
                      <StatusBadge status={{ tone: 'action_needed', label: stillUp }} />
                    )}
                  </Row>
                </Stack>
              }
            />
          );
        })}
      </List>
    </Card>
  );
}
