import { useLiveQuery } from 'dexie-react-hooks';
import { useMemo, useState } from 'react';
import { addDays, todayLocal, weekStartOf } from '../domain/dates';
import { fuelDay, fuelWeek, recentMeals, type FuelWeek } from '../domain/fuel';
import { fmtDuration } from '../domain/recovery';
import { MEAL_TYPES, MEAL_TYPE_LABEL, type Meal, type MealType, type WaterUnit } from '../domain/wellbeing';
import type { Activity } from '../domain/workouts';
import { friendlyMessage } from '../db/errors';
import { addMeal, setMealDeleted, setWater, updateMeal, wellbeingTables, getBodyWeights, saveBodyWeight, deleteBodyWeight } from '../db/repo/wellbeing';
import type { BodyWeightLog } from '../domain/phase2';
import type { SleepLog } from '../domain/wellbeing';
import { workoutTables } from '../db/repo/workouts';
import { buildFuelSummary } from '../share/wellbeing';
import { shortDate } from '../share/summary';
import { useDb } from './context';
import { Share2 } from './icons';
import { TimeInput24, Toast } from './kit';
import { DayNav, TextShareSheet } from './WellbeingKit';
import { PlanMealsCard, PlanWaterNote } from './PlanKit';

function nowHhmm(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Fuel (phase 2, for FUEL): meal log, water, daily view, weekly summary, Share with FUEL. Minimal UI; redesign comes later. */
export function FuelScreen() {
  const [tab, setTab] = useState<'day' | 'week'>('day');
  const [date, setDate] = useState(todayLocal());
  const [share, setShare] = useState(false);
  const data = useFuelData();
  const week = useMemo(() => (data ? fuelWeek(data, date) : undefined), [data, date]);
  return (
    <section className="screen" aria-label="Fuel" data-testid="fuel-screen">
      <FuelV3Hero date={date} data={data} onShare={() => setShare(true)} />
      <div className="seg" role="tablist" aria-label="Fuel views">
        <button type="button" role="tab" aria-selected={tab === 'day'} className={tab === 'day' ? 'on' : ''} onClick={() => setTab('day')} data-testid="fuel-tab-day">Day</button>
        <button type="button" role="tab" aria-selected={tab === 'week'} className={tab === 'week' ? 'on' : ''} onClick={() => setTab('week')} data-testid="fuel-tab-week">Week</button>
      </div>
      {tab === 'day' ? <FuelDayView date={date} setDate={setDate} data={data} /> : <FuelWeekView date={date} setDate={setDate} week={week} onShare={() => setShare(true)} />}
      {share && week && <TextShareSheet title="Share with FUEL" coach="FUEL" text={buildFuelSummary(week, { meals: data?.meals, water: data?.water, sleepLogs: data?.sleepLogs, activities: data?.activities, weights: data?.weights })} onClose={() => setShare(false)} testId="fuel-share-sheet" />}
    </section>
  );
}

function useFuelData() {
  const db = useDb();
  return useLiveQuery(async () => {
    const tb = wellbeingTables(db);
    const [meals, water, workouts, activities, sleepLogs, weights] = await Promise.all([
      tb.meals.toArray(), tb.waterLogs.toArray(), workoutTables(db).workouts.toArray(), workoutTables(db).activities.toArray() as Promise<Activity[]>,
      tb.sleepLogs.toArray() as Promise<SleepLog[]>, getBodyWeights(db),
    ]);
    return { meals, water, workouts, activities, sleepLogs, weights };
  }, [db]);
}

type FuelData = NonNullable<ReturnType<typeof useFuelData>>;

const VEG_QUICK_TEMPLATES = [
  { label: 'Tvorog + oats + banana', foods: 'Tvorog (5%) + oats + banana + honey', mealType: 'breakfast' as MealType },
  { label: 'Egg-white omelette (4)', foods: 'Egg-white omelette (4 whites) + wholegrain toast + cheese', mealType: 'pre_workout' as MealType },
  { label: 'Paneer + dal + rice', foods: 'Paneer + yellow dal + basmati rice', mealType: 'dinner' as MealType },
  { label: 'Kefir + yogurt + nuts', foods: 'Kefir (300 ml) + Greek yogurt + nuts', mealType: 'post_workout' as MealType },
  { label: 'Vyazanka sandwich', foods: 'Vyazanka Doktorskaya sandwich + cucumber', mealType: 'snack' as MealType },
];

function FuelV3Hero(props: { date: string; data: FuelData | undefined; onShare: () => void }) {
  const db = useDb();
  const day = props.data ? fuelDay(props.data, props.date) : undefined;
  const mlTotal = day?.water ? (day.water.unit === 'ml' ? day.water.amount : day.water.amount * 250) : 0;
  const targetMl = 3000;
  const pct = Math.min(100, Math.round((mlTotal / targetMl) * 100));
  const mealCount = day?.meals.length ?? 0;

  async function quickWater(addMl: number) {
    await setWater(db, props.date, mlTotal + addMl, 'ml');
  }

  return (
    <div className="v3-card-hero emerald" data-testid="fuel-v3-hero">
      <div className="row between" style={{ marginBottom: 10 }}>
        <span className="v3-eyebrow emerald">Today&apos;s fuel · FUEL</span>
        <button type="button" className="v3-pill emerald" style={{ cursor: 'pointer', minHeight: 34 }} onClick={props.onShare} data-testid="fuel-hero-share">
          <Share2 size={13} aria-hidden="true" /> Share with FUEL
        </button>
      </div>
      <div className="row between" style={{ alignItems: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
        <div>
          <div className="row" style={{ alignItems: 'baseline', gap: 6 }}>
            <span className="v3-stat-hero">{(mlTotal / 1000).toFixed(1)}</span>
            <span className="muted">/ 3.0 L water</span>
          </div>
          <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>
            {mealCount} {mealCount === 1 ? 'meal' : 'meals'} logged · Vegetarian (egg whites, dairy)
          </div>
        </div>
        <div className="row" style={{ gap: 6 }}>
          <button type="button" className="v3-pill emerald" style={{ cursor: 'pointer', minHeight: 36 }} onClick={() => void quickWater(250)} data-testid="fuel-quick-250">+250 ml</button>
          <button type="button" className="v3-pill emerald" style={{ cursor: 'pointer', minHeight: 36 }} onClick={() => void quickWater(500)} data-testid="fuel-quick-500">+500 ml</button>
        </div>
      </div>
      <div className="v3-bar-track" style={{ marginTop: 12 }}>
        <div className="v3-bar-fill" style={{ width: `${pct}%`, background: 'var(--v3-fuel)' }} />
      </div>
    </div>
  );
}


function FuelDayView(props: { date: string; setDate: (d: string) => void; data: FuelData | undefined }) {
  const db = useDb();
  const { date, data } = props;
  const day = data ? fuelDay(data, date) : undefined;
  const recent = data ? recentMeals(data.meals) : [];
  const [editing, setEditing] = useState<Meal | null>(null);
  const [time, setTime] = useState(nowHhmm());
  const [mealType, setMealType] = useState<MealType>('breakfast');
  const [foods, setFoods] = useState('');
  const [portion, setPortion] = useState('');
  const [protein, setProtein] = useState('');
  const [notes, setNotes] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [undoMeal, setUndoMeal] = useState<Meal | null>(null);

  const reset = () => { setEditing(null); setTime(nowHhmm()); setFoods(''); setPortion(''); setProtein(''); setNotes(''); };
  const startEdit = (m: Meal) => {
    setEditing(m); setTime(m.time); setMealType(m.mealType); setFoods(m.foods); setPortion(m.portion ?? ''); setNotes(m.notes ?? '');
    setProtein(typeof m.proteinG === 'number' ? String(m.proteinG) : '');
    props.setDate(m.date);
  };
  const save = async () => {
    setErr(null);
    const p = protein.trim() === '' ? null : Number(protein.replace(',', '.'));
    if (p !== null && !Number.isFinite(p)) { setErr('Protein must be a number (grams).'); return; }
    const input = { date, time, mealType, foods, portion, notes, proteinG: p };
    try {
      if (editing) await updateMeal(db, editing.id, input); else await addMeal(db, input);
      reset();
    } catch (e) { setErr(friendlyMessage(e)); }
  };
  const quickAdd = async (m: Meal) => {
    setErr(null);
    try { await addMeal(db, { date, time: nowHhmm(), mealType: m.mealType, foods: m.foods, portion: m.portion, notes: '', proteinG: m.proteinG ?? null }); }
    catch (e) { setErr(friendlyMessage(e)); }
  };

  return (
    <>
      <DayNav date={date} onChange={props.setDate} label="Day" testId="fuel-date" />
      <div className="card" data-testid="meal-form">
        <div className="card-head"><span className="overline">{editing ? 'Edit meal' : 'Add meal'}</span></div>
        <div className="chips" role="radiogroup" aria-label="Meal type">
          {MEAL_TYPES.map((t) => (
            <button key={t} type="button" role="radio" aria-checked={mealType === t} className={`chip ${mealType === t ? 'on' : ''}`} onClick={() => setMealType(t)} data-testid={`meal-type-${t}`}>{MEAL_TYPE_LABEL[t]}</button>
          ))}
        </div>
        <label className="field"><span className="label">Time (24h)</span>
          <TimeInput24 value={time} onChange={setTime} ariaLabel="Meal time" className="time-input-24" testId="meal-time" /></label>
        <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 6 }} data-testid="fuel-veg-templates">
          {VEG_QUICK_TEMPLATES.map((tpl) => (
            <button key={tpl.label} type="button" className="v3-pill" style={{ cursor: 'pointer', fontSize: 11 }} onClick={() => { setFoods(tpl.foods); setMealType(tpl.mealType); }}>
              + {tpl.label}
            </button>
          ))}
        </div>
        <label className="field"><span className="label">Foods</span>
          <textarea rows={2} value={foods} onChange={(e) => setFoods(e.target.value)} placeholder="e.g. oats with milk, egg whites, banana" data-testid="meal-foods" /></label>
        <div className="row2">
          <label className="field"><span className="label">Portion (optional)</span>
            <input type="text" value={portion} onChange={(e) => setPortion(e.target.value)} placeholder="e.g. 1 bowl" data-testid="meal-portion" /></label>
          <label className="field"><span className="label">Protein g (only if you know)</span>
            <input type="text" inputMode="decimal" value={protein} onChange={(e) => setProtein(e.target.value)} data-testid="meal-protein" /></label>
        </div>
        <label className="field"><span className="label">Notes (optional)</span>
          <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} data-testid="meal-notes" /></label>
        {err && <p className="error" role="alert" data-testid="meal-error">{err}</p>}
        <div className="btn-row">
          <button type="button" className="btn primary" onClick={() => void save()} data-testid="meal-save">{editing ? 'Save changes' : 'Add meal'}</button>
          {editing && <button type="button" className="btn ghost" onClick={reset}>Cancel</button>}
        </div>
        {!editing && recent.length > 0 && (
          <div className="field"><span className="label">Quick-add from recent meals</span>
            <div className="chips" data-testid="meal-recent">
              {recent.map((m) => (
                <button key={m.id} type="button" className="chip" onClick={() => void quickAdd(m)} data-testid="meal-recent-item">+ {MEAL_TYPE_LABEL[m.mealType]}: {m.foods.length > 30 ? m.foods.slice(0, 30) + '…' : m.foods}</button>
              ))}
            </div>
          </div>
        )}
      </div>

      {undoMeal && (
        <Toast
          text="Meal deleted"
          actionLabel="Undo"
          onAction={async () => {
            await setMealDeleted(db, undoMeal.id, false);
            setUndoMeal(null);
          }}
          onDone={() => setUndoMeal(null)}
          testId="meal-delete-toast"
        />
      )}
      <WaterCard date={date} water={day?.water ?? null} />

      <PlanMealsCard date={date} />
      <PlanWaterNote date={date} />
      <div className="card" data-testid="fuel-day-meals">
        <div className="card-head"><span className="overline">Meals · {shortDate(date)}</span><span className="chip">{day?.mealCount ?? 0}</span></div>
        {day && day.mealCount > 0 && <p className="meta">First {day.firstMeal} · last {day.lastMeal}{day.eatingWindowMin !== null ? ` · eating window ${fmtDuration(day.eatingWindowMin)}` : ''}{day.trainingDay ? ' · training day' : ''}</p>}
        {!day || day.mealCount === 0 ? <p className="meta">No meals logged for this day.</p> : (
          <ul className="list flush">
            {day.meals.map((m) => (
              <li key={m.id} className="list-row" data-testid="meal-row">
                <span className="grow"><b>{m.time} · {MEAL_TYPE_LABEL[m.mealType]}</b><small className="meta">{m.foods}{m.portion ? ` · ${m.portion}` : ''}{typeof m.proteinG === 'number' ? ` · ${m.proteinG} g protein` : ''}{m.notes ? ` · ${m.notes}` : ''}</small>
                  {m.mealType === 'dinner' && day.veryLateDinners.includes(m) ? <small className="meta"> · after 23:00 — late dinners can hurt sleep</small> : m.mealType === 'dinner' && day.lateDinners.includes(m) ? <small className="meta"> · after 21:00</small> : null}
                </span>
                <button type="button" className="btn ghost sm" onClick={() => startEdit(m)} data-testid="meal-edit">Edit</button>
                <button type="button" className="btn ghost sm" onClick={async () => { await setMealDeleted(db, m.id, true); setUndoMeal(m); }} data-testid="meal-delete">Delete</button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <WeightCard date={date} />
    </>
  );
}

function WeightCard(props: { date: string }) {
  const db = useDb();
  const weights = useLiveQuery(() => getBodyWeights(db), [db], [] as BodyWeightLog[]);
  const live = weights.filter((w) => !w.deletedAt).sort((a, b) => a.date.localeCompare(b.date));
  const today = live.find((w) => w.date === props.date);
  const [kg, setKg] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  return (
    <div className="card" data-testid="weight-card">
      <div className="card-head"><span className="overline">Body weight (morning, kg)</span>{today && <span className="chip">{today.kg} kg logged</span>}</div>
      <p className="meta">Log it twice a week, in the morning. Trend target: gain 0.25–0.5 kg per week.</p>
      <div className="row" style={{ gap: 8 }}>
        <input type="number" inputMode="decimal" step="0.1" value={kg} onChange={(e) => setKg(e.target.value)} placeholder={today ? String(today.kg) : 'e.g. 72.4'} aria-label="Body weight in kg" data-testid="weight-input" style={{ flex: 1 }} />
        <button type="button" className="btn secondary" data-testid="weight-save" disabled={!kg.trim()} onClick={async () => {
          setErr(null); setMsg(null);
          try { await saveBodyWeight(db, props.date, Number(kg.replace(',', '.'))); setKg(''); setMsg('Weight saved.'); } catch (e) { setErr(friendlyMessage(e)); }
        }}>Save weight</button>
      </div>
      {err && <p className="error" role="alert" data-testid="weight-error">{err}</p>}
      {msg && <p className="meta" role="status">{msg}</p>}
      {live.length > 0 && (
        <ul className="list flush" data-testid="weight-list">
          {live.slice(-6).reverse().map((w) => (
            <li key={w.id} className="row between"><span>{shortDate(w.date)}: {w.kg} kg</span>
              <button type="button" className="btn ghost sm danger-text" onClick={() => void deleteBodyWeight(db, w.id)} aria-label={`Delete weight log ${shortDate(w.date)}`}>Delete</button></li>
          ))}
        </ul>
      )}
    </div>
  );
}

function WaterCard(props: { date: string; water: { amount: number; unit: WaterUnit } | null }) {
  const db = useDb();
  const [unit, setUnit] = useState<WaterUnit | null>(null);
  const [mlText, setMlText] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [undoWater, setUndoWater] = useState<{ amount: number; unit: WaterUnit } | null>(null);
  const u: WaterUnit = unit ?? props.water?.unit ?? 'glasses';
  const amount = props.water && props.water.unit === u ? props.water.amount : 0;
  const change = async (next: number) => {
    setErr(null);
    try { await setWater(db, props.date, Math.max(0, next), u); } catch (e) { setErr(friendlyMessage(e)); }
  };
  return (
    <div className="card" data-testid="water-card">
      <div className="card-head"><span className="overline">Water</span>
        <div className="chips">
          {(['glasses', 'ml'] as WaterUnit[]).map((x) => <button key={x} type="button" className={`chip ${u === x ? 'on' : ''}`} onClick={() => setUnit(x)} data-testid={`water-unit-${x}`}>{x}</button>)}
        </div>
      </div>
      <p data-testid="water-amount">{props.water ? `${props.water.amount} ${props.water.unit}` : 'Not logged'}{props.water && props.water.unit !== u ? ' (switch adds in ' + u + ')' : ''}</p>
      {u === 'glasses' ? (
        <div className="btn-row">
          <button type="button" className="btn secondary" onClick={() => void change(amount - 1)} disabled={amount <= 0} data-testid="water-minus">− Glass</button>
          <button type="button" className="btn primary" onClick={() => void change(amount + 1)} data-testid="water-plus">+ Glass</button>
        </div>
      ) : (
        <div className="btn-row">
          <input type="text" inputMode="numeric" className="num" value={mlText} onChange={(e) => setMlText(e.target.value.replace(/[^0-9]/g, ''))} placeholder="250" aria-label="Millilitres" data-testid="water-ml" />
          <button type="button" className="btn primary" onClick={() => { void change(amount + (Number(mlText) || 0)); setMlText(''); }} data-testid="water-add-ml">Add ml</button>
          <button type="button" className="btn ghost danger-text" onClick={async () => {
            if (props.water && props.water.amount > 0) {
              const prev = { amount: props.water.amount, unit: props.water.unit };
              await change(0);
              setUndoWater(prev);
            }
          }} data-testid="water-clear">Clear water</button>
        </div>
      )}
      {err && <p className="error" role="alert">{err}</p>}
      {undoWater && (
        <Toast
          text="Water cleared"
          actionLabel="Undo"
          onAction={async () => {
            await setWater(db, props.date, undoWater.amount, undoWater.unit);
            setUndoWater(null);
          }}
          onDone={() => setUndoWater(null)}
          testId="water-clear-toast"
        />
      )}
    </div>
  );
}

function FuelWeekView(props: { date: string; setDate: (d: string) => void; week: FuelWeek | undefined; onShare: () => void }) {
  const w = props.week;
  const start = weekStartOf(props.date);
  return (
    <>
      <div className="btn-row" style={{ flexWrap: "nowrap", alignItems: "center" }}>
        <button type="button" className="btn secondary sm" onClick={() => props.setDate(addDays(start, -7))} data-testid="fuel-prev-week">‹ Previous</button>
        <span className="meta grow center" data-testid="fuel-week-label">{shortDate(start)} – {shortDate(addDays(start, 6))}</span>
        <button type="button" className="btn secondary sm" onClick={() => props.setDate(addDays(start, 7))} data-testid="fuel-next-week">Next ›</button>
      </div>
      <button type="button" className="btn secondary wide" onClick={props.onShare} disabled={!w} data-testid="share-fuel"><Share2 size={20} aria-hidden="true" /> Share with FUEL</button>
      {!w ? <p className="meta">Loading…</p> : (
        <>
          <div className="card" data-testid="fuel-week-summary">
            <div className="card-head"><span className="overline">Week</span></div>
            <ul className="list flush">
              <li>Days with meals: {w.daysWithMeals} of 7 · meals: {w.totalMeals}{w.avgMealsPerLoggedDay !== null ? ` · avg ${w.avgMealsPerLoggedDay}/logged day` : ''}</li>
              <li>Dinners after 21:00: {w.lateDinners.length}</li>
              <li>Dinners after 23:00: {w.veryLateDinners.length}{w.veryLateDinners.length ? ' — dinners after 23:00 can hurt sleep' : ''}</li>
              <li>Water: {w.waterDaysLogged ? [w.waterAvgGlasses !== null ? `${w.waterAvgGlasses} glasses/day` : null, w.waterAvgMl !== null ? `${w.waterAvgMl} ml/day` : null].filter(Boolean).join(' · ') + ` (${w.waterDaysLogged} days)` : 'not logged'}</li>
              <li>Training days: {w.trainingDays} · pre-workout logged: {w.trainingDaysWithPre} · post-workout logged: {w.trainingDaysWithPost}</li>
            </ul>
          </div>
          <div className="card" data-testid="fuel-week-timeline">
            <div className="card-head"><span className="overline">Eating window</span></div>
            <ul className="list flush">
              {w.days.map((d) => (
                <li key={d.date}>{shortDate(d.date)}: {d.mealCount ? `${d.mealCount} · ${d.firstMeal}–${d.lastMeal}${d.eatingWindowMin !== null ? ` (${fmtDuration(d.eatingWindowMin)})` : ''}` : 'no meals logged'}{d.trainingDay ? ' · training' : ''}</li>
              ))}
            </ul>
          </div>
        </>
      )}
    </>
  );
}
