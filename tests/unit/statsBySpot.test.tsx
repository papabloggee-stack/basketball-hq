// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { addShot } from '../../src/db/repo/shots';
import { seedDefaults } from '../../src/db/repo/vocab';
import { createSaveTracker } from '../../src/db/saveTracker';
import { DbContext } from '../../src/ui/context';
import { StatsScreen } from '../../src/ui/StatsScreen';
import { CourtScreen } from '../../src/ui/CourtScreen';
import { freshDb } from './helpers';

afterEach(cleanup);

/** Raman's real by-spot numbers from his phone screenshots (11 Dec 2026), all on one day of the week. */
export const RAMAN_SPOTS: [string, 'three' | 'finishing', number, number][] = [
  ['sys-loc-fin-right', 'finishing', 94, 100],
  ['sys-loc-fin-left', 'finishing', 88, 100],
  ['sys-loc-fin-middle', 'finishing', 92, 100],
  ['sys-loc-3-right-corner', 'three', 39, 78],
  ['sys-loc-3-right-wing', 'three', 43, 70],
  ['sys-loc-3-left-corner', 'three', 46, 70],
  ['sys-loc-3-left-wing', 'three', 28, 70],
  ['sys-loc-3-top', 'three', 27, 70],
];
const DAY = '2026-12-11';

async function ramanDb() {
  const { db } = await freshDb();
  const t = createSaveTracker();
  await seedDefaults(db);
  for (const [loc, category, makes, attempts] of RAMAN_SPOTS) await addShot(db, { date: DAY, category, locationId: loc, shotTypeId: null, makes, attempts }, t);
  return db;
}

/** Make the spot-name list arrive AFTER the shots (what happens on a slow phone). */
function slowLocations<T extends { shotLocations: { toArray: () => Promise<unknown[]> } }>(db: T, ms: number) {
  const orig = db.shotLocations.toArray.bind(db.shotLocations);
  db.shotLocations.toArray = (async () => { await new Promise((r) => setTimeout(r, ms)); return orig(); }) as never;
}

function bySpotRows() {
  const tbl = screen.getByTestId('by-location');
  return [...tbl.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent!.replace(/small/, '').trim()));
}

describe('Stats > By spot (Raman 11 Dec: 7 ghost "Unknown" rows)', () => {
  it('shows each spot exactly once, never an "Unknown" row, even if the spot names load after the shots', async () => {
    const db = await ramanDb();
    slowLocations(db as never, 80);
    render(createElement(DbContext.Provider, { value: db }, createElement(StatsScreen, { date: DAY, setDate: () => undefined })));
    await waitFor(() => expect(screen.queryAllByText('Paint right side').length).toBe(1), { timeout: 3000 });
    const rows = bySpotRows();
    expect(rows.some((r) => r[0] === 'Unknown')).toBe(false);
    expect(rows).toHaveLength(8);
    expect(new Set(rows.map((r) => r[0])).size).toBe(8);
    const byName = Object.fromEntries(rows.map((r) => [r[0], r[1]]));
    expect(byName['Paint right side']).toContain('94/100');
    expect(byName['Paint left side']).toContain('88/100');
    expect(byName['Paint middle']).toContain('92/100');
    expect(byName['Right corner 3']).toContain('39/78');
    expect(byName['Right wing 3']).toContain('43/70');
    expect(byName['Left corner 3']).toContain('46/70');
    expect(byName['Left wing 3']).toContain('28/70');
    expect(byName['Top of the key 3']).toContain('27/70');
  });

  it('totals are single-counted: 3PT 183/358, Finishing 274/300, volume 658', async () => {
    const db = await ramanDb();
    render(createElement(DbContext.Provider, { value: db }, createElement(StatsScreen, { date: DAY, setDate: () => undefined })));
    await waitFor(() => expect(screen.getByTestId('stat-three').textContent).toContain('183/358'));
    expect(screen.getByTestId('stat-finishing').textContent).toContain('274/300');
    expect(screen.getByTestId('stat-volume').textContent).toContain('658');
    expect(screen.getByTestId('stat-volume').textContent).toContain('457 made');
  });

  it('a shot row pointing at a spot id that does not exist is still shown (once, as "Unknown spot"), never hidden or duplicated', async () => {
    const db = await ramanDb();
    await addShot(db, { date: DAY, category: 'three', locationId: 'ghost-id-1', shotTypeId: null, makes: 3, attempts: 5 }, createSaveTracker());
    await addShot(db, { date: DAY, category: 'three', locationId: 'ghost-id-2', shotTypeId: null, makes: 1, attempts: 5 }, createSaveTracker());
    render(createElement(DbContext.Provider, { value: db }, createElement(StatsScreen, { date: DAY, setDate: () => undefined })));
    await waitFor(() => expect(screen.getByTestId('stat-three').textContent).toContain('187/368'));
    const rows = bySpotRows();
    expect(rows).toHaveLength(10);
    expect(rows.filter((r) => r[0]!.startsWith('Unknown spot'))).toHaveLength(2);
  });

  it('Court (Stats > Shooting) totals match: 3PT 183/358 for the day', async () => {
    const db = await ramanDb();
    render(createElement(DbContext.Provider, { value: db }, createElement(CourtScreen, { date: DAY, setDate: () => undefined, onLogSpot: () => undefined })));
    await waitFor(() => expect(screen.getByTestId('court-attempts').textContent).toBe('358'));
    expect(screen.getByTestId('court-made').textContent).toBe('183');
  });
});

describe('Share with APEX summary uses the same spot names (Raman 11 Dec numbers)', () => {
  it('lists every real spot by name with his numbers, no "Unknown", nothing doubled', async () => {
    const { loadSummaryData } = await import('../../src/share/load');
    const { buildApexSummary } = await import('../../src/share/summary');
    const db = await ramanDb();
    const text = buildApexSummary(await loadSummaryData(db), { from: '2026-12-05', to: '2026-12-11' });
    expect(text).not.toMatch(/Unknown/);
    for (const line of ['Paint right side', 'Paint left side', 'Paint middle', 'Right corner 3', 'Right wing 3', 'Left corner 3', 'Left wing 3', 'Top of the key 3'])
      expect(text.split(line).length - 1, line).toBe(1); // each spot named once
    expect(text).toContain('94/100');
    expect(text).toContain('183/358');
  });
});
