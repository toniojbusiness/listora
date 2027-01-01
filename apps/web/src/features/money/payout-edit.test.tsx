// Edit on a paid statement's payout, drawn in the whole app over an API that lives in the
// test: the day and the note are corrected by themselves, and the payout stays paid.
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';

import { dismissToasts } from '../../design/index.ts';
import { errorResponse } from '../../testing/app.tsx';
import { sellerTimeZone } from '../../frame/time-zone.ts';
import { openMoney } from './testing/api.tsx';
import { paidStatement } from './testing/fixtures.ts';

afterEach(dismissToasts);

const STATEMENT = '/v1/consignment/clients/client-3/statements/2026-12';

test("a paid statement's day and note are corrected by themselves, and the payout stays paid", async () => {
  let statement = paidStatement();
  let refuse = true;
  const { user, changes } = await openMoney(
    '/money/statements/client-3_2026-12',
    ({ method, path, body }) => {
      if (method === 'GET' && path === STATEMENT) return Response.json(statement);
      if (method === 'PATCH' && path === `${STATEMENT}/payout`) {
        if (refuse) {
          refuse = false;
          return errorResponse(
            422,
            'validation_failed',
            'The day you paid must not be after today.',
          );
        }
        const { paidOn, note } = body as { paidOn?: string; note?: string };
        const { payout } = statement;
        if (payout === undefined) return undefined;
        const corrected = { ...payout, paidOn: paidOn ?? payout.paidOn };
        if (note === '') delete corrected.note;
        else if (note !== undefined) corrected.note = note;
        statement = { ...statement, payout: corrected };
        return Response.json(statement);
      }
      return undefined;
    },
  );

  const payout = within(await screen.findByRole('region', { name: 'Payout' }));
  expect(payout.getByText('Paid in person')).toBeDefined();
  await user.click(payout.getByRole('button', { name: 'Edit day or note' }));
  let form = within(screen.getByRole('dialog', { name: 'Edit payout' }));
  // It opens as the payout is: the amount is shown and has no field, and nothing is to save.
  expect(form.getByText('$36.00')).toBeDefined();
  expect(
    form.getByText(
      'The amount stays as you paid it. To change it, undo the payout and mark it paid again.',
    ),
  ).toBeDefined();
  expect(form.getByLabelText('Paid on')).toHaveProperty('value', '2026-12-05');
  expect(form.getByLabelText('Note (optional)')).toHaveProperty('value', 'Paid in person');
  expect(form.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);

  // A refusal is shown in the API's words, and the form keeps what she typed.
  await user.clear(form.getByLabelText('Paid on'));
  await user.type(form.getByLabelText('Paid on'), '2026-12-03');
  await user.click(form.getByRole('button', { name: 'Save' }));
  expect(await form.findByText('The day you paid must not be after today.')).toBeDefined();
  await user.click(form.getByRole('button', { name: 'Save' }));
  // The answer closes the form and the page shows the corrected day: both come with it, so
  // both are waited for.
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Edit payout' })).toBeNull();
  });
  expect(await payout.findByText(/Paid Dec 3/)).toBeDefined();
  expect(await screen.findByText('Payout changed')).toBeDefined();
  expect(payout.getByText('Paid in person')).toBeDefined();

  // The note emptied: sent empty, which removes it; the day is right and is not sent again.
  await user.click(payout.getByRole('button', { name: 'Edit day or note' }));
  form = within(screen.getByRole('dialog', { name: 'Edit payout' }));
  expect(form.getByLabelText('Paid on')).toHaveProperty('value', '2026-12-03');
  await user.clear(form.getByLabelText('Note (optional)'));
  await user.click(form.getByRole('button', { name: 'Save' }));
  // The answer closes the form and takes the note off the page. (The message of the change
  // before may still be on the page beside this one's, so the message is not what is waited for.)
  await waitFor(() => {
    expect(screen.queryByRole('dialog', { name: 'Edit payout' })).toBeNull();
    expect(payout.queryByText('Paid in person')).toBeNull();
  });

  // The statement is still paid for what was paid, and no request carried a typed word.
  expect(payout.getByText('$36.00')).toBeDefined();
  expect(screen.queryByRole('button', { name: /Mark paid/ })).toBeNull();
  const timeZone = sellerTimeZone();
  expect(
    changes().map(({ method, path, body, typedRemoval }) => ({ method, path, body, typedRemoval })),
  ).toEqual([
    {
      method: 'PATCH',
      path: `${STATEMENT}/payout`,
      body: { paidOn: '2026-12-03', timeZone },
      typedRemoval: null,
    },
    {
      method: 'PATCH',
      path: `${STATEMENT}/payout`,
      body: { paidOn: '2026-12-03', timeZone },
      typedRemoval: null,
    },
    {
      method: 'PATCH',
      path: `${STATEMENT}/payout`,
      body: { note: '', timeZone },
      typedRemoval: null,
    },
  ]);
});
