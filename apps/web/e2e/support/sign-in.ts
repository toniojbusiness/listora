// The sign-in screen's first step, as every browser test takes it.
import { errors, expect, type Locator, type Page } from '@playwright/test';

/**
 * Presses "Email me a code" and waits for the code step. Firefox on CI once did not deliver that
 * click: the trace of run 49679216688 shows it made on the button, 80 ms after the page first
 * drew, and the page untouched (nothing sent, the email field still focused). So when the step
 * has not come and the button is still there and idle, it is pressed again, as she would.
 */
export async function askForTheCode(page: Page): Promise<void> {
  const ask = page.getByRole('button', { name: 'Email me a code' });
  const code = page.getByLabel('Code from the email');
  await ask.click();
  for (let again = 0; again < 2 && !(await arrives(code)); again += 1) {
    const idle = (await ask.isVisible()) && (await ask.getAttribute('aria-busy')) !== 'true';
    // The step may come just now, and take the button away: then there is nothing to press.
    if (idle) await ask.click({ timeout: 2_000 }).catch(unlessTimedOut);
  }
  await expect(code).toBeVisible();
}

async function arrives(step: Locator): Promise<boolean> {
  try {
    await step.waitFor({ timeout: 5_000 });
    return true;
  } catch (error) {
    unlessTimedOut(error);
    return false;
  }
}

function unlessTimedOut(error: unknown): void {
  if (!(error instanceof errors.TimeoutError)) throw error;
}
