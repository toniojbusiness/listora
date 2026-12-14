import { expect, test } from 'vitest';

import {
  cadenceTitle,
  clientHeading,
  clientLabel,
  dueHeading,
  knownChannel,
  mailLink,
  sendingWay,
  sentLine,
  shortDay,
  type ClientReference,
  type ClientUpdate,
} from './words.ts';

const client: ClientReference = {
  id: 'c7',
  number: 7,
  name: 'Invented Person',
  codeLetters: 'WNX',
  color: 'cobalt',
};

test('a client reads by number in a list and with their name on their own screen', () => {
  expect(clientLabel(client)).toBe('Client 7');
  expect(clientHeading(client)).toBe('Client 7 - Invented Person - WNX');
});

test('the cadence, and one added after this build', () => {
  expect(cadenceTitle('weekly')).toBe('Weekly');
  expect(cadenceTitle('before_payday')).toBe('Before payday');
  expect(cadenceTitle('monthly')).toBe('Updates');
});

test('the heading says how many are due, from the count the server gave', () => {
  expect(dueHeading(0)).toBe('No update is due');
  expect(dueHeading(1)).toBe('1 client is due an update');
  expect(dueHeading(3)).toBe('3 clients are due an update');
});

test('a day is written out as the server writes days, whatever the computer’s time zone', () => {
  expect(shortDay('2026-12-04')).toBe('Dec 4');
  expect(shortDay('2026-01-31')).toBe('Jan 31');
  expect(shortDay('2028-02-29')).toBe('Feb 29');
  // Not a day: shown as given, never as another day.
  expect(shortDay('2026-02-30')).toBe('2026-02-30');
  expect(shortDay('soon')).toBe('soon');
});

test('a line of the sent log, with a way added after this build shown as sent', () => {
  expect(sentLine({ sentOn: '2026-12-04', via: 'text' })).toBe('Sent Dec 4 by text');
  expect(sentLine({ sentOn: '2026-12-04', via: 'email' })).toBe('Sent Dec 4 by email');
  expect(sentLine({ sentOn: '2026-12-14', via: 'other' })).toBe('Sent Dec 14 another way');
  expect(sentLine({ sentOn: '2026-12-14', via: 'carrier_pigeon' as never })).toBe('Sent Dec 14');
});

test('only a text and an email are ways this build knows', () => {
  expect(knownChannel('text')).toBe('text');
  expect(knownChannel('email')).toBe('email');
  expect(knownChannel('carrier_pigeon')).toBeUndefined();
  expect(knownChannel(undefined)).toBeUndefined();
});

test('what a computer can do with each way, and why one is off', () => {
  const both: Pick<ClientUpdate, 'client' | 'reach'> = {
    client,
    reach: [
      { channel: 'text', address: '+1 555 010 0199' },
      { channel: 'email', address: 'invented@example.com' },
    ],
  };
  expect(sendingWay(both, 'email')).toEqual({
    channel: 'email',
    address: 'invented@example.com',
    opens: true,
    detail: 'Opens your mail program with the update written, to invented@example.com.',
  });
  // A browser cannot open a text message: a text is copied.
  expect(sendingWay(both, 'text')).toEqual({
    channel: 'text',
    address: '+1 555 010 0199',
    opens: false,
    detail:
      "A computer can't open a text. Copy the update and paste it wherever you text +1 555 010 0199 from.",
  });
  const neither: Pick<ClientUpdate, 'client' | 'reach'> = { client, reach: [] };
  expect(sendingWay(neither, 'email')).toEqual({
    channel: 'email',
    address: undefined,
    opens: false,
    detail: 'Client 7 has no email address. Add one on their profile to email them.',
  });
  expect(sendingWay(neither, 'text').detail).toBe(
    'Client 7 has no phone number. Add one on their profile to text them.',
  );
});

test('the mail link carries the address, the subject, and the words, line breaks included', () => {
  const link = mailLink(
    'invented@example.com',
    'Update on your items, Dec 14',
    "Hi Dana, here's this week's update.\n\nSold so far: 1\n- Jacket (WNX001), $100.00 + 50% & more?",
  );
  expect(link.startsWith('mailto:invented@example.com?subject=')).toBe(true);
  const url = new URL(link);
  expect(url.protocol).toBe('mailto:');
  expect(url.pathname).toBe('invented@example.com');
  expect([...url.searchParams.keys()]).toEqual(['subject', 'body']);
  expect(decodeURIComponent(/subject=([^&]*)/.exec(link)?.[1] ?? '')).toBe(
    'Update on your items, Dec 14',
  );
  // Lines end in CRLF (RFC 6068), and a plus, a percent, and an ampersand arrive as written.
  expect(decodeURIComponent(/body=([^&]*)/.exec(link)?.[1] ?? '')).toBe(
    "Hi Dana, here's this week's update.\r\n\r\nSold so far: 1\r\n- Jacket (WNX001), $100.00 + 50% & more?",
  );
  // A mail program reads a bare "+" as a space, so none is left bare.
  expect(link).not.toMatch(/[+ \n\r']/);
});

test.each([
  ['a second recipient', 'a@example.com,b@example.com'],
  ['an extra header', 'a@example.com?bcc=b@example.com'],
  ['another header after the address', 'a@example.com&cc=b@example.com'],
  ['another scheme', 'javascript:alert(1)'],
  ['a line break', 'a@example.com\r\nBcc: b@example.com'],
])('an address cannot turn the link into anything but one email: %s', (_name, address) => {
  const link = mailLink(address, 'Subject', 'Body');
  expect(link.startsWith('mailto:')).toBe(true);
  const url = new URL(link);
  expect(url.protocol).toBe('mailto:');
  // The whole address is the one recipient, and the only headers are the two written here.
  expect(decodeURIComponent(url.pathname)).toBe(address.trim());
  expect(url.pathname).not.toMatch(/[,?&:\s]/);
  expect([...url.searchParams.keys()]).toEqual(['subject', 'body']);
});

test('words cannot add a header to the mail link', () => {
  const link = mailLink('a@example.com', 'Hi&bcc=b@example.com', 'Body&cc=c@example.com#x');
  expect([...new URL(link).searchParams.keys()]).toEqual(['subject', 'body']);
  expect(link).not.toContain('#');
});
