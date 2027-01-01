/**
 * Preloaded APEX plan for Sat 2 – Sun 10 Jan 2027 (approved by Raman).
 *
 * Rules:
 *  - Runs once per plan id. A marker row in `settings` records that the plan was seeded; after that the seed never runs
 *    again, so items Raman edits, moves, logs or deletes stay exactly as he left them (deleted items are not re-created).
 *  - Insert-only: a row is written only if no row with that id exists (live or deleted). Nothing existing is updated or removed.
 *  - No schema change: everything goes into existing tables (drills, workoutTemplates, workouts, drillEntries, activities, settings).
 *  - Deterministic ids starting with "apex-2027-01-02:" so seeded rows can be labelled "From APEX" and two tabs seeding at the
 *    same moment cannot create duplicates.
 */
import type { Table } from 'dexie';
import type { BhqDb } from './db';
import { weekStartOf } from '../domain/dates';
import type { Activity, Drill, DrillEntry, TemplateNode, Workout, WorkoutTemplate } from '../domain/workouts';
import { PLAN_DRILLS, PLAN_ID, PLAN_ITEMS, PLAN_MOBILITY, PLAN_TEMPLATES, type PlanItem } from './planJan2027Data';

export const PLAN_SEED_KEY = `planSeed:${PLAN_ID}`;
export const PLAN_ID_PREFIX = `${PLAN_ID}:`;
export const isPlanRecordId = (id: string | null | undefined): boolean => typeof id === 'string' && id.startsWith(PLAN_ID_PREFIX);

export interface PlanSeedMarker {
  planId: string;
  seededAt: string;
  counts: Record<string, number>;
}

const pad = (n: number) => String(n).padStart(2, '0');
export const planDate = (day: number) => `2027-01-${pad(day)}`;
const drillId = (n: number) => `${PLAN_ID_PREFIX}drill:${pad(n)}`;
const templateId = (key: string) => `${PLAN_ID_PREFIX}tpl:${key}`;

/** Title shown in the timeline. Meals get a "Meal · " prefix so they read clearly between sessions. */
export function planItemTitle(item: PlanItem, templateName?: string): string {
  if (item.kind === 'session' && templateName) return templateName;
  return item.kind === 'meal' ? `Meal · ${item.title}` : item.title;
}

function planNote(item: PlanItem): string {
  const when = item.time === 'Afternoon' ? 'Afternoon' : `${item.approx ? 'about ' : ''}${item.time}`;
  return `From APEX · ${when} · ${item.text}`;
}

export interface PlanSeedResult {
  seeded: boolean;
  inserted: Record<string, number>;
}

/** Seed the plan once. Safe to call on every app start. */
export async function seedTrainingPlan(db: BhqDb): Promise<PlanSeedResult> {
  const settings = db.table('settings');
  if (await settings.get(PLAN_SEED_KEY)) return { seeded: false, inserted: {} };
  const drills = db.table('drills') as Table<Drill, string>;
  const templates = db.table('workoutTemplates') as Table<WorkoutTemplate, string>;
  const workouts = db.table('workouts') as Table<Workout, string>;
  const entries = db.table('drillEntries') as Table<DrillEntry, string>;
  const activities = db.table('activities') as Table<Activity, string>;

  return db.transaction('rw', [settings, drills, templates, workouts, entries, activities], async () => {
    if (await settings.get(PLAN_SEED_KEY)) return { seeded: false, inserted: {} };
    const ts = new Date().toISOString();
    const base = () => ({ createdAt: ts, updatedAt: ts, deletedAt: null, deleteBatchId: null });
    const inserted: Record<string, number> = {};
    const addMissing = async <T extends { id: string }>(table: Table<T, string>, rows: T[], name: string) => {
      const have = await table.bulkGet(rows.map((r) => r.id));
      const fresh = rows.filter((_, i) => !have[i]);
      if (fresh.length) await table.bulkAdd(fresh);
      inserted[name] = fresh.length;
    };

    await addMissing(drills, PLAN_DRILLS.map((d): Drill => ({
      ...base(), id: drillId(d.n), name: d.name, description: d.description, category: d.category, setSize: d.setSize,
      tags: [...d.tags], statFields: [...d.statFields], kind: d.kind, group: d.group, ...(d.lift ? { lift: { ...d.lift } } : {}),
    })), 'drills');

    const drillByN = new Map(PLAN_DRILLS.map((d) => [d.n, d]));
    const tplRows: WorkoutTemplate[] = PLAN_TEMPLATES.map((t) => ({
      ...base(), id: templateId(t.key), name: t.name, description: t.description, version: 1, category: t.category, targetMinutes: t.minutes,
      nodes: t.nodes.map((n, i): TemplateNode => {
        const lib = n.drill !== undefined ? drillByN.get(n.drill) : undefined;
        const node: TemplateNode = {
          key: `${t.key}-n${i}`, parentKey: null, sortOrder: (i + 1) * 10, name: n.name,
          drillId: lib ? drillId(lib.n) : null,
          category: lib ? lib.category : null,
          setSize: lib ? lib.setSize : 10,
          notes: n.notes,
          statFields: lib ? [...lib.statFields] : [],
        };
        if (lib) {
          node.kind = lib.kind;
          node.group = lib.group;
          const lift = n.lift ?? lib.lift;
          if (lift) node.lift = { ...lift };
        } else {
          node.kind = n.kind ?? 'skill';
          if (n.targetMinutes) node.targetMinutes = n.targetMinutes;
        }
        return node;
      }),
    }));
    await addMissing(templates, tplRows, 'templates');
    const tplByKey = new Map(PLAN_TEMPLATES.map((t, i) => [t.key, tplRows[i]!]));

    const woRows: Workout[] = [];
    const entryRows: DrillEntry[] = [];
    const actRows: Activity[] = [];
    for (const item of PLAN_ITEMS) {
      const date = planDate(item.day);
      const actId = `${PLAN_ID_PREFIX}act:${pad(item.day)}:${pad(item.idx)}`;
      const sortOrder = item.start === null ? item.order : item.start * 1000 + item.order;
      if (item.kind === 'mobility') {
        actRows.push({
          ...base(), id: actId, weekStart: weekStartOf(date), date, typeId: 'custom', title: PLAN_MOBILITY.title,
          plannedStartMin: item.start, plannedDurationMin: item.dur, status: 'planned', completedAt: null,
          notes: `${planNote(item)} ${PLAN_MOBILITY.extra}`, sortOrder, workoutId: null, rescheduledFromDate: null,
          steps: PLAN_MOBILITY.steps.map((title, i) => ({ id: `${actId}:s${i + 1}`, title, done: false })),
        });
        continue;
      }
      if (item.kind === 'session' && item.tpl) {
        const tpl = tplByKey.get(item.tpl)!;
        const plan = PLAN_TEMPLATES.find((t) => t.key === item.tpl)!;
        const workoutId = `${PLAN_ID_PREFIX}wo:${pad(item.day)}:${item.tpl}`;
        woRows.push({
          ...base(), id: workoutId, date, title: tpl.name, activityId: actId, status: 'planned', completedAt: null,
          notes: planNote(item), templateId: tpl.id, templateName: tpl.name, templateVersion: 1, category: tpl.category,
        });
        tpl.nodes.forEach((n, i) => {
          entryRows.push({
            ...base(), id: `${workoutId}:e${pad(i)}`, workoutId, parentId: null, sortOrder: n.sortOrder, name: n.name, drillId: n.drillId,
            completed: false, completedAt: null, notes: n.notes ?? '', tracksShooting: n.category !== null, defaultCategory: n.category,
            targetAttempts: n.setSize, statFields: [...(n.statFields ?? [])], statValues: {},
            ...(n.kind ? { kind: n.kind } : {}), ...(n.group ? { group: n.group } : {}),
            ...(n.lift ? { lift: { ...n.lift } } : {}), ...(n.targetMinutes ? { targetMinutes: n.targetMinutes } : {}),
          });
        });
        actRows.push({
          ...base(), id: actId, weekStart: weekStartOf(date), date, typeId: 'sys-act-workout', title: tpl.name,
          plannedStartMin: item.start ?? plan.start, plannedDurationMin: item.dur ?? plan.duration, status: 'planned', completedAt: null,
          notes: planNote(item), sortOrder, workoutId, rescheduledFromDate: null,
        });
        continue;
      }
      actRows.push({
        ...base(), id: actId, weekStart: weekStartOf(date), date, typeId: `plan-${item.kind}`, title: planItemTitle(item),
        plannedStartMin: item.start, plannedDurationMin: item.dur, status: 'planned', completedAt: null,
        notes: planNote(item), sortOrder, workoutId: null, rescheduledFromDate: null,
      });
    }
    await addMissing(workouts, woRows, 'workouts');
    await addMissing(entries, entryRows, 'drillEntries');
    await addMissing(activities, actRows, 'activities');

    const marker: PlanSeedMarker = { planId: PLAN_ID, seededAt: ts, counts: inserted };
    await settings.put({ key: PLAN_SEED_KEY, value: marker });
    return { seeded: true, inserted };
  });
}
