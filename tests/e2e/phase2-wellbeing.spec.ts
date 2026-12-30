import { expect, test, type Page } from '@playwright/test';
import { go, openApp, waitSaved } from './helpers';

async function stubShareApis(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __shared: unknown[]; __copied: string[] };
    w.__shared = []; w.__copied = [];
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (d: ShareData) => { w.__shared.push({ title: d.title, text: d.text }); } });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { w.__copied.push(t); } } });
  });
}

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

test('Phase 2: reach Recovery and Fuel, log sleep and a meal, share with RESET and FUEL', async ({ page }) => {
  await stubShareApis(page);
  await openApp(page, '/');

  // Home entry point
  await expect(page.getByTestId('home-sleep')).toHaveText('No sleep logged for last night yet.');
  await page.getByTestId('home-recovery').click();
  await expect(page.getByTestId('recovery-screen')).toBeVisible();

  // Sleep across midnight
  await page.getByTestId('sleep-date').fill(today());
  await page.getByTestId('sleep-bedtime').fill('2330');
  await page.getByTestId('sleep-wake').fill('07:00');
  await page.getByTestId('sleep-wake').blur();
  await expect(page.getByTestId('sleep-duration')).toHaveText('Time asleep: 7h 30m');
  await page.getByTestId('sleep-quality-4').click();
  await page.getByTestId('sleep-soreness-3').click();
  await page.getByTestId('sore-quads').click();
  await page.getByTestId('sleep-energy-3').click();
  await page.getByTestId('sleep-save').click();
  await expect(page.getByTestId('sleep-saved')).toHaveText('Sleep saved.');
  await waitSaved(page);

  // Recovery routine
  await page.getByTestId('routine-item-stretch').click();
  await expect(page.getByTestId('routine-item-stretch')).toBeChecked();
  await waitSaved(page);

  // Reload keeps it
  await page.reload();
  await expect(page.getByTestId('sleep-bedtime')).toHaveValue('23:30');
  await expect(page.getByTestId('routine-item-stretch')).toBeChecked();

  await page.getByTestId('recovery-tab-week').click();
  await expect(page.getByTestId('recovery-week-sleep')).toContainText('Nights logged: 1 of 7');
  await expect(page.getByTestId('recovery-week-sleep')).toContainText('Average sleep: 7h 30m');
  await page.getByTestId('share-reset').click();
  const resetPreview = page.getByTestId('wellbeing-share-preview');
  await expect(resetPreview).toContainText('summary for RESET');
  await expect(resetPreview).toContainText('23:30–07:00, 7h 30m · quality 4/5 · soreness 3/5 · energy 3/5 · sore: Quads');
  await page.getByTestId('wellbeing-share-copy').click();
  await expect(page.getByTestId('wellbeing-share-status')).toContainText('Copied');
  const copied = await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied);
  expect(copied).toHaveLength(1);
  expect(copied[0]).toContain('Routine days with something done: 1 of 7');
  await page.getByTestId('wellbeing-share-send').click();
  expect(await page.evaluate(() => (window as unknown as { __shared: { title: string }[] }).__shared.map((s) => s.title))).toEqual(['Share with RESET']);
  await page.getByTestId('sheet-close').click();

  // Home shows last night
  await go(page, '/');
  await expect(page.getByTestId('home-sleep')).toContainText('Last night: 23:30–07:00 · 7h 30m');

  // More → Fuel
  await go(page, '/more');
  await page.getByTestId('more-fuel').click();
  await expect(page.getByTestId('fuel-screen')).toBeVisible();
  await page.getByTestId('fuel-date').fill(today());
  await page.getByTestId('meal-type-dinner').click();
  await page.getByTestId('meal-time').fill('21:30');
  await page.getByTestId('meal-foods').fill('Pasta with cheese and salad');
  await page.getByTestId('meal-save').click();
  await expect(page.getByTestId('meal-row')).toHaveCount(1);
  await waitSaved(page);
  await expect(page.getByTestId('meal-row')).toContainText('after 21:00');
  await expect(page.getByTestId('meal-row')).not.toContainText('protein');

  // quick-add from recent
  await page.getByTestId('meal-type-breakfast').click();
  await page.getByTestId('meal-foods').fill('Oats with milk, banana');
  await page.getByTestId('meal-time').fill('08:15');
  await page.getByTestId('meal-protein').fill('18');
  await page.getByTestId('meal-save').click();
  await expect(page.getByTestId('meal-row')).toHaveCount(2);
  await expect(page.getByTestId('meal-recent-item').first()).toBeVisible();

  // water
  await page.getByTestId('water-plus').click();
  await page.getByTestId('water-plus').click();
  await expect(page.getByTestId('water-amount')).toHaveText('2 glasses');
  await waitSaved(page);

  await page.reload();
  await expect(page.getByTestId('meal-row')).toHaveCount(2);
  await expect(page.getByTestId('water-amount')).toHaveText('2 glasses');

  await page.getByTestId('fuel-tab-week').click();
  await expect(page.getByTestId('fuel-week-summary')).toContainText('meals: 2');
  await page.getByTestId('share-fuel').click();
  const fuelPreview = page.getByTestId('wellbeing-share-preview');
  await expect(fuelPreview).toContainText('summary for FUEL');
  await expect(fuelPreview).toContainText('Dinners after 21:00: 1');
  await expect(fuelPreview).toContainText('21:30 Dinner: Pasta with cheese and salad');
  await expect(fuelPreview).toContainText('18 g protein (logged)');
  await expect(fuelPreview).toContainText('Average: 2 glasses/day');
  await page.getByTestId('wellbeing-share-copy').click();
  await expect(page.getByTestId('wellbeing-share-status')).toContainText('Copied');
  const copied2 = await page.evaluate(() => (window as unknown as { __copied: string[] }).__copied);
  expect(copied2.at(-1)).toContain('weekly food summary for FUEL');
  
});
