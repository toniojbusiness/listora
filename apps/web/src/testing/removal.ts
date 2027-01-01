import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

/**
 * Types the word a removal's question waits for (`RemovalDialog`) into the question that is
 * open, or into the one given, so its button that goes ahead works.
 */
export async function typeRemove(user: UserEvent, question?: HTMLElement): Promise<void> {
  const dialog = question ?? screen.getByRole('alertdialog');
  await user.type(within(dialog).getByLabelText('Type the word remove to go ahead'), 'remove');
}
