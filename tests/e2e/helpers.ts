import { expect, type Page } from '@playwright/test';

export async function openApp(page: Page, hash = '/log') {
  await page.goto(`/#${hash}`);
  await expect(page.getByTestId('app-shell')).toBeVisible();
}

/** Navigate by hash route (PIXEL nav: Log/Court/Data live under Stats/More, not as tabs). */
export async function go(page: Page, hash: string) {
  // Retry if the page is mid-reload (e.g. right after an app update swaps the service worker).
  for (let i = 0; ; i++) {
    try {
      await page.waitForLoadState('domcontentloaded');
      await expect(page.getByTestId('app-shell')).toBeVisible();
      await page.evaluate((h) => { location.hash = h; }, hash);
      break;
    } catch (e) {
      if (i >= 4 || !String(e).includes('Execution context was destroyed')) throw e;
      await page.waitForTimeout(300);
    }
  }
  await expect(page.getByTestId('app-shell')).toBeVisible();
}

export async function waitSaved(page: Page) {
  await expect(page.getByTestId('save-status')).toHaveAttribute('data-status', 'saved');
}

export async function logSet(
  page: Page,
  o: { date?: string; cat: 'three' | 'mid' | 'ft' | 'finishing'; loc?: string; makes: string; attempts: string; contested?: 'yes' | 'no' },
) {
  await go(page, '/log');
  if (o.date) await page.getByTestId('log-date').fill(o.date);
  await page.getByTestId(`cat-${o.cat}`).click();
  if (o.loc) await page.getByTestId('log-location').selectOption({ label: o.loc });
  if (o.contested) await page.getByTestId(`contested-${o.contested}`).click();
  await page.getByTestId('log-makes').fill(o.makes);
  await page.getByTestId('log-attempts').fill(o.attempts);
  await page.getByTestId('log-save').click();
}

/** delta = expected change in entry rows (0 when the set merges into an existing same-spot entry). */
export async function addSetAndWait(page: Page, o: Parameters<typeof logSet>[1], delta = 1) {
  await go(page, '/log');
  if (o.date) await page.getByTestId('log-date').fill(o.date);
  const date = await page.getByTestId('log-date').inputValue();
  await expect(page.getByTestId('entries')).toHaveAttribute('data-date', date);
  const before = await page.getByTestId('entry').count();
  await logSet(page, { ...o, date: undefined });
  await expect(page.getByTestId('log-error')).toHaveCount(0);
  await waitSaved(page);
  await expect(page.getByTestId('entry')).toHaveCount(before + delta);
}

/** Wait until a service worker controls the page (needed for offline/update tests). */
export async function waitForSwControl(page: Page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}
