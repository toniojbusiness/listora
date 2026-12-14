// The clock, top to bottom, as `PickupsContent` draws it on the iPad: the Give back list, the
// items given back that are still listed, the ones going back soon, and the pickups as cards.
// The computer reads these lists; handing an item back ("Returned") and taking a listing down
// are done in the app, where the marketplaces are linked (docs/features/web.md).
import { Section, Stack } from '../../design/index.ts';
import type { PickupClock } from './clock.ts';
import { PickupCards, PickupItems } from './PickupParts.tsx';

export function PickupsClock({
  clock,
  showsClient,
  headingLevel = 2,
}: {
  readonly clock: PickupClock;
  /** True where the clock is every client's, so each row and card says whose it is. */
  readonly showsClient: boolean;
  /** 3 where the clock sits inside a section of another page: a client's page. */
  readonly headingLevel?: 2 | 3;
}) {
  const { today } = clock;
  // The server's order, kept: the ones that still need the seller, then the finished ones.
  const open = clock.pickups.filter((pickup) => pickup.open);
  const finished = clock.pickups.filter((pickup) => !pickup.open);
  return (
    <Stack gap="lg">
      {clock.giveBack.length === 0 ? null : (
        <Section
          headingLevel={headingLevel}
          title="Give back"
          detail="Their 90 days ended. When you hand one back, mark it Returned in the Listora app, and its listing comes down."
        >
          <PickupItems
            label="Give back"
            items={clock.giveBack}
            today={today}
            showsClient={showsClient}
          />
        </Section>
      )}
      {clock.stillListed.length === 0 ? null : (
        <Section
          headingLevel={headingLevel}
          title="Returned, still listed"
          detail="You gave these back, but a buyer can still buy them until the listing is down. Take each one down in the Listora app."
        >
          <PickupItems
            label="Returned, still listed"
            items={clock.stillListed}
            today={today}
            showsClient={showsClient}
          />
        </Section>
      )}
      {clock.headsUp.length === 0 ? null : (
        <Section
          headingLevel={headingLevel}
          title="Going back soon"
          detail="Drop the price or push them once more."
        >
          <PickupItems
            label="Going back soon"
            items={clock.headsUp}
            today={today}
            showsClient={showsClient}
          />
        </Section>
      )}
      {open.length === 0 ? null : (
        <Section
          headingLevel={headingLevel}
          title="On the clock"
          detail="The pickup that goes back soonest comes first."
        >
          <PickupCards
            label="Pickups on the clock"
            pickups={open}
            today={today}
            showsClient={showsClient}
          />
        </Section>
      )}
      {finished.length === 0 ? null : (
        <Section
          headingLevel={headingLevel}
          title="Finished"
          detail="Everything sold or went back."
        >
          <PickupCards
            label="Finished pickups"
            pickups={finished}
            today={today}
            showsClient={showsClient}
          />
        </Section>
      )}
    </Stack>
  );
}
