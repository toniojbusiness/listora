import type { Locator } from '@playwright/test';

/**
 * Types the word a removal's question waits for (`RemovalDialog`) into `question`, so its
 * button that goes ahead works.
 */
export async function typeRemove(question: Locator): Promise<void> {
  await question.getByLabel('Type the word remove to go ahead').fill('remove');
}
