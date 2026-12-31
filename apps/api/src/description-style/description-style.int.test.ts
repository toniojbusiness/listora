/**
 * The seller's listing layout in Settings through the API (real Postgres; "description style" in
 * the operations and the table): Listora's default until the seller saves their own, the layouts
 * it offers and the sites each is used on, saving and trimming, going back to the default,
 * refusing a blank layout, and who may change it.
 */
import { createHash } from 'node:crypto';

import {
  DEFAULT_DEPOP_DESCRIPTION_STYLE,
  DESCRIPTION_STYLE_LAYOUTS,
  DETAILS_LIST_DEPOP_DESCRIPTION_STYLE,
} from '@listora/analysis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestApi, fieldsOf, type TestApi } from '../test-support.ts';

const OWNER = 'style.owner@example.com';
const OTHER = 'style.other@example.com';
const MEMBER = 'style.member@example.com';

const OWN_STYLE = 'One calm sentence about the piece, then the size and every flaw. No emoji.';

/** The layouts every answer offers, Listora's default first. */
const layouts = DESCRIPTION_STYLE_LAYOUTS.map(({ id, name, summary, depop }) => ({
  id,
  name,
  summary,
  depop,
}));
const DEFAULT_STYLE = {
  depop: DEFAULT_DEPOP_DESCRIPTION_STYLE,
  depopIsDefault: true,
  layouts,
};
const OWN = { depop: OWN_STYLE, depopIsDefault: false, layouts };

describe('description style (real Postgres)', () => {
  let api: TestApi;
  let token: string;

  beforeAll(async () => {
    api = await createTestApi('description_style');
    token = await api.signIn(OWNER);
  });

  afterAll(async () => {
    await api.close();
  });

  it("starts with Listora's default layout", async () => {
    const result = await api.call('getDescriptionStyle', { token });
    expect(result.status).toBe(200);
    expect(result.body).toEqual(DEFAULT_STYLE);
  });

  it('offers its layouts, the default first, each a style the contract takes', async () => {
    const result = await api.call('getDescriptionStyle', { token });
    expect(result.body.layouts.map((layout) => layout.id)).toEqual(['default', 'details_list']);
    expect(result.body.layouts.map((layout) => layout.name)).toEqual([
      "Listora's default",
      'Details list',
    ]);
    expect(result.body.layouts[1]?.depop).toBe(DETAILS_LIST_DEPOP_DESCRIPTION_STYLE);
    // Each says where it is used: the default on Depop and Poshmark, a layout saved as the
    // seller's own on every site that takes one.
    expect(result.body.layouts[0]?.summary).toMatch(/Used on Depop and Poshmark\.$/);
    expect(result.body.layouts[1]?.summary).toMatch(/Used on Depop, Poshmark, and Vinted\.$/);
  });

  it("saves a layout as the seller's own style, theirs to edit", async () => {
    const picked = await api.call('replaceDescriptionStyle', {
      token,
      body: { depop: DETAILS_LIST_DEPOP_DESCRIPTION_STYLE },
    });
    expect(picked.status).toBe(200);
    expect(picked.body).toEqual({
      depop: DETAILS_LIST_DEPOP_DESCRIPTION_STYLE,
      depopIsDefault: false,
      layouts,
    });
    // It is theirs now: an edit is saved as it is.
    const edited = `${DETAILS_LIST_DEPOP_DESCRIPTION_STYLE}\nNo exclamation marks.`;
    const saved = await api.call('replaceDescriptionStyle', { token, body: { depop: edited } });
    expect(saved.body).toEqual({ depop: edited, depopIsDefault: false, layouts });
    const reset = await api.call('replaceDescriptionStyle', { token, body: {} });
    expect(reset.body).toEqual(DEFAULT_STYLE);
  });

  it('still shows the details list as chosen when it was picked before its text changed', async () => {
    const former = DETAILS_LIST_DEPOP_DESCRIPTION_STYLE.replace(
      'under the size itself, one line\n   each, so',
      'to the end of this list itself,\n   one line each, so',
    );
    // The text a seller who picked it before 2026-12-31 has saved, to the letter.
    expect(createHash('sha256').update(former).digest('hex')).toBe(
      '3d45f688c3591e9560f56fba52f218a87bfb1b05eb9d4f9eeb97944113bcd8b9',
    );
    await api.call('replaceDescriptionStyle', { token, body: { depop: former } });
    const read = await api.call('getDescriptionStyle', { token });
    expect(read.body.depop).toBe(DETAILS_LIST_DEPOP_DESCRIPTION_STYLE);
    expect(read.body.depopIsDefault).toBe(false);
    // What is saved is not written over, and one she edited is hers, old line and all.
    const tenant = await api.tenantOf(OWNER);
    const row = await api.db
      .selectFrom('description_style')
      .select('depop')
      .where('account_id', '=', tenant.accountId)
      .executeTakeFirstOrThrow();
    expect(row.depop).toBe(former);
    const edited = `${former}\nNo exclamation marks.`;
    await api.call('replaceDescriptionStyle', { token, body: { depop: edited } });
    expect((await api.call('getDescriptionStyle', { token })).body.depop).toBe(edited);
  });

  it("saves the seller's own style, trimmed, and reads it back", async () => {
    const saved = await api.call('replaceDescriptionStyle', {
      token,
      body: { depop: `  ${OWN_STYLE}\n` },
    });
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual(OWN);
    const read = await api.call('getDescriptionStyle', { token });
    expect(read.body).toEqual(saved.body);
  });

  it('refuses a blank or too long style and keeps the saved one', async () => {
    const blank = await api.call('replaceDescriptionStyle', { token, body: { depop: ' \n ' } });
    expect(blank.status).toBe(422);
    expect(fieldsOf(blank)).toEqual(['depop']);
    // The stored field keeps its name; the words name the layout, not Depop.
    expect(blank.error.fieldErrors?.[0]?.message).toBe(
      "Enter a layout, or leave it out to use Listora's default.",
    );
    const long = await api.call('replaceDescriptionStyle', {
      token,
      body: { depop: 'x'.repeat(4001) },
    });
    expect(long.status).toBe(422);
    const read = await api.call('getDescriptionStyle', { token });
    expect(read.body).toEqual(OWN);
  });

  it('goes back to the default when the style is left out, or saved as the default', async () => {
    const reset = await api.call('replaceDescriptionStyle', { token, body: {} });
    expect(reset.status).toBe(200);
    expect(reset.body).toEqual(DEFAULT_STYLE);

    await api.call('replaceDescriptionStyle', { token, body: { depop: OWN_STYLE } });
    const asDefault = await api.call('replaceDescriptionStyle', {
      token,
      body: { depop: DEFAULT_DEPOP_DESCRIPTION_STYLE },
    });
    expect(asDefault.body).toEqual(DEFAULT_STYLE);
    const tenant = await api.tenantOf(OWNER);
    const rows = await api.db
      .selectFrom('description_style')
      .select('depop')
      .where('account_id', '=', tenant.accountId)
      .execute();
    expect(rows).toEqual([]);
  });

  it("keeps each account's style to itself", async () => {
    await api.call('replaceDescriptionStyle', { token, body: { depop: OWN_STYLE } });
    const other = await api.signIn(OTHER);
    const theirs = await api.call('getDescriptionStyle', { token: other });
    expect(theirs.body).toEqual(DEFAULT_STYLE);
  });

  it('lets a member read the style but not change it', async () => {
    const memberToken = await api.signIn(MEMBER);
    const member = await api.tenantOf(MEMBER);
    const owner = await api.tenantOf(OWNER);
    // Move the member into the owner's account.
    await api.db.deleteFrom('membership').where('user_id', '=', member.userId).execute();
    await api.db.deleteFrom('account').where('id', '=', member.accountId).execute();
    await api.db
      .insertInto('membership')
      .values({ account_id: owner.accountId, user_id: member.userId, role: 'member' })
      .execute();

    const read = await api.call('getDescriptionStyle', { token: memberToken });
    expect(read.body).toEqual(OWN);
    const refused = await api.call('replaceDescriptionStyle', {
      token: memberToken,
      body: {},
    });
    expect(refused.status).toBe(403);
    expect(refused.error.code).toBe('forbidden');
    expect(refused.error.message).toBe("Only the account's owner can change the listing layout.");
    const after = await api.call('getDescriptionStyle', { token });
    expect(after.body).toEqual(OWN);
  });
});
