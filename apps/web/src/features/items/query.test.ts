import { expect, test } from 'vitest';

import {
  STANDARD_QUERY,
  isFiltered,
  itemsQueryKey,
  listItemsQuery,
  ownerOf,
  ownerValue,
  paramsOf,
  queryOf,
  unfiltered,
} from './query.ts';

test('an address that says nothing, or says it wrongly, is the standard query', () => {
  expect(queryOf(new URLSearchParams())).toEqual(STANDARD_QUERY);
  expect(
    queryOf(
      new URLSearchParams(
        'status=everything&sort=random&whose=nobody&client=../x&on=etsy&view=grid',
      ),
    ),
  ).toEqual(STANDARD_QUERY);
  expect(paramsOf(STANDARD_QUERY).toString()).toBe('');
});

test('a query goes into the address and comes back the same', () => {
  const query = queryOf(
    new URLSearchParams('q=JR044&status=listed&sort=client&client=abc-1&on=depop&view=list'),
  );
  expect(query).toEqual({
    search: 'JR044',
    show: 'listed',
    sort: 'client',
    owner: { kind: 'client', clientId: 'abc-1' },
    marketplace: 'depop',
    layout: 'list',
  });
  expect(queryOf(paramsOf(query))).toEqual(query);
  expect(paramsOf(query).toString()).toBe(
    'q=JR044&status=listed&sort=client&client=abc-1&on=depop&view=list',
  );
  expect(ownerValue(ownerOf('clients'))).toBe('clients');
  expect(ownerValue(ownerOf('client:abc-1'))).toBe('client:abc-1');
  expect(ownerOf('client:../x')).toBeNull();
});

test('the address uses the words every web piece links by', () => {
  // Another screen's link: a client's drafts.
  expect(queryOf(new URLSearchParams('status=draft&client=abc-1'))).toMatchObject({
    show: 'drafts',
    owner: { kind: 'client', clientId: 'abc-1' },
  });
  expect(queryOf(new URLSearchParams('status=needs_you')).show).toBe('needs_you');
  // Each of the sold statuses is the Sold filter.
  expect(queryOf(new URLSearchParams('status=shipped')).show).toBe('sold');
  expect(queryOf(new URLSearchParams('whose=unsorted')).owner).toEqual({ kind: 'unsorted' });
  expect(paramsOf({ ...STANDARD_QUERY, show: 'drafts', owner: { kind: 'own' } }).toString()).toBe(
    'status=draft&whose=own',
  );
});

test('what the API is asked: the search, the statuses, whose, where, and the order', () => {
  expect(listItemsQuery(STANDARD_QUERY, undefined)).toEqual({ sort: 'added_newest', limit: 48 });
  expect(
    listItemsQuery(
      {
        search: '  JR044 ',
        show: 'sold',
        sort: 'client_code',
        owner: { kind: 'client', clientId: 'abc' },
        marketplace: 'ebay',
        layout: 'list',
      },
      'next',
    ),
  ).toEqual({
    q: 'JR044',
    status: ['sold_pending_delist', 'sold', 'shipped'],
    sort: 'client_code',
    ownership: 'client',
    clientId: 'abc',
    marketplace: 'ebay',
    cursor: 'next',
    limit: 48,
  });
  expect(listItemsQuery({ ...STANDARD_QUERY, show: 'needs_you' }, undefined)).toMatchObject({
    attention: true,
  });
  expect(
    listItemsQuery({ ...STANDARD_QUERY, owner: { kind: 'clients' } }, undefined),
  ).toMatchObject({ ownership: 'client' });
  expect(
    listItemsQuery({ ...STANDARD_QUERY, owner: { kind: 'unsorted' } }, undefined),
  ).toMatchObject({ ownership: 'unsorted' });
});

test('the view is not part of what is asked, so switching it reads nothing again', () => {
  expect(itemsQueryKey({ ...STANDARD_QUERY, layout: 'list' })).toEqual(
    itemsQueryKey(STANDARD_QUERY),
  );
  expect(itemsQueryKey({ ...STANDARD_QUERY, sort: 'client' })).not.toEqual(
    itemsQueryKey(STANDARD_QUERY),
  );
});

test('clearing the filters keeps the order and the view', () => {
  const query = queryOf(new URLSearchParams('q=coat&status=draft&sort=name_az&view=list'));
  expect(isFiltered(query)).toBe(true);
  expect(isFiltered({ ...STANDARD_QUERY, sort: 'client', layout: 'list' })).toBe(false);
  expect(unfiltered(query)).toEqual({ ...STANDARD_QUERY, sort: 'name_az', layout: 'list' });
});

test('a search longer than the API takes is cut to what it takes', () => {
  expect(queryOf(new URLSearchParams({ q: 'x'.repeat(300) })).search).toHaveLength(200);
});
