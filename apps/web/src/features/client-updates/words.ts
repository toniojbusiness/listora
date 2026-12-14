// The words the client updates screens write themselves. The update, its one-line summary, and
// whether one is due are the server's and are drawn as given (docs/features/client-updates.md);
// what is here is what the iPad also writes on the device (`ClientUpdatesFeature`): a client by
// number, a line of the sent log, and what this computer can do with the message.
import type { components } from '@listora/api-contract/types';

export type ClientUpdate = components['schemas']['ClientUpdate'];
export type ClientUpdateSummary = components['schemas']['ClientUpdateSummary'];
export type ClientUpdateSent = components['schemas']['ClientUpdateSent'];
export type ClientReference = components['schemas']['ItemClient'];

/** The two ways an update goes out. The server's set is open; a way added later is only copied. */
export type Channel = components['schemas']['KnownClientUpdateChannel'];

export const CHANNELS: readonly { readonly value: Channel; readonly label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'email', label: 'Email' },
];

/** The way, when it is one this build knows. */
export function knownChannel(channel: string | undefined): Channel | undefined {
  return channel === 'text' || channel === 'email' ? channel : undefined;
}

/** How a client reads in a list, where clients are told apart by number: "Client 1". */
export function clientLabel(client: Pick<ClientReference, 'number'>): string {
  return `Client ${String(client.number)}`;
}

/** The head of a client's own screen, where the name shows: "Client 1 - Jane Roe - JR". */
export function clientHeading(client: ClientReference): string {
  return `${clientLabel(client)} - ${client.name} - ${client.codeLetters}`;
}

/** When the client wants their update: "Weekly", "Before payday". */
export function cadenceTitle(cadence: string): string {
  if (cadence === 'weekly') return 'Weekly';
  if (cadence === 'before_payday') return 'Before payday';
  // A choice added after this build.
  return 'Updates';
}

/** The list's heading: how many clients are due an update. The count is the server's. */
export function dueHeading(dueCount: number): string {
  if (dueCount === 0) return 'No update is due';
  if (dueCount === 1) return '1 client is due an update';
  return `${String(dueCount)} clients are due an update`;
}

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const SHORT_DAY = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

/**
 * A calendar day (`2026-12-13`) written as the server writes days in its sentences: "Dec 13".
 * The day is only written out, never counted from; anything that is not a day is shown as given.
 */
export function shortDay(day: string): string {
  const match = DAY.exec(day);
  if (match === null) return day;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  // A day that does not exist (Feb 30) would be written as another one.
  if (date.toISOString().slice(0, 10) !== day) return day;
  return SHORT_DAY.format(date);
}

/** A line of the sent log: "Sent Dec 13 by text", "Sent Dec 13 another way". */
export function sentLine(sent: Pick<ClientUpdateSent, 'sentOn' | 'via'>): string {
  const day = `Sent ${shortDay(sent.sentOn)}`;
  switch (sent.via) {
    case 'text':
      return `${day} by text`;
    case 'email':
      return `${day} by email`;
    case 'other':
      return `${day} another way`;
    default:
      // A way added after this build is shown as sent.
      return day;
  }
}

/** The phone number or the email address a way reaches; undefined when the profile has none. */
export function addressFor(
  update: Pick<ClientUpdate, 'reach'>,
  channel: Channel,
): string | undefined {
  return update.reach.find((reach) => reach.channel === channel)?.address;
}

/** The words as a way sends them: the text, or the email's body. */
export function wordsFor(update: Pick<ClientUpdate, 'text' | 'email'>, channel: Channel): string {
  return channel === 'text' ? update.text : update.email.body;
}

/** What this computer can do with the update in one way, and the sentence that says so. */
export interface SendingWay {
  readonly channel: Channel;
  /** The client's phone number or email address; undefined when their profile has none. */
  readonly address: string | undefined;
  /** Whether the message can be opened from here, written and addressed. Copy always works. */
  readonly opens: boolean;
  readonly detail: string;
}

/**
 * The ways a browser has. An email opens in the computer's mail program through a `mailto:` link,
 * as the iPad does where Mail has no account. A browser cannot open a text message, so a text is
 * copied and pasted wherever she texts from.
 */
export function sendingWay(
  update: Pick<ClientUpdate, 'client' | 'reach'>,
  channel: Channel,
): SendingWay {
  const address = addressFor(update, channel);
  const label = clientLabel(update.client);
  if (channel === 'text') {
    return {
      channel,
      address,
      opens: false,
      detail:
        address === undefined
          ? `${label} has no phone number. Add one on their profile to text them.`
          : `A computer can't open a text. Copy the update and paste it wherever you text ${address} from.`,
    };
  }
  return address === undefined
    ? {
        channel,
        address,
        opens: false,
        detail: `${label} has no email address. Add one on their profile to email them.`,
      }
    : {
        channel,
        address,
        opens: true,
        detail: `Opens your mail program with the update written, to ${address}.`,
      };
}

/** A component of a `mailto:` address: everything that is not plainly safe is percent-encoded. */
function encoded(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * A `mailto:` link that opens the mail program with the email written and addressed (RFC 6068).
 * The scheme is fixed and every part is percent-encoded, so nothing in a client's address or in
 * the words can make the link anything but an email to that one address: no second recipient,
 * no extra header, no other scheme. Lines end in CRLF, as the RFC asks.
 */
export function mailLink(address: string, subject: string, body: string): string {
  const to = encoded(address.trim()).replaceAll('%40', '@');
  const lines = body.replaceAll(/\r\n|\r|\n/g, '\r\n');
  return `mailto:${to}?subject=${encoded(subject)}&body=${encoded(lines)}`;
}
