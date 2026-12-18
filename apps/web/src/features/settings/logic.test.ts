import { expect, test } from 'vitest';

import {
  canSaveLayout,
  chosenLayout,
  LAYOUT_EXPLAINED,
  layoutLength,
  MAX_LAYOUT_LENGTH,
} from './listing-layout.ts';
import { connectionsSummary, marketplaceName, modeLabel } from './marketplaces.ts';
import { profileChanged, profileReplace, profileTitle } from './profile.ts';
import type { Connection, DescriptionStyle } from './queries.ts';

test('saving a profile sends both names trimmed, and leaves out one that was emptied', () => {
  expect(profileReplace('  Sam Rivera ', ' Second Spin Vintage')).toEqual({
    displayName: 'Sam Rivera',
    businessName: 'Second Spin Vintage',
  });
  // A name left out is cleared by the server.
  expect(profileReplace('   ', 'Second Spin Vintage')).toEqual({
    businessName: 'Second Spin Vintage',
  });
  expect(profileReplace('', '')).toEqual({});
});

test('a profile has changes only when a trimmed name differs from what is saved', () => {
  const saved = { email: 'seller@example.com', displayName: 'Sam Rivera' };
  expect(profileChanged(saved, 'Sam Rivera', '')).toBe(false);
  expect(profileChanged(saved, ' Sam Rivera  ', '   ')).toBe(false);
  expect(profileChanged(saved, 'Sam R', '')).toBe(true);
  expect(profileChanged(saved, 'Sam Rivera', 'Second Spin')).toBe(true);
  expect(profileChanged(saved, '', '')).toBe(true);
});

test('the profile leads with her name, else the business, else an invitation', () => {
  expect(profileTitle({ displayName: 'Sam Rivera', businessName: 'Second Spin' })).toBe(
    'Sam Rivera',
  );
  expect(profileTitle({ businessName: 'Second Spin' })).toBe('Second Spin');
  expect(profileTitle({})).toBe('Add your name');
});

const style: DescriptionStyle = {
  depop: 'Title line, then a paragraph.',
  depopIsDefault: true,
  layouts: [
    {
      id: 'default',
      name: 'Listora default',
      summary: 'A paragraph.',
      depop: 'Title line, then a paragraph.',
    },
    { id: 'details_list', name: 'Details list', summary: 'A list.', depop: 'A list of details.' },
  ],
};

test('the layout in use is an offered one only while it matches it word for word', () => {
  expect(chosenLayout(style, style.depop)?.id).toBe('default');
  expect(chosenLayout(style, '  A list of details.\n')?.id).toBe('details_list');
  expect(chosenLayout(style, 'A list of details, and emoji.')).toBeUndefined();
});

test('a layout can be saved when it changed, is not blank, and is within the length', () => {
  expect(canSaveLayout(style, style.depop)).toBe(false);
  expect(canSaveLayout(style, `  ${style.depop}  `)).toBe(false);
  expect(canSaveLayout(style, '   ')).toBe(false);
  expect(canSaveLayout(style, 'My own words.')).toBe(true);
  expect(canSaveLayout(style, 'a'.repeat(MAX_LAYOUT_LENGTH))).toBe(true);
  expect(canSaveLayout(style, 'a'.repeat(MAX_LAYOUT_LENGTH + 1))).toBe(false);
  // An emoji is one character, as the API counts it.
  expect(layoutLength(' 🧵 thread ')).toBe(8);
});

function connection(marketplace: string, tone: string): Connection {
  return {
    // The contract's sets are open: a newer server may send a name this build does not know.
    marketplace: marketplace as Connection['marketplace'],
    mode: 'automation',
    status: 'connected',
    statusDisplay: { tone: tone as Connection['statusDisplay']['tone'], label: 'A status' },
    capabilities: {} as Connection['capabilities'],
    availableActions: [],
  };
}

test('the marketplaces line counts what needs her first, else what works', () => {
  expect(connectionsSummary([])).toEqual({ text: 'None linked yet', needsAttention: false });
  expect(
    connectionsSummary([connection('depop', 'success'), connection('ebay', 'neutral')]),
  ).toEqual({ text: '1 working', needsAttention: false });
  expect(
    connectionsSummary([
      connection('depop', 'success'),
      connection('ebay', 'action_needed'),
      connection('vinted', 'failed'),
    ]),
  ).toEqual({ text: '2 need attention', needsAttention: true });
  expect(connectionsSummary([connection('ebay', 'failed')]).text).toBe('1 needs attention');
});

test('a marketplace or a mode this build does not know shows as sent, or not at all', () => {
  expect(marketplaceName('ebay')).toBe('eBay');
  expect(marketplaceName('grailed')).toBe('grailed');
  expect(marketplaceName('constructor')).toBe('constructor');
  expect(modeLabel('api')).toBe('API');
  expect(modeLabel('telepathy')).toBeUndefined();
});

test('the page says her own layout is the same on Poshmark, and leaves Listora’s layouts to the API', () => {
  expect(LAYOUT_EXPLAINED).toContain(
    'A layout of your own is used on Depop, Poshmark, and Vinted, so a listing reads the same on each of them.',
  );
  // Where each of Listora's layouts is used is in that layout's summary, as the API sends it.
  expect(LAYOUT_EXPLAINED).toContain("Each of Listora's layouts below says where it is used.");
  expect(LAYOUT_EXPLAINED).not.toContain('Depop drafts only');
  expect(LAYOUT_EXPLAINED).not.toContain('default');
  expect(LAYOUT_EXPLAINED).toContain('adds your measurements under the size');
});
