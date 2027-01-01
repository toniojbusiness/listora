// The clients' screens against the local stack's real API, on the built files under the deployed
// site's headers: adding a client and the letters warning, changing the color, To sort with the
// next codes, a typed code that clashes, Everyone lined up by code, an item moved to My own
// leaving its client's page, and a client's page with what sold under what is still for sale.
//
// The stack is shared by both browsers and by the other screens' tests, so every test makes its
// own invented items and client, names them apart, and looks only at those.
import { expect, test, type APIRequestContext, type Locator, type Page } from '@playwright/test';

import { typeRemove } from './support/removal.ts';
import { askForTheCode } from './support/sign-in.ts';
import {
  requireStack,
  STACK_API_URL,
  STACK_CONTROL_URL,
  STACK_EMAIL,
  STACK_ORIGIN,
} from './support/sites.ts';

interface SeededClient {
  readonly id: string;
  readonly number: number;
  readonly name: string;
  readonly codeLetters: string;
}

interface SeededItem {
  readonly id: string;
  readonly title: string;
  readonly clientCode?: string;
}

/** The stack's two invented clients, Jane Roe (JR) and Sam Poe (SP); asked again, the same two. */
async function seedClients(request: APIRequestContext): Promise<readonly SeededClient[]> {
  const seeded = await request.post(`${STACK_CONTROL_URL}/clients`, { data: {} });
  expect(seeded.ok()).toBe(true);
  return (await seeded.json()) as SeededClient[];
}

/** A ready item with photos: no one's yet, or a client's with the code it took. */
async function seedItem(
  request: APIRequestContext,
  title: string,
  owner?: { readonly ownership: 'client'; readonly clientId: string },
): Promise<SeededItem> {
  const seeded = await request.post(`${STACK_CONTROL_URL}/items`, {
    data: { details: { title }, ...(owner === undefined ? {} : { owner }) },
  });
  expect(seeded.ok()).toBe(true);
  const { id, clientCode } = (await seeded.json()) as { id: string; clientCode?: string };
  return { id, title, ...(clientCode === undefined ? {} : { clientCode }) };
}

/** Signs in through the screen, as she does, and lands on `path`. */
async function signIn(page: Page, request: APIRequestContext, path: string): Promise<void> {
  await page.goto(`${STACK_ORIGIN}${path}`);
  await page.getByLabel('Email').fill(STACK_EMAIL);
  await askForTheCode(page);
  const emailed = await request.get(`${STACK_CONTROL_URL}/dev/sign-in-code`, {
    params: { email: STACK_EMAIL },
  });
  const { code } = (await emailed.json()) as { code: string };
  await page.getByLabel('Code from the email').fill(code);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('navigation', { name: 'Listora' })).toBeVisible();
}

/** Letters no seed uses, new for every test and browser: Q and three more. */
function freshLetters(): string {
  const letter = (): string => String.fromCharCode(65 + Math.floor(Math.random() * 26));
  return `Q${letter()}${letter()}${letter()}`;
}

/** A word that tells this run's items apart from every other run's. */
function runMark(): string {
  return freshLetters().toLowerCase();
}

/** What the page's content security policy refused, which must be nothing. */
function watchPolicy(page: Page): string[] {
  const refused: string[] = [];
  page.on('console', (message) => {
    if (/content security policy|trusted ?types/iu.test(message.text())) {
      refused.push(message.text());
    }
  });
  return refused;
}

/** The number in a code: 44 in JR044. */
const numberOf = (code: string): number => Number(/[0-9]+$/u.exec(code)?.[0]);

/** The row of a client where items go: "Client 1", then their name. */
const clientRow = (client: SeededClient): RegExp =>
  new RegExp(`^Client ${String(client.number)}\\b`, 'u');

const main = (page: Page): Locator => page.getByRole('main');
const side = (page: Page): Locator => page.getByRole('navigation', { name: 'Listora' });

test('add a client with the letters warning, change the color, and delete the client', async ({
  page,
  request,
}) => {
  requireStack();
  const refused = watchPolicy(page);
  const [jane] = await seedClients(request);
  if (jane === undefined) throw new Error('the stack seeded no clients');
  const letters = freshLetters();
  // Initials J and R, which Jane Roe has, so the server offers one more letter.
  const name = `Jane R${letters.slice(1).toLowerCase()}`;

  await signIn(page, request, '/clients');
  await expect(main(page).getByRole('heading', { level: 1, name: 'Everyone' })).toBeVisible();
  await main(page).getByRole('button', { name: 'Add client' }).click();
  const editor = page.getByRole('dialog', { name: 'New client' });
  await editor.getByLabel('Name', { exact: true }).fill(name);
  await expect(editor.getByLabel('Code letters')).toHaveValue(/^JR[A-Z]{1,2}$/u);
  await expect(
    editor.getByText(/^Another client has JR, so JR[A-Z]{1,2} is suggested\./u),
  ).toBeVisible();

  // Letters another client has are warned about as they are typed, and Save sends nothing.
  await editor.getByLabel('Code letters').fill('jr');
  await expect(editor.getByLabel('Code letters')).toHaveValue('JR');
  await expect(editor.getByText('Those letters are taken')).toBeVisible();
  await expect(
    editor.getByText(
      `Client ${String(jane.number)} already has the letters JR. Add a letter to tell them apart.`,
    ),
  ).toBeVisible();
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toBeVisible();

  await editor.getByLabel('Code letters').fill(letters);
  await expect(editor.getByText('Those letters are taken')).toBeHidden();
  await expect(
    editor.getByText(`Codes will read ${letters}001, ${letters}002, and so on.`),
  ).toBeVisible();
  await editor.getByRole('radio', { name: 'Every week' }).check();
  await editor.getByLabel('Email').fill(`${letters.toLowerCase()}@example.com`);
  await editor.getByLabel('Paid by').fill('Venmo');
  await editor.getByLabel('Their name there').fill('@invented');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(editor).toBeHidden();

  // The new client has a group on Everyone and a row in the side list, by number.
  const group = main(page).getByRole('heading', {
    name: new RegExp(`^Client \\d+ - ${name}$`, 'u'),
  });
  await expect(group).toBeVisible();
  const number = /^Client (\d+) /u.exec(await group.innerText())?.[1] ?? '';
  await side(page)
    .getByRole('link', { name: `Client ${number}`, exact: true })
    .click();
  await expect(
    main(page).getByRole('heading', { level: 1, name: `Client ${number} - ${name} - ${letters}` }),
  ).toBeVisible();
  await expect(main(page).getByText('0 for sale, 0 sold', { exact: true })).toBeVisible();
  await expect(main(page).getByText('Every week')).toBeVisible();
  await expect(main(page).getByText('Venmo @invented')).toBeVisible();
  await expect(main(page).getByText(`${letters}001`)).toBeVisible();

  // Change the color: the editor shows the new one again, and so does a reload.
  await main(page).getByRole('button', { name: 'Edit client' }).click();
  const edit = page.getByRole('dialog', { name: `Client ${number}` });
  // A new client starts with the color the fewest clients have, which on a stack other tests
  // share may be any of the ten: she picks one that is not theirs yet.
  const other = (await edit.getByRole('radio', { name: 'Sky' }).isChecked()) ? 'Lime' : 'Sky';
  const color = edit.getByRole('radio', { name: other });
  await expect(color).not.toBeChecked();
  await color.check();
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();
  await page.reload();
  await main(page).getByRole('button', { name: 'Edit client' }).click();
  await expect(edit.getByRole('radio', { name: other })).toBeChecked();

  // Set the next code: the number alone is enough, and the page shows the code once saved.
  await expect(edit.getByLabel('Next code')).toHaveValue('');
  await edit.getByLabel('Next code').fill('15');
  await expect(
    edit.getByText(
      `The next item takes ${letters}015, or the first code after it that is not in use.`,
    ),
  ).toBeVisible();
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();
  await expect(main(page).getByText(`${letters}015`)).toBeVisible();
  // Taken away again, the next code follows the client's items.
  await main(page).getByRole('button', { name: 'Edit client' }).click();
  await expect(edit.getByLabel('Next code')).toHaveValue(`${letters}015`);
  await edit.getByLabel('Next code').fill('');
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(edit).toBeHidden();
  await expect(main(page).getByText(`${letters}001`)).toBeVisible();
  await main(page).getByRole('button', { name: 'Edit client' }).click();

  // A client with no items can be deleted, after a question; Everyone opens without them.
  await edit.getByRole('button', { name: 'Delete client' }).click();
  const question = page.getByRole('alertdialog', { name: `Delete Client ${number}?` });
  await expect(question).toContainText('Nothing changes on your shops.');
  // The button that deletes waits for the word.
  await expect(question.getByRole('button', { name: 'Delete client' })).toBeDisabled();
  await typeRemove(question);
  await question.getByRole('button', { name: 'Delete client' }).click();
  await expect(main(page).getByRole('heading', { level: 1, name: 'Everyone' })).toBeVisible();
  await expect(page).toHaveURL(`${STACK_ORIGIN}/clients`);
  await expect(group).toBeHidden();
  await expect(
    side(page).getByRole('link', { name: `Client ${number}`, exact: true }),
  ).toBeHidden();
  expect(refused).toEqual([]);
});

test('To sort: ticked items take the next codes in order, and a typed code that clashes is refused', async ({
  page,
  request,
}) => {
  requireStack();
  const refused = watchPolicy(page);
  const [jane] = await seedClients(request);
  if (jane === undefined) throw new Error('the stack seeded no clients');
  const mark = runMark();
  // Made one after another; the list is newest first.
  const first = await seedItem(request, `Pocket tee ${mark}`);
  const second = await seedItem(request, `Wide trousers ${mark}`);
  const third = await seedItem(request, `Flare dress ${mark}`);

  await signIn(page, request, '/clients/to-sort');
  await expect(main(page).getByRole('heading', { level: 1, name: 'To sort' })).toBeVisible();
  const ticks = main(page).getByRole('list', { name: 'Items to sort' });
  await ticks.getByRole('listitem').filter({ hasText: first.title }).click();
  await ticks.getByRole('listitem').filter({ hasText: second.title }).click();
  await expect(main(page).getByText('2 selected')).toBeVisible();

  await main(page).getByRole('button', { name: 'Move 2 items' }).click();
  const move = page.getByRole('dialog', { name: 'Move 2 items' });
  await expect(move.getByRole('button', { name: 'Move', exact: true })).toBeDisabled();
  await move.getByRole('radio', { name: clientRow(jane) }).check();
  // The two codes the items will take, as the page says before anything moves.
  const offered = await move.getByText(/^Next codes: JR\d+ to JR\d+$/u).innerText();
  const [firstCode = '', lastCode = ''] = offered.match(/JR\d+/gu) ?? [];
  expect(numberOf(lastCode)).toBe(numberOf(firstCode) + 1);
  await expect(move.getByText('Each item takes the next code, in the order shown.')).toBeVisible();
  await move.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(move).toBeHidden();
  await expect(page.getByText(`2 items moved to Client ${String(jane.number)}`)).toBeVisible();
  await expect(ticks.getByRole('checkbox', { name: new RegExp(first.title, 'u') })).toBeHidden();

  // On the client's codes, each item has the code it was promised: the list's order, newest
  // first, so the later one took the first code.
  await side(page)
    .getByRole('link', { name: `Client ${String(jane.number)}`, exact: true })
    .click();
  await main(page).getByRole('link', { name: 'Check codes' }).click();
  await expect(
    main(page).getByRole('heading', { level: 1, name: `Client ${String(jane.number)}'s codes` }),
  ).toBeVisible();
  const codes = main(page).getByRole('list', {
    name: `Client ${String(jane.number)}'s items by code`,
  });
  await expect(codes.getByRole('listitem').filter({ hasText: second.title })).toContainText(
    firstCode,
  );
  await expect(codes.getByRole('listitem').filter({ hasText: first.title })).toContainText(
    lastCode,
  );

  // The third moves without a code: she types the one she wrote down, which another item has.
  await side(page).getByRole('link', { name: 'To sort' }).click();
  await ticks.getByRole('listitem').filter({ hasText: third.title }).click();
  await main(page).getByRole('button', { name: 'Move 1 item' }).click();
  const one = page.getByRole('dialog', { name: 'Move 1 item' });
  await one.getByRole('radio', { name: clientRow(jane) }).check();
  await one.getByRole('radio', { name: "I'll type the codes I wrote down" }).check();
  await expect(
    one.getByText('The items move without a code. You type each one next.'),
  ).toBeVisible();
  await one.getByRole('button', { name: 'Move', exact: true }).click();

  const typing = page.getByRole('dialog', { name: `Codes for Client ${String(jane.number)}` });
  await expect(typing.getByText(third.title)).toBeVisible();
  await expect(typing.getByText('No code')).toBeVisible();
  // Typed loosely, the page says how it will be stored; the server says another item has it.
  await typing.getByLabel('Code').fill(`jr ${String(numberOf(firstCode))}`);
  await expect(typing.getByText(`Saves as ${firstCode}.`)).toBeVisible();
  await typing.getByRole('button', { name: 'Save code' }).click();
  await expect(typing.getByText('That code is taken')).toBeVisible();
  await expect(
    typing.getByText(
      `Another item already has the code ${firstCode}. Type a different one, or take the next code.`,
    ),
  ).toBeVisible();
  // The next code is the one after the two just given.
  await typing.getByRole('button', { name: 'Use next code' }).click();
  await expect(typing.getByLabel('Code')).toHaveValue(/^JR\d+$/u);
  expect(numberOf(await typing.getByLabel('Code').inputValue())).toBe(numberOf(lastCode) + 1);
  await typing.getByRole('button', { name: 'Done' }).click();
  await expect(typing).toBeHidden();
  await expect(ticks.getByRole('checkbox', { name: new RegExp(third.title, 'u') })).toBeHidden();
  expect(refused).toEqual([]);
});

test('Everyone lines items up by code, and an item moved to My own leaves its client', async ({
  page,
  request,
}) => {
  requireStack();
  const refused = watchPolicy(page);
  const [jane, sam] = await seedClients(request);
  if (jane === undefined || sam === undefined) throw new Error('the stack seeded no clients');
  const mark = runMark();
  const owner = { ownership: 'client', clientId: jane.id } as const;
  const earlier = await seedItem(request, `Denim jacket ${mark}`, owner);
  // A title that looks like markup is drawn as the words it is.
  const later = await seedItem(request, `<b>Striped</b> top ${mark}`, owner);
  if (earlier.clientCode === undefined || later.clientCode === undefined) {
    throw new Error("a client's seeded item took no code");
  }

  await signIn(page, request, '/clients');
  await expect(
    main(page).getByRole('heading', { name: `Client ${String(jane.number)} - ${jane.name}` }),
  ).toBeVisible();
  await expect(
    main(page).getByRole('heading', { name: `Client ${String(sam.number)} - ${sam.name}` }),
  ).toBeVisible();
  await expect(main(page).getByRole('heading', { name: 'My own' })).toBeVisible();

  // Every code of the client's group, top to bottom, counts up; the two new items are among
  // them with the codes they took, one after the other.
  const group = main(page).getByRole('list', { name: `Client ${String(jane.number)}'s items` });
  await expect(group.getByRole('listitem').filter({ hasText: later.title })).toContainText(
    later.clientCode,
  );
  await expect(group.getByRole('listitem').filter({ hasText: earlier.title })).toContainText(
    earlier.clientCode,
  );
  // (The ones for sale lead the group; what another test sold or gave back is under them.)
  const forSale = group
    .getByRole('listitem')
    .filter({ hasNotText: /\b(?:Sold|Shipped|Returned|Archived)\b/u });
  const shown = (await forSale.getByText(/^JR\d+$/u).allInnerTexts()).map(numberOf);
  expect(shown.length).toBeGreaterThanOrEqual(2);
  expect(shown).toEqual(shown.toSorted((left, right) => left - right));
  expect(numberOf(later.clientCode)).toBe(numberOf(earlier.clientCode) + 1);
  await expect(group.locator('b')).toHaveCount(0);

  // The client's page: the item is on it, among the photo cards.
  await side(page)
    .getByRole('link', { name: `Client ${String(jane.number)}`, exact: true })
    .click();
  await expect(
    main(page).getByRole('heading', {
      level: 1,
      name: `Client ${String(jane.number)} - ${jane.name} - ${jane.codeLetters}`,
    }),
  ).toBeVisible();
  const wall = main(page).getByRole('list', { name: `Client ${String(jane.number)}'s items` });
  const card = wall.getByRole('link', { name: earlier.title });
  await expect(card).toBeVisible();

  // Its sheet: whose it is, and the way to move it.
  await card.click();
  const sheet = page.getByRole('dialog', { name: earlier.clientCode });
  await expect(
    sheet.getByText(`Client ${String(jane.number)} - ${jane.name} - ${jane.codeLetters}`),
  ).toBeVisible();
  await sheet.getByRole('button', { name: 'Move to another client or My own' }).click();
  const move = page.getByRole('dialog', { name: 'Move 1 item' });
  // Not where the item already is.
  await expect(move.getByRole('radio', { name: clientRow(jane) })).toHaveCount(0);
  await expect(move.getByRole('radio', { name: clientRow(sam) })).toBeVisible();
  await move.getByRole('radio', { name: /^My own/u }).check();
  await move.getByRole('button', { name: 'Move', exact: true }).click();
  // The move takes the item's code away, so it asks first.
  const taking = page.getByRole('alertdialog', {
    name: `Take the code ${earlier.clientCode} off this item?`,
  });
  await expect(taking).toContainText(
    `Moving to My own takes the code ${earlier.clientCode} away for good`,
  );
  await expect(taking.getByRole('button', { name: 'Move and take the code off' })).toBeDisabled();
  await typeRemove(taking);
  await taking.getByRole('button', { name: 'Move and take the code off' }).click();

  // The sheet follows: her own item has no code. Closed, the item is gone from the page.
  const moved = page.getByRole('dialog', { name: 'Item' });
  await expect(moved.getByText('My own', { exact: true })).toBeVisible();
  await expect(moved.getByLabel('Code')).toHaveCount(0);
  await moved.getByRole('button', { name: 'Done' }).click();
  await expect(moved).toBeHidden();
  await expect(wall.getByRole('link', { name: earlier.title })).toHaveCount(0);
  await expect(wall.getByRole('link', { name: later.title })).toBeVisible();

  // It is one of her own now, without a code.
  await side(page).getByRole('link', { name: 'My own' }).click();
  await expect(main(page).getByRole('heading', { level: 1, name: 'My own' })).toBeVisible();
  const own = main(page).getByRole('list', { name: 'My own items' });
  await expect(own.getByRole('link', { name: earlier.title })).toBeVisible();
  await expect(own.getByText(earlier.clientCode)).toHaveCount(0);
  expect(refused).toEqual([]);
});

test("a client's page keeps what sold under what is for sale, and says what it sold for and when", async ({
  page,
  request,
}) => {
  requireStack();
  const refused = watchPolicy(page);
  // The page's own bearer, to add a client and record a sale as the iPad would.
  let bearer = '';
  page.on('request', (sent) => {
    if (sent.url().startsWith(STACK_API_URL)) bearer = sent.headers()['authorization'] ?? bearer;
  });
  await signIn(page, request, '/clients');
  await expect(main(page).getByRole('heading', { level: 1, name: 'Everyone' })).toBeVisible();
  await expect.poll(() => bearer).not.toBe('');

  // A client of this test's own, so nothing another test sold is on their page.
  const mark = runMark();
  const letters = freshLetters();
  const added = await request.post(`${STACK_API_URL}/v1/clients`, {
    headers: { authorization: bearer, 'Idempotency-Key': crypto.randomUUID() },
    data: { name: `Ada Quill ${mark}`, codeLetters: letters },
  });
  expect(added.ok()).toBe(true);
  const client = (await added.json()) as SeededClient;
  const owner = { ownership: 'client', clientId: client.id } as const;
  const first = await seedItem(request, `Wool coat ${mark}`, owner);
  const second = await seedItem(request, `Silk scarf ${mark}`, owner);
  const third = await seedItem(request, `Linen shirt ${mark}`, owner);
  const fourth = await seedItem(request, `Plaid skirt ${mark}`, owner);

  // The first and the third sell, the third a day before the first.
  const sell = async (item: SeededItem, soldAt: string, amountCents: number): Promise<void> => {
    const sold = await request.post(`${STACK_API_URL}/v1/sales`, {
      headers: { authorization: bearer, 'Idempotency-Key': crypto.randomUUID() },
      data: {
        marketplace: 'depop',
        items: [{ itemId: item.id, salePrice: { amountCents, currency: 'USD' } }],
        soldAt,
      },
    });
    expect(sold.status()).toBe(201);
  };
  const [soldFirst, soldThird] = ['2026-12-06T17:00:00.000Z', '2026-12-05T17:00:00.000Z'];
  await sell(third, soldThird, 31_00);
  await sell(first, soldFirst, 64_00);
  // As the page writes a day: with its year, once that is not this one.
  const soldOn = (soldAt: string): Promise<string> =>
    page.evaluate((at) => {
      const moment = new Date(at);
      const sameYear = moment.getFullYear() === new Date().getFullYear();
      return `Sold ${moment.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        ...(sameYear ? {} : { year: 'numeric' }),
      })}`;
    }, soldAt);

  await page.goto(`${STACK_ORIGIN}/clients/${client.id}`);
  await expect(
    main(page).getByRole('heading', {
      level: 1,
      name: `Client ${String(client.number)} - ${client.name} - ${letters}`,
    }),
  ).toBeVisible();
  const label = `Client ${String(client.number)}'s items`;

  // A sold item's card still has its code, and says what it sold for and the day it sold.
  const wall = main(page).getByRole('list', { name: label });
  const card = wall.getByRole('listitem').filter({ hasText: first.title });
  await expect(card).toContainText(`${letters}001`);
  await expect(card).toContainText('$64.00');
  await expect(card).toContainText(await soldOn(soldFirst));
  await expect(wall.getByRole('listitem').filter({ hasText: second.title })).toContainText(
    'Ready to list',
  );

  // The plain list, top to bottom: for sale by code, then sold with the newest sale first.
  await main(page).getByRole('radio', { name: 'List' }).check();
  const rows = main(page).getByRole('list', { name: label }).getByRole('listitem');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toContainText(second.title);
  await expect(rows.nth(1)).toContainText(fourth.title);
  await expect(rows.nth(2)).toContainText(first.title);
  await expect(rows.nth(2)).toContainText(await soldOn(soldFirst));
  await expect(rows.nth(2)).toContainText('$64.00');
  await expect(rows.nth(3)).toContainText(third.title);
  await expect(rows.nth(3)).toContainText(await soldOn(soldThird));
  await expect(rows.nth(3)).toContainText('$31.00');

  // Check codes keeps every code in its place, sold or not.
  await page.goto(`${STACK_ORIGIN}/clients/${client.id}/codes`);
  const codes = main(page)
    .getByRole('list', { name: `Client ${String(client.number)}'s items by code` })
    .getByRole('listitem');
  await expect(codes).toHaveCount(4);
  for (const [index, item] of [first, second, third, fourth].entries()) {
    await expect(codes.nth(index)).toContainText(item.title);
  }
  expect(refused).toEqual([]);
});

test("a visitor who is not signed in gets only the sign-in on every clients' address", async ({
  page,
  request,
}) => {
  requireStack();
  const [jane] = await seedClients(request);
  if (jane === undefined) throw new Error('the stack seeded no clients');
  const asked: string[] = [];
  page.on('request', (sent) => {
    if (sent.url().startsWith(`${STACK_API_URL}/v1/`)) asked.push(sent.url());
  });
  for (const path of [
    '/clients',
    '/clients/my-own',
    '/clients/to-sort',
    `/clients/${jane.id}`,
    `/clients/${jane.id}/codes`,
    `/clients/${jane.id}?item=${jane.id}`,
  ]) {
    await page.goto(`${STACK_ORIGIN}${path}`);
    await expect(page.getByLabel('Email')).toBeVisible();
    // None of the screens is drawn, and none of their words.
    await expect(page.getByRole('navigation', { name: 'Listora' })).toHaveCount(0);
    await expect(page.getByText(jane.name)).toHaveCount(0);
    await expect(
      page.getByRole('heading', { name: /Everyone|To sort|My own|Client/u }),
    ).toHaveCount(0);
  }
  // Nothing was asked of the API: a client's name, phone, and email stay where they are.
  expect(asked).toEqual([]);
});
