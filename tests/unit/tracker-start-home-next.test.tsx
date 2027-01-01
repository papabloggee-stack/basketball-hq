// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedTrainingPlan } from '../../src/db/planSeed';
import { addLiftSet } from '../../src/db/repo/lifts';
import { addShot } from '../../src/db/repo/shots';
import { seedDefaults } from '../../src/db/repo/vocab';
import { workoutTables } from '../../src/db/repo/workouts';
import { DbContext } from '../../src/ui/context';
import { HomeScreen } from '../../src/ui/HomeScreen';
import { liveLeaves, pickLaterToday, progressOf, resumeRoute, type TodayItem } from '../../src/ui/homeData';
import { TrackerScreen } from '../../src/ui/TrackerScreen';
import { TrainScreen } from '../../src/ui/TrainScreen';
import { freshDb } from './helpers';

let db: Awaited<ReturnType<typeof freshDb>>['db'];
const at = (time: string, day = 2) => new Date(2027, 0, day, Number(time.slice(0, 2)), Number(time.slice(3)));

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(at('10:00'));
  ({ db } = await freshDb());
  await seedDefaults(db);
  await seedTrainingPlan(db);
});
afterEach(() => { cleanup(); db.close(); vi.useRealTimers(); });

const show = (el: ReactElement) => render(createElement(DbContext.Provider, { value: db }, el));

async function session(key: string) {
  const tb = workoutTables(db);
  const t = (await tb.templates.toArray()).find((x) => x.id.endsWith(':tpl:' + key))!;
  const w = (await tb.workouts.toArray()).find((x) => x.templateId === t.id)!;
  const a = (await tb.activities.get(w.activityId!))!;
  const entries = await tb.entries.where('workoutId').equals(w.id).toArray();
  return { a, w, leaves: liveLeaves(entries), p: progressOf(a, w, entries, await db.shotEntries.toArray(), await db.liftSets.toArray()) };
}
async function today(): Promise<TodayItem[]> {
  const tb = workoutTables(db);
  return (await tb.activities.where('date').equals('2027-01-02').toArray()).map((activity) => ({ activity, workout: null }));
}
const tracker = (id: string, go = vi.fn()) => createElement(TrackerScreen, { drillEntryId: id, date: '2027-01-02', setDate: () => undefined, go });

describe('Start opens the workout tracker', () => {
  it('every seeded session starts on its warm-up in the tracker; a finished one opens for review', async () => {
    const tb = workoutTables(db);
    const workouts = await tb.workouts.toArray();
    expect(workouts).toHaveLength(20);
    for (const w of workouts) {
      const a = (await tb.activities.get(w.activityId!))!;
      const entries = await tb.entries.where('workoutId').equals(w.id).toArray();
      const first = liveLeaves(entries)[0]!;
      expect(first.name).toBe('Warm-up');
      expect(resumeRoute(progressOf(a, w, entries, []))).toBe('/track/' + first.id);
      const done = entries.map((e) => ({ ...e, completed: true }));
      expect(resumeRoute(progressOf(a, w, done, []))).toBe('/track/' + first.id);
      const empty = progressOf(a, w, [], []);
      expect(resumeRoute(empty)).toBe('/schedule');
    }
  });

  it('Train > Today Start opens the selected session; checking and unchecking changes only that drill', async () => {
    const s = await session('t01');
    const go = vi.fn();
    show(createElement(TrainScreen, { go, section: 'today', date: '2027-01-02', setDate: () => undefined }));
    fireEvent.click(await screen.findByTestId('today-start-' + s.a.id));
    expect(go).toHaveBeenCalledWith('/track/' + s.leaves[0]!.id);
    cleanup();

    const before = await db.table('drillEntries').toArray();
    show(tracker(s.leaves[0]!.id, go));
    await screen.findByTestId('checkoff-tracker');
    expect(screen.getByTestId('tracker-title').textContent).toBe('Warm-up');
    expect(screen.queryByTestId('make')).toBeNull();
    expect(await db.table('drillEntries').toArray()).toEqual(before);

    const box = screen.getByRole('checkbox', { name: 'Mark Warm-up done' });
    fireEvent.click(box);
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Mark Warm-up done' }).getAttribute('aria-checked')).toBe('true'));
    expect((await session('t01')).p.next?.entry.name).toBe('Mikan + Reverse Mikan');
    fireEvent.click(screen.getByRole('checkbox', { name: 'Mark Warm-up done' }));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Mark Warm-up done' }).getAttribute('aria-checked')).toBe('false'));

    fireEvent.click(screen.getByTestId('drill-done-next'));
    await waitFor(() => expect(go).toHaveBeenCalledWith('/track/' + s.leaves[1]!.id, true));
    const after = await db.table('drillEntries').toArray();
    expect(after.filter((e) => e.completed).map((e) => e.id)).toEqual([s.leaves[0]!.id]);
    expect(after.filter((e) => e.id !== s.leaves[0]!.id)).toEqual(before.filter((e) => e.id !== s.leaves[0]!.id));
    expect(await db.shotEntries.count()).toBe(0);
  });

  it('shooting and gym drills keep their trackers and logged data; cooldown stays a checklist', async () => {
    const shot = await session('t01');
    const gym = await session('t02');
    await addShot(db, { date: shot.w.date, category: 'finishing', locationId: null, shotTypeId: null, makes: 3, attempts: 5, workoutId: shot.w.id, drillEntryId: shot.leaves[1]!.id });
    await addLiftSet(db, { drillEntryId: gym.leaves[1]!.id, reps: 8, weightKg: 12, done: true });

    show(tracker(shot.leaves[1]!.id));
    await screen.findByTestId('sum-att');
    await waitFor(() => expect(screen.getByTestId('sum-att').textContent).toBe('5'));
    expect(screen.queryByTestId('checkoff-tracker')).toBeNull();
    cleanup();
    show(tracker(gym.leaves[1]!.id));
    await screen.findByTestId('lift-tracker');
    expect(screen.getByTestId('tracker-title').textContent).toBe('Goblet Squat');
    expect((await session('t02')).p.started).toBe(true);
    cleanup();

    const go = vi.fn();
    show(tracker(gym.leaves.at(-1)!.id, go));
    await screen.findByTestId('checkoff-tracker');
    fireEvent.click(screen.getByTestId('drill-done-next'));
    // No earlier drill was finished, so it wraps to the warm-up.
    await waitFor(() => expect(go).toHaveBeenCalledWith('/track/' + gym.leaves[0]!.id, true));
    expect(await db.shotEntries.count()).toBe(1);
    expect(await db.liftSets.count()).toBe(1);
  });
});

describe('Home: Later today', () => {
  it('picks the next upcoming pending item after the current time', async () => {
    const items = (await today()).reverse();
    const title = (time: string) => pickLaterToday(items, at(time))?.activity.title ?? null;
    expect(title('07:00')).toBe('Wake up');
    expect(title('08:00')).toBe('Meal · Breakfast');
    expect(title('10:00')).toBe('Meal · Snack on arrival');
    expect(title('10:10')).toBe('Sat 2 AM: Harper Swerve + Euro');
    expect(title('22:59')).toBe('Lights out');
    expect(title('23:00')).toBeNull();

    const s = await session('t01');
    expect(pickLaterToday(items, at('10:10'), s.a.id)?.activity.title).toBe('Extras');
    const changed = items.map((i) => {
      const a = { ...i.activity };
      if (a.title === 'Meal · Snack on arrival') a.status = 'completed';
      if (a.title === 'Extras') a.status = 'skipped';
      if (a.title === 'Meal · Packed lunch') a.deletedAt = new Date().toISOString();
      return { ...i, activity: a };
    });
    expect(pickLaterToday(changed, at('10:00'), s.a.id)?.activity.title).toBe('Study: биология §26, reading and notes');
    const untimed = items.map((i) => ({ ...i, activity: { ...i.activity, plannedStartMin: null } }));
    expect(pickLaterToday(untimed, at('10:00'))).toBeNull();
    expect(pickLaterToday(items, at('07:00', 3))).toBeNull();
  });

  it('shows the next item at 10:00 and Nothing else today after the last item', async () => {
    const view = show(createElement(HomeScreen, { go: () => undefined }));
    await waitFor(() => expect(screen.getByTestId('home-hero-card').textContent).toContain('Later today: Meal · Snack on arrival · 10:10'));
    expect(screen.getByTestId('home-hero-card').textContent).not.toContain('Wake up');

    vi.setSystemTime(at('12:40'));
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(screen.getByTestId('home-hero-card').textContent).toContain('Later today: Study: биология §26, reading and notes · 12:45'));

    vi.setSystemTime(at('23:30'));
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(screen.getByTestId('home-hero-card').textContent).toContain('Nothing else today'));
    expect(view.container.textContent).not.toContain('Later today:');
  });
});
