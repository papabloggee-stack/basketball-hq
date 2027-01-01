import { useLiveQuery } from 'dexie-react-hooks';
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { fitRadius, onCourt, performanceBand, spotState, spotStats, type SpotState, type SpotStat } from '../domain/court';
import { todayLocal } from '../domain/dates';
import { aggregate, formatPct, isSmallSample } from '../domain/stats';
import { CATEGORY_LABEL, type ShotCategory, type ShotEntry, type ShotLocation, type ShotType } from '../domain/types';
import { kindOf, type DrillEntry, type Workout } from '../domain/workouts';
import { LiftTracker } from './LiftTracker';
import { CheckoffTracker } from './CheckoffTracker';
import { validateCounts } from '../domain/validation';
import { friendlyMessage } from '../db/errors';
import { type ShotKey } from '../db/repo/shots';
import { updateSettings } from '../db/repo/settings';
import { pickAfterIndex } from '../domain/resume';
import { setDrillCompleted, setDrillEntrySetSize, workoutTables } from '../db/repo/workouts';
import { createTapQueue } from '../db/tapQueue';
import { useDb } from './context';
import { isCheckoff, liveLeaves, routeForEntry } from './homeData';
import { Check, ListChecks, MapPin, Pencil, RefreshCw, Share2, Sun, Undo2, ChevronRight } from './icons';
import { SetSizePicker, Sheet, Toast } from './kit';
import { typesFor } from './LogScreen';
import { buzz, getCourtMode, HAPTICS, setCourtMode, useSettings } from './settingsHooks';

const CATS: ShotCategory[] = ['three', 'mid', 'finishing', 'ft'];

/** v3.2 §16.2: finishing paint zones use short names Left / Middle / Right on the court and in the spot list. */
export function shortSpotName(loc: { id: string; name: string }): string {
  if (loc.id === 'sys-loc-fin-left' || /^paint left/i.test(loc.name)) return 'Left';
  if (loc.id === 'sys-loc-fin-middle' || /^paint middle/i.test(loc.name)) return 'Middle';
  if (loc.id === 'sys-loc-fin-right' || /^paint right/i.test(loc.name)) return 'Right';
  return loc.name;
}
const GUARD_MS = 800;
const FLASH_MS = 600;
const PCT_LABEL: Record<ShotCategory, string> = { three: '3PT %', mid: 'MID %', finishing: 'FIN %', ft: 'FT %' };
const PX = 3.5; // court units (2/ft) -> PIXEL viewBox px (7/ft)

/**
 * Shooting tracker (DESIGN-SPEC §9.5): court + summary + editable table + pinned quick-log bar.
 * Quick session: drillEntryId undefined (rows with no workout/drill on the chosen date).
 * Drill mode: rows keyed to that drill entry of a scheduled workout.
 */
type TrackerProps = { drillEntryId?: string; date: string; setDate: (d: string) => void; go?: (route: string, replace?: boolean) => void; onShareWorkout?: (workoutId: string) => void };

/** Route #/track[/<drillEntryId>]: the set logger for a gym lift (FSE-5), a checklist for check-off drills, else the shooting tracker. */
export function TrackerScreen(props: TrackerProps) {
  const db = useDb();
  const id = props.drillEntryId;
  const res = useLiveQuery(async () => ({ id, e: id ? ((await workoutTables(db).entries.get(id)) as DrillEntry | undefined) : undefined }), [id]);
  if (id && (!res || res.id !== id)) return <p className="meta screen" data-testid="tracker-loading">Loading…</p>;
  if (res?.e && kindOf(res.e) === 'lift') return <LiftTracker drillEntryId={id!} go={props.go} onShareWorkout={props.onShareWorkout} />;
  if (res?.e && isCheckoff(res.e)) return <CheckoffTracker key={id} drillEntryId={id!} go={props.go} />;
  return <ShotTracker {...props} />;
}

function ShotTracker(props: TrackerProps) {
  const db = useDb();
  const settings = useSettings();
  const queue = useMemo(() => createTapQueue(db), [db]);
  const qState = useSyncExternalStore((cb) => queue.subscribe(cb), () => `${queue.pending}|${queue.failedCount}|${queue.canUndo}`);
  const tb = workoutTables(db);

  const drill = useLiveQuery(() => (props.drillEntryId ? tb.entries.get(props.drillEntryId) : undefined), [props.drillEntryId]) as DrillEntry | undefined;
  const workout = useLiveQuery(() => (drill ? tb.workouts.get(drill.workoutId) : undefined), [drill?.workoutId]) as Workout | undefined;
  const drillMode = !!props.drillEntryId;
  // Other drills of this workout: where "Done with this drill" will take you.
  const siblings = useLiveQuery(() => (drill ? tb.entries.where('workoutId').equals(drill.workoutId).toArray() : []), [drill?.workoutId], [] as DrillEntry[]);
  const nextDrill = useMemo(() => {
    if (!drill) return null;
    const leaves = liveLeaves(siblings);
    const i = pickAfterIndex(leaves.map((l) => ({ id: l.id, completed: l.completed, shotRows: 0 })), drill.id);
    return i < 0 ? null : leaves[i]!;
  }, [siblings, drill]);
  const date = drillMode ? (workout?.date ?? props.date) : props.date;

  const [quickCat, setQuickCat] = useState<ShotCategory>('three');
  const category: ShotCategory = drillMode ? (drill?.defaultCategory ?? 'three') : quickCat;
  const setSize = drillMode ? (drill?.targetAttempts ?? 10) : settings.setSizeByCategory[category] ?? 10;

  const locations = useLiveQuery(() => db.shotLocations.orderBy('sortOrder').toArray(), [], [] as ShotLocation[]);
  const types = useLiveQuery(() => db.shotTypes.orderBy('sortOrder').filter((t) => !t.deletedAt).toArray(), [], [] as ShotType[]);
  const res = useLiveQuery(async () => ({ k: `${date}|${props.drillEntryId ?? ''}`, rows: await db.shotEntries.where('date').equals(date).toArray() }), [date, props.drillEntryId]);
  const loaded = res?.k === `${date}|${props.drillEntryId ?? ''}`;
  const rows: ShotEntry[] = useMemo(() => (loaded ? res.rows : []).filter(
    (r) => !r.deletedAt && r.context === 'practice' && r.category === category &&
      (drillMode ? r.drillEntryId === props.drillEntryId : r.drillEntryId === null && r.workoutId === null),
  ), [res, loaded, category, drillMode, props.drillEntryId]);

  const usedLoc = useMemo(() => new Set(rows.map((r) => r.locationId)), [rows]);
  const spotsLocs = useMemo(() => locations.filter((l) => (l.defaultCategory ?? 'three') === category && (!l.deletedAt || usedLoc.has(l.id))), [locations, category, usedLoc]);
  const spots = useMemo(() => spotStats(rows, spotsLocs, category), [rows, spotsLocs, category]);
  const total = useMemo(() => aggregate(rows), [rows]);
  const rowsByLoc = useMemo(() => {
    const m = new Map<string, ShotEntry[]>();
    for (const r of rows) { const k = r.locationId ?? ''; const l = m.get(k); if (l) l.push(r); else m.set(k, [r]); }
    return m;
  }, [rows]);

  const [shotTypeId, setShotTypeId] = useState<string>('');
  const [contested, setContested] = useState<boolean>(false); // Open by default in workouts (PIXEL §9.5.3)
  const [hand, setHand] = useState<'R' | 'L'>('R');
  const [takeoff, setTakeoff] = useState<'1-foot' | '2-foot'>('2-foot');
  const [tired, setTired] = useState<boolean>(false);
  const [shotStyle, setShotStyle] = useState<'catch-shoot' | 'off-dribble' | 'off-movement'>('catch-shoot');
  const [courtGlare, setCourtGlare] = useState<boolean>(() => getCourtMode());
  const [repeatOrder, setRepeatOrder] = useState<string[] | null>(null);
  const [celebrating, setCelebrating] = useState<boolean>(false);
  const [drillBanner, setDrillBanner] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [setTaps, setSetTaps] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [sizeSheet, setSizeSheet] = useState(false);
  const spotTableRef = useRef<HTMLDivElement>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAutoAdvanceRef = useRef<{ at: number; toId: string | null }>({ at: 0, toId: null });
  const [guard, setGuard] = useState<{ until: number; name: string } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const guardTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [, forceTick] = useState(0);
  const guardActive = !!guard && Date.now() < guard.until;

  // Last session's spots for one-tap "Repeat last spots" (APEX §2)
  const lastSessionSpots = useLiveQuery(async () => {
    const all = await db.shotEntries.where('category').equals(category).toArray();
    const prior = all
      .filter((r) => !r.deletedAt && r.locationId && r.attempts > 0 && (r.date < date || (drillMode && r.drillEntryId !== props.drillEntryId)))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
    if (!prior.length) return [] as string[];
    const lastDate = prior[0]!.date;
    const seen: string[] = [];
    for (const r of prior) {
      if (r.date !== lastDate) break;
      if (r.locationId && !seen.includes(r.locationId)) seen.push(r.locationId);
    }
    return seen;
  }, [db, category, date, drillMode, props.drillEntryId], [] as string[]);

  const typeOptions = typesFor(category, types);
  useEffect(() => {
    setShotTypeId(category === 'ft' ? 'sys-type-free-throw' : (typeOptions[0]?.id ?? ''));
    setContested(false);
    setSelected(null);
    setSetTaps(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, types.length]);

  // Default selection: first spot with no data (else the first spot).
  useEffect(() => {
    if (!loaded || !spots.length) return;
    if (!selected || !spots.some((s) => s.location.id === selected)) {
      // A sub-drill named after a spot (e.g. "Left corner") opens on that spot.
      const nm = drill?.name.trim().toLowerCase() ?? '';
      const named = nm ? spots.find((s) => s.location.name.toLowerCase().startsWith(nm)) : undefined;
      setSelected((named ?? spots.find((s) => s.agg.attempts === 0) ?? spots[0]!).location.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, spots.length, category, selected, drill?.name]);

  const sel = spots.find((s) => s.location.id === selected) ?? null;
  const keyFor = useCallback((locationId: string): ShotKey => ({
    date, context: 'practice', workoutId: drillMode ? (drill?.workoutId ?? null) : null, drillEntryId: drillMode ? props.drillEntryId! : null,
    category, locationId, shotTypeId: shotTypeId || null, contested: category === 'ft' ? null : contested,
    hand: category === 'finishing' ? hand : null,
    takeoff: category === 'finishing' ? takeoff : null,
    tired: category === 'ft' ? tired : null,
    shotStyle: category === 'three' || category === 'mid' ? shotStyle : null,
  }), [date, drillMode, drill?.workoutId, props.drillEntryId, category, shotTypeId, contested, hand, takeoff, tired, shotStyle]);
  const selectSpot = useCallback((id: string) => { setSelected(id); setSetTaps(0); }, []);

  const showToast = (text: string) => {
    setToast(text);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 6000);
  };
  const nextSpot = (from = selected, opts?: { auto?: boolean }): string | null => {
    const base = spots.map((s) => s.location.id);
    const order = repeatOrder && repeatOrder.length ? [...repeatOrder.filter((id) => base.includes(id)), ...base.filter((id) => !repeatOrder.includes(id))] : base;
    const i = order.indexOf(from ?? '');
    const after = [...order.slice(i + 1), ...order.slice(0, i + 1)];
    const target = after.find((id) => spots.find((s) => s.location.id === id)?.agg.attempts === 0 && id !== from) ?? after[0] ?? null;
    setSelected(target);
    setSetTaps(0);
    if (opts?.auto && target && target !== from) {
      lastAutoAdvanceRef.current = { at: Date.now(), toId: target };
      const nm = spots.find((s) => s.location.id === target)?.location.name ?? '';
      setGuard({ until: Date.now() + GUARD_MS, name: nm });
      if (guardTimer.current) clearTimeout(guardTimer.current);
      guardTimer.current = setTimeout(() => { setGuard(null); forceTick((n) => n + 1); }, GUARD_MS + 20);
      setFlash(target);
      if (flashTimer.current) clearTimeout(flashTimer.current);
      flashTimer.current = setTimeout(() => setFlash(null), FLASH_MS);
    }
    return spots.find((s) => s.location.id === target)?.location.name ?? null;
  };
  const onManualNextSpot = () => {
    const recent = lastAutoAdvanceRef.current;
    // v3.2 §16.6: within 800ms of an auto-advance, Next spot is ignored (the button is dimmed and says "Moved to <spot>").
    if (guard && Date.now() < guard.until) return;
    if (recent.toId && recent.toId === selected && setTaps === 0 && Date.now() - recent.at < 1500) {
      lastAutoAdvanceRef.current = { at: 0, toId: null };
      return;
    }
    lastAutoAdvanceRef.current = { at: 0, toId: null };
    nextSpot();
  };
  const selectHand = (nextHand: 'R' | 'L') => {
    setHand(nextHand);
    if (category === 'finishing') {
      if (nextHand === 'L' && (!shotTypeId || shotTypeId === 'sys-type-layup-right')) {
        setShotTypeId('sys-type-layup-left');
      } else if (nextHand === 'R' && (!shotTypeId || shotTypeId === 'sys-type-layup-left')) {
        setShotTypeId('sys-type-layup-right');
      }
    }
  };

  function applyRepeatLastSpots() {
    if (!lastSessionSpots.length) return;
    setRepeatOrder(lastSessionSpots);
    const first = lastSessionSpots.find((id) => spots.some((s) => s.location.id === id));
    if (first) { setSelected(first); setSetTaps(0); }
    showToast(`Loaded ${lastSessionSpots.length} spot${lastSessionSpots.length === 1 ? '' : 's'} from last session`);
  }

  async function tap(kind: 'make' | 'miss') {
    if (!sel) return;
    buzz(settings.vibration, kind === 'make' ? HAPTICS.make : HAPTICS.miss);
    setErr(null);
    const name = sel.location.name;
    const taps = setTaps + 1;
    setSetTaps(taps);
    const p = queue.tap(keyFor(sel.location.id), { kind }, `${kind === 'make' ? 'Make' : 'Miss'} · ${name}`);
    p.catch((e) => setErr(friendlyMessage(e)));
    if (taps >= setSize && settings.setSizeByCategory) {
      await queue.idle();
      const after = await db.shotEntries.where('date').equals(date).toArray();
      const a = aggregate(after.filter((r) => !r.deletedAt && r.locationId === sel.location.id && r.category === category && (drillMode ? r.drillEntryId === props.drillEntryId : r.drillEntryId === null && r.workoutId === null)));
      buzz(settings.vibration, HAPTICS.setComplete);
      const nextName = nextSpot(sel.location.id, { auto: true });
      showToast(nextName && nextName !== name ? `${name} ${a.makes}/${a.attempts} saved → ${nextName}` : `${name} ${a.makes}/${a.attempts} saved`);
    }
  }
  async function enterSet(makes: number | null) {
    if (!sel) return;
    setSheet(false);
    setErr(null);
    try {
      if (makes === null) {
        await queue.tap(keyFor(sel.location.id), { kind: 'clear' }, `Clear · ${sel.location.name}`);
        showToast(`${sel.location.name} cleared (no data)`);
        nextSpot(sel.location.id, { auto: true });
      } else {
        await queue.tap(keyFor(sel.location.id), { kind: 'set', makes, attempts: setSize }, `Set · ${sel.location.name}`);
        const nextName = nextSpot(sel.location.id, { auto: true });
        showToast(nextName && nextName !== sel.location.name ? `${sel.location.name} ${makes}/${setSize} saved → ${nextName}` : `${sel.location.name} ${makes}/${setSize} saved`);
      }
    } catch (e) { setErr(friendlyMessage(e)); }
  }
  /** Tick this drill and open the next one that is not done (or go back to Home when none is left). Replaces the history entry so Back doesn't walk through every drill. */
  async function doneNext() {
    if (!drill || !props.drillEntryId) return;
    setErr(null);
    try {
      await queue.idle(); // any shots / table edits still being written
      await setDrillCompleted(db, drill.id, true);
      const leaves = liveLeaves(await tb.entries.where('workoutId').equals(drill.workoutId).toArray());
      const i = pickAfterIndex(leaves.map((l) => ({ id: l.id, completed: l.completed, shotRows: 0 })), drill.id);
      if (i < 0) {
        buzz(settings.vibration, HAPTICS.workoutComplete);
        setCelebrating(true);
      } else {
        buzz(settings.vibration, HAPTICS.setComplete);
        setDrillBanner(`${drill.name} complete → ${leaves[i]!.name}`);
        setTimeout(() => {
          setDrillBanner(null);
          props.go?.(routeForEntry(leaves[i]), true);
        }, 1800);
      }
    } catch (e) { setErr(friendlyMessage(e)); }
  }
  async function untick() {
    if (!drill) return;
    setErr(null);
    try { await setDrillCompleted(db, drill.id, false); showToast(`${drill.name} unticked`); } catch (e) { setErr(friendlyMessage(e)); }
  }
  async function undo() {
    setErr(null);
    const r = await queue.undo().catch((e) => { setErr(friendlyMessage(e)); return null; });
    if (r) {
      buzz(settings.vibration, HAPTICS.undo);
      setSetTaps((n) => Math.max(0, n - 1));
      // v3.2 §16.6: undo returns the active spot to the spot that was undone.
      if (r.key.locationId && spots.some((s) => s.location.id === r.key.locationId)) { setSelected(r.key.locationId); setGuard(null); lastAutoAdvanceRef.current = { at: 0, toId: null }; }
      showToast(`Undone: ${r.label}`);
    }
  }
  async function changeSetSize(n: number) {
    if (drillMode && props.drillEntryId) await setDrillEntrySetSize(db, props.drillEntryId, n);
    else await updateSettings(db, { setSizeByCategory: { ...settings.setSizeByCategory, [category]: n } });
  }

  // Desktop keys: M make, X miss, Z undo, arrows change spot.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT' || sheet) return;
      if (e.key === 'm' || e.key === 'M') void tap('make');
      else if (e.key === 'x' || e.key === 'X') void tap('miss');
      else if (e.key === 'z' || e.key === 'Z') void undo();
      else if (e.key === 'ArrowRight') nextSpot();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // v3.2 §16.3: when the active spot changes, bring its court zone and list row into view between header and dock.
  useEffect(() => {
    if (!selected) return;
    const t = window.setTimeout(() => revealActiveSpot(), 60);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, category]);

  // The dock grows when the finishing toggles / NOW row appear after the first shot, which can push the active row
  // under the dock without the spot changing. Re-reveal whenever the scroll area or dock is resized.
  useEffect(() => {
    const root = scrollRef.current;
    if (!root || typeof ResizeObserver === 'undefined') return;
    const dock = root.parentElement?.querySelector<HTMLElement>('[data-testid="quickbar"]');
    let t = 0;
    const ro = new ResizeObserver(() => {
      window.clearTimeout(t);
      t = window.setTimeout(() => revealActiveSpot(), 80);
    });
    ro.observe(root);
    if (dock) ro.observe(dock);
    for (const child of Array.from(root.children)) ro.observe(child);
    return () => { ro.disconnect(); window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, category]);

  const revealActiveSpot = () => {
    if (!selected) return;
    const root = scrollRef.current;
    if (!root) return;
    const zone = root.querySelector<SVGElement>('[data-testid="spot-' + selected + '"]');
    const rowEl = root.querySelector<HTMLElement>('[data-testid="spot-list-row-' + selected + '"]');
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const behavior: ScrollBehavior = reduce ? 'auto' : 'smooth';
    const rr = root.getBoundingClientRect();
    // The top toast floats over the top of the scroll area; treat that strip as covered.
    const toastEl = document.querySelector<HTMLElement>('[data-testid="tracker-toast"]');
    const topLimit = Math.max(rr.top, toastEl ? toastEl.getBoundingClientRect().bottom + 4 : rr.top) + 4;
    const bottomLimit = rr.bottom - 4;
    const zb = zone?.getBoundingClientRect() ?? null;
    const rb = rowEl?.getBoundingClientRect() ?? null;
    const inside = (b: DOMRect | null) => !b || (b.top >= topLimit - 1 && b.bottom <= bottomLimit + 1);
    if (inside(zb) && inside(rb)) return;
    let delta = 0;
    // The active spot row must always be fully visible above the dock (finishing toggles make the dock taller).
    if (rb && !inside(rb)) {
      if (rb.bottom > bottomLimit) delta = rb.bottom - bottomLimit;
      else if (rb.top < topLimit) delta = rb.top - topLimit;
      if (Math.abs(delta) > 1) root.scrollBy({ top: delta, behavior });
      return;
    }
    if (zb && rb && rb.bottom - zb.top <= bottomLimit - topLimit) {
      // Both fit: scroll the minimum so both are visible.
      if (rb.bottom > bottomLimit) delta = rb.bottom - bottomLimit;
      if (zb.top - delta < topLimit) delta = zb.top - topLimit;
    } else if (zb) {
      if (zb.top < topLimit) delta = zb.top - topLimit;
      else if (zb.bottom > bottomLimit) delta = zb.bottom - bottomLimit;
    } else if (rb) {
      delta = (rb.top + rb.bottom) / 2 - (topLimit + bottomLimit) / 2;
    }
    if (Math.abs(delta) > 1) root.scrollBy({ top: delta, behavior });
  };


  void qState;

  // Finishing live split readout (APEX: watch right-hand 1-foot misses)
  const fin2ft = category === 'finishing' ? aggregate(rows.filter((r) => r.takeoff === '2-foot')) : null;
  const fin1ftR = category === 'finishing' ? aggregate(rows.filter((r) => r.takeoff === '1-foot' && r.hand === 'R')) : null;
  const ftTrip = Math.floor(total.attempts / 2) + 1;
  const ftShotInTrip = (total.attempts % 2) + 1;

  if (celebrating && workout) {
    return (
      <section className="screen v3-celebration" data-testid="workout-celebration" aria-label="Session complete">
        <div className="v3-celebration-ring" aria-hidden="true">
          <Check size={40} strokeWidth={2.8} />
        </div>
        <div>
          <div className="v3-eyebrow ember">Session complete · Saved on device</div>
          <h1 className="v3-title-lg" style={{ marginTop: 6 }}>{workout.title}</h1>
          <p className="muted" style={{ fontSize: 13.5, marginTop: 4 }}>{date}</p>
        </div>
        <div className="v3-card" style={{ width: '100%' }}>
          <div className="grid-3">
            <div>
              <div className="v3-eyebrow">Made</div>
              <div className="v3-stat-lg" style={{ marginTop: 4 }}>{total.makes}</div>
            </div>
            <div>
              <div className="v3-eyebrow">Attempts</div>
              <div className="v3-stat-lg" style={{ marginTop: 4 }}>{total.attempts}</div>
            </div>
            <div>
              <div className="v3-eyebrow">{PCT_LABEL[category]}</div>
              <div className={`v3-stat-lg sum-pct-${spotState(category, total, { smallSample: settings.smallSampleThreshold, thresholds: settings.perfThresholds })}`} data-testid="celebration-pct" style={{ marginTop: 4 }}>{formatPct(total.pct, 0)}</div>
              {isSmallSample(total, settings.smallSampleThreshold) && <span className="tag">small sample</span>}
            </div>
          </div>
        </div>
        <button type="button" className="btn primary wide v3-lg" onClick={() => props.go?.('/', true)} data-testid="celebration-done">
          Done · Back to Home
        </button>
        {props.onShareWorkout && (
          <button type="button" className="btn secondary wide" onClick={() => props.onShareWorkout!(workout.id)} data-testid="celebration-share">
            <Share2 size={18} aria-hidden="true" /> Share session with APEX
          </button>
        )}
      </section>
    );
  }

  return (
    <section className="screen tracker" aria-labelledby="trk-h">
      <div className="tracker-scroll" ref={scrollRef} data-testid="tracker-scroll">
      <div className="card tracker-card">
        {drillBanner && (
          <div className="v3-drill-banner" role="status" data-testid="drill-complete-banner">
            <span className="row" style={{ gap: 8 }}><Check size={18} aria-hidden="true" /> {drillBanner}</span>
          </div>
        )}
        <div className="overline-row" style={{ gap: 6, flexWrap: 'wrap' }}>
          <span className="v3-eyebrow ember">
            {category === 'finishing' ? 'Finishing · 1 tap per shot' : category === 'ft' ? 'Free throws · 2-shot trips' : 'Shooting tracker'}
          </span>
          <div className="row" style={{ gap: 6 }}>
            {total.attempts === 0 && lastSessionSpots.length > 0 && (
              <button
                type="button"
                className="v3-pill sky"
                style={{ cursor: 'pointer' }}
                onClick={applyRepeatLastSpots}
                data-testid="repeat-last-spots"
              >
                <RefreshCw size={12} aria-hidden="true" /> Repeat last
              </button>
            )}
            <button
              type="button"
              className={`icon-btn ${courtGlare ? 'on' : ''}`}
              style={{ minWidth: 44, minHeight: 44 }}
              aria-label="Toggle Court Mode"
              aria-pressed={courtGlare}
              onClick={() => { const next = !courtGlare; setCourtGlare(next); setCourtMode(next); }}
              data-testid="tracker-court-mode"
            >
              <Sun size={16} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="v3-trk-ctrl v3-set-size-pill"
              onClick={() => setSizeSheet(true)}
              data-testid="trk-set-size-pill"
              aria-label={`Set size ${setSize} shots`}
            >
              Set size {setSize} ▾
            </button>
          </div>
        </div>
        <h1 id="trk-h" className="tracker-title" data-testid="tracker-title">{drillMode ? (drill?.name ?? '…') : 'Quick session'}</h1>
        <p className="muted">{drillMode ? `${workout?.title ?? ''} · ${date}` : 'Shots not linked to a workout'}</p>
        {!drillMode && (
          <>
            <label className="field inline"><span>Date</span><input type="date" value={date} onChange={(e) => e.target.value && props.setDate(e.target.value)} data-testid="tracker-date" /></label>
            <div className="seg" role="radiogroup" aria-label="Shot category">
              {CATS.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={category === c} className={category === c ? 'on' : ''} onClick={() => setQuickCat(c)} data-testid={`trk-cat-${c}`}>{c === 'three' ? '3PT' : c === 'mid' ? 'Mid' : c === 'finishing' ? 'Finish' : 'FT'}</button>
              ))}
            </div>
          </>
        )}
        {(category === 'three' || category === 'mid') && (
          <div className="row" style={{ gap: 6, flexWrap: 'wrap', marginTop: 6 }} role="radiogroup" aria-label="Shot style">
            {([
              ['catch-shoot', 'Catch & Shoot'],
              ['off-dribble', 'Off Dribble'],
              ['off-movement', 'Off Movement'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={shotStyle === id}
                className={`v3-pill ${shotStyle === id ? 'active' : ''}`}
                style={{ cursor: 'pointer' }}
                onClick={() => setShotStyle(id)}
                data-testid={`shot-style-${id}`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div className="v3-trk-controls" data-testid="trk-controls-row">
          <select aria-label="Shot type" className="v3-trk-ctrl" value={shotTypeId} onChange={(e) => { const v = e.target.value; setShotTypeId(v); if (v === 'sys-type-layup-left') setHand('L'); else if (v === 'sys-type-layup-right') setHand('R'); }} data-testid="trk-type">
            <option value="">Shot type</option>
            {typeOptions.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          {category !== 'ft' && (
            <div className="toggle2 v3-trk-ctrl" role="radiogroup" aria-label="Open or contested" data-testid="trk-contested">
              <button type="button" role="radio" aria-checked={!contested} className={!contested ? 'on' : ''} onClick={() => setContested(false)} data-testid="trk-open">Open</button>
              <button type="button" role="radio" aria-checked={contested} className={contested ? 'on' : ''} onClick={() => setContested(true)} data-testid="trk-contested-on">Contested</button>
            </div>
          )}
        </div>
        <div className="tiles" data-testid="tracker-summary">
          <div className="tile"><span className="stat-label">Made</span><b className="num" data-testid="sum-made">{total.makes}</b></div>
          <div className="tile"><span className="stat-label">Attempts</span><b className="num" data-testid="sum-att">{total.attempts}</b></div>
          {(() => { const st = spotState(category, total, { smallSample: settings.smallSampleThreshold, thresholds: settings.perfThresholds }); return <div className="tile"><span className="stat-label">{PCT_LABEL[category]}</span><b className={`num sum-pct-${st}`} data-testid="sum-pct" data-state={st}>{formatPct(total.pct)}</b>{st === 'small' && <span className="tag small-hint" data-testid="sum-pct-small">small sample</span>}</div>; })()}
        </div>
        {category === 'finishing' && <div className="v3-paint-eyebrow" data-testid="paint-heading">PAINT</div>}
        <div className="v3-court-wrap">
          <Court spots={spots} selected={selected} flash={flash} threshold={settings.smallSampleThreshold} thresholds={settings.perfThresholds} onSelect={selectSpot} />
        </div>
        <p className="muted court-note" data-testid="court-orientation">Shooter’s view · hoop at top · your right = screen right. Grey hatched = under {settings.smallSampleThreshold} shots (a snapshot, not a skill rating). Dashed empty ring = nothing logged.</p>
        <Legend />
        <div className="v3-spot-list" data-testid="trk-spot-list" style={{ marginTop: 10 }}>
          <div className="v3-spot-list-head">
            <span>Spot</span><span>Made</span><span>Att</span><span>%</span><span className="sr-only">Edit</span>
          </div>
          {spots.map((s) => {
            const isSel = selected === s.location.id;
            return (
              <div
                key={s.location.id}
                className={`v3-spot-list-row ${isSel ? 'selected' : ''} ${flash === s.location.id ? 'flash' : ''}`}
                onClick={() => selectSpot(s.location.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && selectSpot(s.location.id)}
                data-testid={`spot-list-row-${s.location.id}`}
              >
                <span className="v3-spot-list-name">{shortSpotName(s.location)}</span>
                <span className="num">{s.agg.makes}</span>
                <span className="num">{s.agg.attempts}</span>
                <span className={`num sum-pct-${spotState(category, s.agg, { smallSample: settings.smallSampleThreshold, thresholds: settings.perfThresholds })}`}>{s.agg.attempts > 0 ? formatPct(s.agg.pct, 0) : '—'}</span>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ minWidth: 36, minHeight: 36, padding: 6 }}
                  aria-label={`Edit ${s.location.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    selectSpot(s.location.id);
                    spotTableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  }}
                  data-testid={`spot-list-edit-${s.location.id}`}
                >
                  <Pencil size={15} aria-hidden="true" />
                </button>
              </div>
            );
          })}
        </div>
        {category === 'finishing' && (fin2ft?.attempts || fin1ftR?.attempts) ? (
          <div className="v3-card-quiet row between" style={{ marginTop: 8, fontSize: 12.5 }} data-testid="finishing-live-splits">
            <span>2-foot: <b style={{ color: '#86EFAC' }}>{fin2ft?.makes ?? 0}/{fin2ft?.attempts ?? 0}</b></span>
            <span>1-foot R: <b style={{ color: '#FCA5A5' }}>{fin1ftR?.makes ?? 0}/{fin1ftR?.attempts ?? 0}</b></span>
          </div>
        ) : null}
      </div>

      <div className="card" ref={spotTableRef}>
        <div className="overline-row"><span className="overline">Edit by location</span><span className="muted">Made can’t exceed attempts</span></div>
        <table className="tbl spot-table" data-testid="spot-table">
          <thead><tr><th>Shot location</th><th>Made</th><th>Att.</th><th>%</th></tr></thead>
          <tbody>
            {spots.map((s) => (
              <SpotRow key={`${s.location.id}|${date}|${props.drillEntryId ?? ''}|${category}`} s={s} rows={rowsByLoc.get(s.location.id) ?? NO_ROWS}
                selected={selected === s.location.id} onSelect={selectSpot} keyFor={keyFor} queue={queue} threshold={settings.smallSampleThreshold} />
            ))}
            <tr className="total"><td>Total</td><td className="num">{total.makes}</td><td className="num">{total.attempts}</td><td className={`num sum-pct-${spotState(category, total, { smallSample: settings.smallSampleThreshold, thresholds: settings.perfThresholds })}`}>{formatPct(total.pct)}</td></tr>
          </tbody>
        </table>
      </div>

      {drillMode && workout && workout.status === 'completed' && props.onShareWorkout && (
        <button type="button" className="btn secondary wide share-entry" onClick={() => props.onShareWorkout!(workout.id)} data-testid="share-apex-workout"><Share2 size={20} aria-hidden="true" /> Share this workout with APEX</button>
      )}

      {err && <div className="banner danger" role="alert" data-testid="tracker-error">{err}{queue.failedCount > 0 && <button type="button" className="ghost" onClick={() => queue.retryFailed()}>Retry</button>}</div>}
      </div>

      <div className="quickbar v3-tracker-dock" data-testid="quickbar">
        {category === 'finishing' && (
          <div className="v3-sticky-row" data-testid="finishing-sticky-toggles">
            <div className="v3-sticky-group" role="radiogroup" aria-label="Finishing hand">
              <button type="button" role="radio" aria-checked={hand === 'R'} className={hand === 'R' ? 'on' : ''} onClick={() => selectHand('R')} data-testid="fin-hand-r">R hand</button>
              <button type="button" role="radio" aria-checked={hand === 'L'} className={hand === 'L' ? 'on' : ''} onClick={() => selectHand('L')} data-testid="fin-hand-l">L hand</button>
            </div>
            <div className="v3-sticky-group" role="radiogroup" aria-label="Finishing takeoff">
              <button type="button" role="radio" aria-checked={takeoff === '1-foot'} className={takeoff === '1-foot' ? 'on' : ''} onClick={() => setTakeoff('1-foot')} data-testid="fin-takeoff-1">1-foot</button>
              <button type="button" role="radio" aria-checked={takeoff === '2-foot'} className={takeoff === '2-foot' ? 'on' : ''} onClick={() => setTakeoff('2-foot')} data-testid="fin-takeoff-2">2-foot</button>
            </div>
            <div className="v3-sticky-group" role="radiogroup" aria-label="Defence">
              <button type="button" role="radio" aria-checked={!contested} className={!contested ? 'on' : ''} onClick={() => setContested(false)} data-testid="fin-open">Open</button>
              <button type="button" role="radio" aria-checked={contested} className={contested ? 'on' : ''} onClick={() => setContested(true)} data-testid="fin-contested">Cont.</button>
            </div>
          </div>
        )}
        {category === 'ft' && (
          <div className="row between" data-testid="ft-trip-bar">
            <span className="v3-pill v3-mono">Trip {ftTrip} · Shot {ftShotInTrip}/2</span>
            <button
              type="button"
              role="switch"
              aria-checked={tired}
              className={`v3-pill ${tired ? 'amber' : ''}`}
              style={{ cursor: 'pointer' }}
              onClick={() => setTired((t) => !t)}
              data-testid="ft-tired-toggle"
            >
              {tired ? 'Tired: ON' : 'Tired: OFF'}
            </button>
          </div>
        )}
        <div className="qb-row1 v3-now-row">
          <MapPin size={16} aria-hidden="true" />
          <span className="qb-loc v3-now" data-testid="qb-location" key={selected ?? 'none'}>
            <span className="v3-now-prefix">NOW:</span>{' '}
            {sel ? (category === 'finishing'
              ? `${shortSpotName(sel.location).toUpperCase()} · ${hand} · ${takeoff.toUpperCase()} · ${contested ? 'CONTESTED' : 'OPEN'}`
              : `${sel.location.name.toUpperCase()}`) : 'PICK A SPOT'}
          </span>
          <span className="muted v3-mono v3-now-count">{setTaps} / {setSize} in set</span>
        </div>
        <div className="v3-tap-pair">
          <button type="button" className="v3-tap-miss miss" onClick={() => tap('miss')} disabled={!sel} data-testid="miss">MISS</button>
          <button type="button" className="v3-tap-make make" onClick={() => tap('make')} disabled={!sel} data-testid="make">MAKE</button>
        </div>
        <div className="v3-util-row v3-util-3tier">
          <button type="button" className="btn ghost sm v3-util-undo" style={{ opacity: queue.canUndo ? 0.9 : 0.4 }} onClick={undo} disabled={!queue.canUndo} data-testid="undo"><Undo2 size={16} aria-hidden="true" /> Undo</button>
          <button type="button" className="btn secondary sm v3-util-enter" onClick={() => setSheet(true)} disabled={!sel} data-testid="enter-set"><ListChecks size={16} aria-hidden="true" /> Enter set</button>
          <button type="button" className={`btn secondary sm v3-util-next ${guardActive ? 'guarded' : ''}`} onClick={onManualNextSpot} disabled={!sel} aria-disabled={guardActive || !sel} data-guarded={guardActive ? 'true' : 'false'} data-testid="next-spot">{guardActive ? `Moved to ${guard!.name}` : <>Next spot <ChevronRight size={16} aria-hidden="true" /></>}</button>
        </div>
        {drillMode && drill && (
          <div className={`qb-row4 ${drill.completed ? 'has-untick' : ''}`}>
            <button type="button" className="done-next" onClick={() => void doneNext()} data-testid="drill-done-next">
              <Check size={22} aria-hidden="true" /> <span>{nextDrill ? <>Done with this drill → <b>{nextDrill.name}</b></> : 'Done with this drill · finish'}</span>
            </button>
            {drill.completed && <button type="button" className="ghost" onClick={() => void untick()} data-testid="drill-untick">Untick</button>}
          </div>
        )}
      </div>

      {sizeSheet && (
        <Sheet title="Set size" onClose={() => setSizeSheet(false)} testId="trk-setsize-sheet">
          <p className="overline sheet-sub">Shots per set</p>
          <SetSizePicker value={setSize} onChange={(n) => void changeSetSize(n)} testId="trk-setsize-picker" />
          <p className="meta">Used for set progress and Enter set.</p>
          <button type="button" className="btn primary xl" onClick={() => setSizeSheet(false)} data-testid="trk-setsize-done">Use {setSize} shots</button>
        </Sheet>
      )}
      {sheet && sel && (
        <Sheet title="Enter a set" onClose={() => setSheet(false)} testId="set-sheet">
          <p className="muted">{sel.location.name} · {CATEGORY_LABEL[category]}</p>
          <label className="field"><span>Shots in this set</span></label>
          <SetSizePicker value={setSize} onChange={(n) => void changeSetSize(n)} testId="setsize" />
          <p className="field"><span>How many went in?</span></p>
          <div className="numgrid" data-testid="numgrid">
            {Array.from({ length: setSize + 1 }, (_, n) => (
              <button key={n} type="button" onClick={() => enterSet(n)} data-testid={`grid-${n}`}>{n}</button>
            ))}
            <button type="button" className="nodata" onClick={() => enterSet(null)} data-testid="grid-nodata">No data</button>
          </div>
        </Sheet>
      )}
      {toast && <Toast text={toast} actionLabel={queue.canUndo ? 'Undo' : undefined} onAction={undo} testId="tracker-toast" />}
    </section>
  );
}

const GLYPH: Record<'high' | 'mid' | 'low', string> = {
  high: 'M0 -5 L5 4 L-5 4 Z',
  mid: 'M0 -5 L5 0 L0 5 L-5 0 Z',
  low: 'M0 5 L5 -4 L-5 -4 Z',
};

export const Court = memo(CourtImpl);
function CourtImpl(props: { spots: SpotStat[]; selected: string | null; flash?: string | null; threshold: number; thresholds: import('../domain/types').PerfThresholds; onSelect: (id: string) => void; dense?: boolean }) {
  const shown = props.spots.filter((s) => onCourt(s.location));
  const pts = shown.map((s) => ({ x: s.location.courtX! * PX, y: s.location.courtY! * PX }));
  const r = fitRadius(pts, props.dense ? 21 : 29, 14, 2);
  const maxY = Math.max(262, ...pts.map((p) => p.y + r + 18));
  return (
    <svg className="court" viewBox={`-6 -6 362 ${maxY + 12}`} role="img" aria-label="Half court, hoop at top, shooter's view" data-testid="court-svg">
      <defs>
        <pattern id="bhq-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="6" height="6" className="hatch-bg" />
          <line x1="0" y1="0" x2="0" y2="6" className="hatch-line" />
        </pattern>
      </defs>
      <rect x="1" y="1" width="348" height={maxY - 2} className="court-floor" />
      <rect x="119" y="1" width="112" height="132" className="court-line" />
      <circle cx="175" cy="133" r="42" className="court-line" />
      <path d="M147 37 A28 28 0 0 0 203 37" className="court-line" />
      <path d="M160 28 H190" className="court-line strong" />
      <circle cx="175" cy="37" r="7" className="court-rim" />
      <path d="M21 1 V98 A166 166 0 0 0 329 98 V1" className="court-line" />
      <text x="342" y="16" className="court-side" textAnchor="end">RIGHT</text>
      <text x="8" y="16" className="court-side">LEFT</text>
      {shown.map((s, i) => {
        const st: SpotState = spotState(s.category, s.agg, { smallSample: props.threshold, thresholds: props.thresholds });
        const { x, y } = pts[i]!;
        const label = s.agg.pct === null ? `${s.location.name}: no data` : `${s.location.name}: ${formatPct(s.agg.pct, 0)}, ${s.agg.makes} of ${s.agg.attempts}${st === 'small' ? ', small sample' : ''}`;
        const sel = props.selected === s.location.id;
        return (
          <g key={s.location.id} className={`spot st-${st} ${sel ? 'selected' : ''}`} transform={`translate(${x} ${y})`} role="button" tabIndex={0} aria-label={label} aria-pressed={sel}
            onClick={() => props.onSelect(s.location.id)} onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && props.onSelect(s.location.id)}
            data-testid={`spot-${s.location.id}`} data-state={st} data-band={performanceBand(s.category, s.agg.pct, 'practice', props.thresholds) ?? 'none'}>
            <circle r={r + 8} className="spot-hit" />
            {sel && <circle r={r + 4} className="spot-halo" />}
            <circle r={r} className="spot-circle" fill={st === 'small' ? 'url(#bhq-hatch)' : undefined} />
            {s.agg.pct === null ? (
              <>
                <text y={-1} className="spot-pct" textAnchor="middle">—</text>
                {!props.dense && <text y={r * 0.45} className="spot-ma" textAnchor="middle">no data</text>}
              </>
            ) : (
              <>
                <text y={r * 0.05} className="spot-pct" textAnchor="middle" style={{ fontSize: `${Math.max(11, r * 0.66)}px` }}>{formatPct(s.agg.pct, 0)}</text>
                <text y={r * 0.5} className="spot-ma" textAnchor="middle" style={{ fontSize: `${Math.max(9, r * 0.4)}px` }}>{s.agg.makes}/{s.agg.attempts}</text>
              </>
            )}
            {props.flash === s.location.id && <circle r={r + 7} className="spot-flash" data-testid="spot-flash" />}
            {(st === 'high' || st === 'mid' || st === 'low') && <path d={GLYPH[st]} transform={`translate(${r * 0.78} ${-r * 0.78})`} className="spot-glyph" />}
            {!props.dense && (() => {
              if (s.category === 'finishing') {
                const sn = shortSpotName(s.location);
                // Left / Right sit above their circles (below would collide with Middle); Middle sits below its circle.
                // Left / Right sit beside their circles (above collides with the zone bubble); Middle sits below its circle.
                if (sn === 'Left') return <text x={-(r + 16)} y={4} className="spot-name" textAnchor="end">{sn}</text>;
                if (sn === 'Right') return <text x={r + 16} y={4} className="spot-name" textAnchor="start">{sn}</text>;
                return <text y={r + 15} className="spot-name" textAnchor="middle">{sn}</text>;
              }
              return <text y={r + 14} className="spot-name" textAnchor="middle">{s.location.name}</text>;
            })()}
          </g>
        );
      })}
    </svg>
  );
}

export function Legend() {
  return (
    <div className="legend" aria-label="Legend">
      <span><i className="sw high" />▲ High</span>
      <span><i className="sw mid" />◆ Mid</span>
      <span><i className="sw low" />▼ Low</span>
      <span><i className="sw small" />Under 20 shots</span>
      <span><i className="sw none" />No data (—)</span>
    </div>
  );
}

/** How long typing must pause before a valid edit is saved. Phones often never fire "blur" (the keyboard just closes), so we cannot rely on it. */
export const EDIT_DEBOUNCE_MS = 600;

const NO_ROWS: ShotEntry[] = [];
const SpotRow = memo(function SpotRow(props: { s: SpotStat; rows: ShotEntry[]; selected: boolean; onSelect: (id: string) => void; keyFor: (loc: string) => ShotKey; queue: ReturnType<typeof createTapQueue>; threshold: number }) {
  const { s } = props;
  const single = props.rows.length === 1 ? props.rows[0]! : null;
  const canEdit = props.rows.length <= 1 && !s.location.deletedAt;
  const [m, setM] = useState(single ? String(single.makes) : '');
  const [a, setA] = useState(single ? String(single.attempts) : '');
  const [err, setErr] = useState<string | null>(null);
  const latest = useRef({ m, a });
  latest.current = { m, a };
  const dirty = useRef(false); // typed text not yet confirmed saved
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busy = useRef(false);
  const again = useRef(false);
  const mounted = useRef(true);
  const ctx = useRef({ single, props });
  ctx.current = { single, props };

  // Show what is stored, but never overwrite text the user is still typing.
  useEffect(() => {
    if (dirty.current) return;
    setM(single ? String(single.makes) : '');
    setA(single ? String(single.attempts) : '');
  }, [single?.makes, single?.attempts, single?.id]);

  const clearTimer = () => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } };
  const commit = async (showErrors: boolean) => {
    clearTimer();
    if (busy.current) { again.current = true; return; }
    const { m: mm, a: aa } = latest.current;
    const { single: cur, props: p } = ctx.current;
    if (!cur && mm.trim() === '' && aa.trim() === '') { dirty.current = false; if (mounted.current) setErr(null); return; }
    if (cur && mm === String(cur.makes) && aa === String(cur.attempts)) { dirty.current = false; if (mounted.current) setErr(null); return; }
    if (mm.trim() === '' || aa.trim() === '') { if (mounted.current) setErr(showErrors ? 'Fill in both made and attempts.' : null); return; } // keep what was typed; wait for the other box
    const v = validateCounts(mm, aa);
    if (!v.ok) { if (mounted.current) setErr(v.error); return; } // typed text stays on screen, nothing is saved
    if (mounted.current) setErr(null);
    busy.current = true;
    try {
      await p.queue.tap(p.keyFor(p.s.location.id), cur ? { kind: 'editRow', id: cur.id, makes: v.makes, attempts: v.attempts } : { kind: 'replace', makes: v.makes, attempts: v.attempts }, `Edit · ${p.s.location.name}`);
      if (latest.current.m === mm && latest.current.a === aa) dirty.current = false;
    } catch (e) {
      if (mounted.current) setErr(`${friendlyMessage(e)} Not saved.`);
    } finally {
      busy.current = false;
      if (again.current) { again.current = false; void commit(showErrors); }
    }
  };
  const schedule = () => { clearTimer(); timer.current = setTimeout(() => void commit(true), EDIT_DEBOUNCE_MS); };
  const onType = (which: 'm' | 'a', value: string) => {
    dirty.current = true;
    if (which === 'm') setM(value); else setA(value);
    latest.current = which === 'm' ? { m: value, a: latest.current.a } : { m: latest.current.m, a: value };
    setErr(null);
    schedule();
  };
  // Save pending typing when the app is hidden, closed, or this screen goes away (e.g. Android back gesture).
  const flush = () => { if (dirty.current) void commit(false); };
  useEffect(() => {
    mounted.current = true;
    const onHide = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
      flush();
      clearTimer();
      mounted.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const st = spotState(s.category, s.agg, { smallSample: props.threshold });
  return (
    <>
      <tr className={props.selected ? 'sel' : ''} onClick={() => props.onSelect(s.location.id)} data-testid={`row-${s.location.id}`}>
        <td>{s.location.name}{s.location.deletedAt ? ' (archived)' : ''}{props.rows.length > 1 && <div className="muted">{props.rows.length} entries (types) · edit in Log</div>}</td>
        <td>{canEdit ? <input aria-label={`${s.location.name} made`} inputMode="numeric" pattern="[0-9]*" autoComplete="off" className={`num pill ${err ? 'bad' : ''}`} value={m} onChange={(e) => onType('m', e.target.value)} onBlur={() => void commit(true)} data-testid={`pill-made-${s.location.id}`} /> : <span className="num">{s.agg.makes}</span>}</td>
        <td>{canEdit ? <input aria-label={`${s.location.name} attempts`} inputMode="numeric" pattern="[0-9]*" autoComplete="off" className={`num pill ${err ? 'bad' : ''}`} value={a} onChange={(e) => onType('a', e.target.value)} onBlur={() => void commit(true)} data-testid={`pill-att-${s.location.id}`} /> : <span className="num">{s.agg.attempts}</span>}</td>
        <td className={`num pct st-${st}`} data-testid={`pct-${s.location.id}`}>{formatPct(s.agg.pct, 0)}</td>
      </tr>
      {err && <tr><td colSpan={4} className="error" role="alert" data-testid={`err-${s.location.id}`}>⚠ {err} {/Not saved/.test(err) ? '' : 'Not saved yet.'}</td></tr>}
    </>
  );
});

export { todayLocal };
