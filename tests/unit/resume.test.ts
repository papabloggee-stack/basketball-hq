import { describe, expect, it } from 'vitest';
import { addShot } from '../../src/db/repo/shots';
import { createTemplate, saveTemplate, scheduleTemplate, setDrillCompleted, workoutTables } from '../../src/db/repo/workouts';
import { pickAfterIndex, pickBackIndex, pickResumeIndex, type LeafState } from '../../src/domain/resume';
import type { TemplateNode } from '../../src/domain/workouts';
import { liveLeaves, progressOf, routeForEntry } from '../../src/ui/homeData';
import { freshDb } from './helpers';

const L = (id: string, completed: boolean, shotRows = 0): LeafState => ({ id, completed, shotRows });

describe('pickResumeIndex (which drill is Resume?)', () => {
  it("Raman's phone: 3PT has shots but is not ticked, Free throws untouched -> Resume = Free throws", () => {
    const leaves = [L('3pt', false, 5), L('ft', false, 0)];
    expect(pickResumeIndex(leaves)).toBe(1);
    expect(pickBackIndex(leaves, 1)).toBe(0); // "Back to 3 point shots" shortcut
  });
  it('nothing touched yet -> first drill', () => expect(pickResumeIndex([L('a', false), L('b', false)])).toBe(0));
  it('first drill ticked, nothing else touched -> second', () => expect(pickResumeIndex([L('a', true), L('b', false)])).toBe(1));
  it('last drill has shots and is not ticked -> stay on it (end of the list)', () => {
    const leaves = [L('a', true, 3), L('b', false, 2)];
    expect(pickResumeIndex(leaves)).toBe(1);
    expect(pickBackIndex(leaves, 1)).toBe(-1);
  });
  it('a skipped earlier drill is offered only after everything later is done', () => {
    expect(pickResumeIndex([L('a', false), L('b', true, 4), L('c', true)])).toBe(0);
    expect(pickResumeIndex([L('a', false), L('b', true, 4), L('c', false)])).toBe(2);
  });
  it('all done -> -1', () => expect(pickResumeIndex([L('a', true), L('b', true)])).toBe(-1));
  it('no drills -> -1', () => expect(pickResumeIndex([])).toBe(-1));
  it('a drill that is ticked but has shots after the resume point does not move it backwards', () => {
    expect(pickResumeIndex([L('a', false, 6), L('b', false, 0), L('c', false, 0)])).toBe(1);
  });
});

describe('pickAfterIndex ("Done with this drill" -> next)', () => {
  it('goes to the next drill that is not done', () => expect(pickAfterIndex([L('a', false), L('b', false), L('c', false)], 'a')).toBe(1));
  it('skips drills already done', () => expect(pickAfterIndex([L('a', false), L('b', true), L('c', false)], 'a')).toBe(2));
  it('wraps to an earlier unfinished drill', () => expect(pickAfterIndex([L('a', false), L('b', false)], 'b')).toBe(0));
  it('-1 when nothing else is left', () => expect(pickAfterIndex([L('a', true), L('b', false)], 'b')).toBe(-1));
});

const nodes = (): TemplateNode[] => [
  { key: 'a', parentKey: null, sortOrder: 10, name: '3 point shots', drillId: null, category: 'three', setSize: 20 },
  { key: 'b', parentKey: null, sortOrder: 20, name: 'Free throws', drillId: null, category: 'ft', setSize: 10 },
];

describe("Home progress for Raman's real state", () => {
  it('3PT 51/108 logged, nothing ticked: Home says drill 2 of 2, Next: Free throws, Resume opens Free throws; Back shortcut = 3PT', async () => {
    const { db, tracker } = await freshDb();
    const tpl = await createTemplate(db, 'Shooting Workout', tracker);
    await saveTemplate(db, tpl.id, { nodes: nodes() }, tracker);
    const { activity, workout, entries } = await scheduleTemplate(db, { templateId: tpl.id, date: '2026-12-11', plannedStartMin: null, plannedDurationMin: null }, tracker);
    const threePt = entries.find((e) => e.name === '3 point shots')!;
    const ft = entries.find((e) => e.name === 'Free throws')!;
    for (const [loc, m, a] of [['sys-loc-3-left-corner', 12, 20], ['sys-loc-3-left-wing', 10, 20], ['sys-loc-3-top', 9, 20], ['sys-loc-3-right-wing', 11, 20], ['sys-loc-3-right-corner', 9, 28]] as const)
      await addShot(db, { date: '2026-12-11', category: 'three', locationId: loc, shotTypeId: null, makes: m, attempts: a, workoutId: workout.id, drillEntryId: threePt.id }, tracker);
    const shots = await db.shotEntries.toArray();
    const all = await workoutTables(db).entries.where('workoutId').equals(workout.id).toArray();
    const p = progressOf(activity, workout, all, shots);
    expect(p.doneTop).toBe(0);
    expect(p.started).toBe(true);
    expect(p.next?.entry.id).toBe(ft.id);
    expect(p.next?.index).toBe(2);
    expect(routeForEntry(p.next?.entry)).toBe(`/track/${ft.id}`);
    expect(p.back?.entry.id).toBe(threePt.id);
    expect(p.agg).toMatchObject({ makes: 51, attempts: 108 });

    // ticking 3PT (the checkbox) leaves Resume on Free throws, and no Back shortcut
    await setDrillCompleted(db, threePt.id, true, tracker);
    const all2 = await workoutTables(db).entries.where('workoutId').equals(workout.id).toArray();
    const p2 = progressOf(activity, workout, all2, shots);
    expect(p2.next?.entry.id).toBe(ft.id);
    expect(p2.back).toBeNull();
    // unticking works (existing behaviour kept) and Resume stays on the drill you are on
    await setDrillCompleted(db, threePt.id, false, tracker);
    const all3 = await workoutTables(db).entries.where('workoutId').equals(workout.id).toArray();
    expect(progressOf(activity, workout, all3, shots).next?.entry.id).toBe(ft.id);
    expect(liveLeaves(all3).map((e) => e.name)).toEqual(['3 point shots', 'Free throws']);
  });
});
