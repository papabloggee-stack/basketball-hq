import { useLiveQuery } from 'dexie-react-hooks';
import { clearDraft, loadDraft, saveDraft } from './drafts';
import { useEffect, useState } from 'react';
import { todayLocal } from '../domain/dates';
import { shortDate } from '../share/summary';
import {
  APEX_TOV20_GOAL,
  gameMetricValue,
  splitRecentGames,
  type GameTrendMetric,
} from '../domain/games';
import { fmtDuration } from '../domain/recovery';
import { minutesToHhmm } from '../domain/workouts';
import type { Meal, SleepLog, WaterLog } from '../domain/wellbeing';
import { saveFocusGoals, v3Tables } from '../db/repo/v3';
import { wellbeingTables } from '../db/repo/wellbeing';
import { useDb } from './context';
import { pickLaterToday, resumeRoute, useNextActivity, useTodayActivities } from './homeData';
import { Check, ChevronRight, Pencil, Play, Target } from './icons';
import { Sheet } from './kit';

// Matches real games ("Game vs Dynamo", "League match", "Scrimmage"), not drills like "Game-speed shooting".
const GAME_RE = /\b(game|match|scrimmage)\b(?![- ]?(speed|like|shots?|situations?|pace|reps?)\b)|\bvs\.?\s/i;

function todayEyebrow(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y!, (m! - 1), d!);
  const wd = dt.toLocaleDateString('en-GB', { weekday: 'short' }).toUpperCase();
  const mon = dt.toLocaleDateString('en-GB', { month: 'short' }).toUpperCase();
  return `${wd} · ${d} ${mon}`;
}

export function HomeScreen(props: { go: (route: string) => void; openLog?: () => void }) {
  const db = useDb();
  const today = todayLocal();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      const d = new Date();
      setNow(d);
      // All scheduled items start on a whole minute.
      timer = setTimeout(refresh, 60_000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 20);
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, []);
  const todayItems = useTodayActivities(today);
  const nextUp = useNextActivity();
  const [trendMetric, setTrendMetric] = useState<GameTrendMetric>('tov20');
  const [editFocusOpen, setEditFocusOpen] = useState(false);

  const focusGoals = useLiveQuery(async () => {
    const rows = await v3Tables(db).focusGoals.orderBy('sortOrder').toArray();
    return rows.filter((r) => !r.deletedAt);
  }, [db]);

  const preGame = useLiveQuery(async () => {
    const rows = await v3Tables(db).gameCheckins.where('date').equals(today).toArray();
    return rows.find((r) => !r.deletedAt && r.kind === 'pre') ?? null;
  }, [db, today]);

  const games = useLiveQuery(async () => {
    const rows = await v3Tables(db).gameLogs.toArray();
    return rows.filter((r) => !r.deletedAt);
  }, [db]);

  const wellness = useLiveQuery(async () => {
    const tb = wellbeingTables(db);
    const [sleeps, meals, waters] = await Promise.all([
      tb.sleepLogs.where('date').equals(today).toArray(),
      tb.meals.where('date').equals(today).toArray(),
      tb.waterLogs.where('date').equals(today).toArray(),
    ]);
    const sleep = (sleeps as SleepLog[]).find((s) => !s.deletedAt) ?? null;
    const todayMeals = (meals as Meal[]).filter((m) => !m.deletedAt);
    const water = (waters as WaterLog[]).find((w) => !w.deletedAt) ?? null;
    return { sleep, mealCount: todayMeals.length, water };
  }, [db, today]);

  // Game day detection (FORGE review note #3: Pre-game promoted on game days ONLY, hidden otherwise)
  const scheduledGameToday = (todayItems ?? []).find(
    (item) => item.activity.typeId === 'sys-act-game' || (item.workout === null && GAME_RE.test(item.activity.title)),
  );

  // Main session for Today's Plan Hero
  const workoutItems = (todayItems ?? []).filter((item) => item.workout !== null);
  const activeWorkoutItem = workoutItems.find((item) => item.workout && item.workout.doneTop < item.workout.topLevel.length) ?? workoutItems[0] ?? null;
  const secondaryToday = pickLaterToday(todayItems ?? [], new Date(Math.max(now.getTime(), Date.now())), activeWorkoutItem?.activity.id);
  const gameLater = pickLaterToday(todayItems ?? [], new Date(Math.max(now.getTime(), Date.now())), scheduledGameToday?.activity.id);

  // Rotating Trend Card (Last 5 games vs prev 5)
  const { lastN, prevN, lastAgg, prevAgg } = splitRecentGames(games ?? [], 5);

  const waterText = wellness?.water
    ? wellness.water.unit === 'ml'
      ? `${(wellness.water.amount / 1000).toFixed(1)}L`
      : `${wellness.water.amount} gl`
    : null;

  return (
    <section className="screen" aria-label="Home" style={{ gap: 14 }}>
      {/* 1. Compact Header */}
      <div className="v3-home-head">
        <div>
          <div className="v3-eyebrow">{todayEyebrow(today)}</div>
          <h1 className="v3-title-lg" style={{ marginTop: 2 }}>Ready, Raman</h1>
        </div>

      </div>

      {/* 2. Today's Focus (1-2 Editable Coaching Priorities) */}
      <div className="v3-card-quiet" data-testid="home-focus-card">
        <div className="row between" style={{ marginBottom: 8 }}>
          <span className="v3-eyebrow">Today&apos;s focus · APEX</span>
          <button
            type="button"
            className="btn ghost sm"
            style={{ minHeight: 44, padding: '0 10px', fontSize: 12.5 }}
            onClick={() => setEditFocusOpen(true)}
            data-testid="edit-focus-btn"
          >
            <Pencil size={13} aria-hidden="true" /> Edit
          </button>
        </div>
        {focusGoals && focusGoals.length > 0 ? (
          <div className="col" style={{ gap: 7 }}>
            {focusGoals.slice(0, 2).map((g, i) => (
              <div key={g.id} className="v3-focus-item">
                <span className={`v3-focus-num ${i === 1 ? 'two' : ''}`}>{i + 1}</span>
                <span>{g.text}</span>
              </div>
            ))}
          </div>
        ) : (
          <button
            type="button"
            className="row between"
            style={{ width: '100%', background: 'transparent', border: 'none', color: 'var(--v3-text-secondary)', padding: '8px 0', minHeight: 44, textAlign: 'left', fontSize: 13.5, cursor: 'pointer' }}
            onClick={() => setEditFocusOpen(true)}
          >
            <span>Set 1–2 coaching priorities for today</span>
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        )}
      </div>

      {/* 3. Today's Plan Hero Card (01 Training Day vs 01b Game Day — SPEC §10.3, R1–R3, R14) */}
      {scheduledGameToday ? (() => {
        const defaultGoals = [
          { label: preGame?.goals?.[0]?.text || 'Personal goals set (3 goals)', done: !!preGame?.goals?.length && preGame.goals.every((g) => g.text.trim().length > 0) },
          { label: 'RESET dynamic warm-up done', done: (preGame?.warmupDoneIds?.length ?? 0) > 0 },
          { label: 'Pre-game meal logged, about 2h before', done: (wellness?.mealCount ?? 0) > 0 },
          { label: 'Water bottle and kit packed', done: !!preGame?.reflection?.trim() || ((wellness?.water?.amount ?? 0) > 0) },
        ];
        const readyCount = defaultGoals.filter((g) => g.done).length;
        return (
          <div className="v3-card-hero" data-testid="home-gameday-hero" style={{ borderColor: 'var(--v3-game-border)' }}>
            <div className="col" style={{ gap: 12 }}>
              <div className="row between">
                <span className="v3-eyebrow" style={{ color: 'var(--v3-game-text)' }}>
                  Game day{scheduledGameToday.activity.plannedStartMin != null ? ` · Tip-off ${minutesToHhmm(scheduledGameToday.activity.plannedStartMin)}` : ''}
                </span>
                <span className="v3-pill sky v3-mono">{readyCount} of 4 ready</span>
              </div>
              <div>
                <h2 className="v3-title-lg">{scheduledGameToday.activity.title}</h2>
                <div className="muted" style={{ fontSize: 13, marginTop: 3 }}>
                  Pre-game checklist · {readyCount} of 4 items ready
                </div>
              </div>
              <div className="col" style={{ gap: 6 }} data-testid="home-gameday-checklist">
                {defaultGoals.map((item, idx) => (
                  <div key={idx} className="row" style={{ gap: 8, fontSize: 13.5, opacity: item.done ? 0.65 : 1 }}>
                    <span
                      style={{
                        width: 18, height: 18, borderRadius: 5, flexShrink: 0,
                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                        background: item.done ? 'var(--v3-success-subtle)' : 'var(--v3-bg-raised)',
                        border: `1px solid ${item.done ? 'var(--v3-success)' : 'var(--v3-border-default)'}`,
                        color: 'var(--v3-success-text)',
                      }}
                      aria-hidden="true"
                    >
                      {item.done && <Check size={12} />}
                    </span>
                    <span>{item.label}</span>
                  </div>
                ))}
              </div>
              <button
                type="button"
                className="btn primary v3-lg wide"
                onClick={() => props.go('/stats/games/pregame')}
                data-testid="home-hero-pregame-btn"
              >
                <Target size={18} aria-hidden="true" /> Open pre-game checklist
              </button>
              <div className="row between" style={{ fontSize: 12.5, color: 'var(--v3-text-tertiary)', paddingTop: 2 }}>
                <span>
                  {gameLater
                    ? `Later today: ${gameLater.activity.title} · ${minutesToHhmm(gameLater.activity.plannedStartMin!)}`
                    : 'Nothing else today'}
                </span>
                <button
                  type="button"
                  style={{ background: 'transparent', border: 'none', color: 'var(--v3-game-text)', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', minHeight: 44, padding: '0 6px' }}
                  onClick={() => props.go('/stats/games/log')}
                  data-testid="home-gameday-log-game"
                >
                  Log game →
                </button>
              </div>
            </div>
          </div>
        );
      })() : (
        <div className="v3-card-hero" data-testid="home-hero-card">
          {activeWorkoutItem && activeWorkoutItem.workout ? (
            <div className="col" style={{ gap: 12 }}>
              <div className="row between">
                <span className="v3-eyebrow ember">
                  Today&apos;s main session{activeWorkoutItem.activity.plannedStartMin != null ? ` · ${minutesToHhmm(activeWorkoutItem.activity.plannedStartMin)}` : ''}
                </span>
                {activeWorkoutItem.activity.plannedDurationMin != null && (
                  <span className="v3-pill v3-mono" style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>about {activeWorkoutItem.activity.plannedDurationMin} min</span>
                )}
              </div>
              <div>
                <h2 className="v3-title-lg">{activeWorkoutItem.activity.title}</h2>
                <div className="muted" style={{ fontSize: 13, marginTop: 3 }}>
                  {activeWorkoutItem.workout.topLevel.length} planned drill{activeWorkoutItem.workout.topLevel.length === 1 ? '' : 's'} · {activeWorkoutItem.workout.doneTop} of {activeWorkoutItem.workout.topLevel.length} completed
                </div>
              </div>
              {activeWorkoutItem.workout.topLevel.length > 0 && (
                <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
                  {activeWorkoutItem.workout.topLevel.slice(0, 5).map((d) => {
                    const logged = activeWorkoutItem.workout!.drillShots[d.id];
                    const hasLogged = !d.completed && !!logged && logged.attempts > 0;
                    return (
                      <span key={d.id} className={`v3-pill ${d.completed ? 'green' : hasLogged ? 'amber' : ''}`} data-logged={hasLogged ? 'true' : undefined}>
                        {d.completed && <Check size={12} aria-hidden="true" />}
                        {d.name}{hasLogged ? ` · ${logged.makes}/${logged.attempts}` : ''}
                      </span>
                    );
                  })}
                </div>
              )}
              <button
                type="button"
                className="btn primary v3-lg wide"
                onClick={() => props.go(resumeRoute(activeWorkoutItem.workout!))}
                data-testid="home-log-session-btn"
              >
                <Play size={18} aria-hidden="true" /> {(activeWorkoutItem.workout.started || activeWorkoutItem.workout.doneTop > 0) && activeWorkoutItem.workout.doneTop < activeWorkoutItem.workout.topLevel.length ? 'Resume session' : 'Start session'}
              </button>
              <div className="row between" style={{ fontSize: 12.5, color: 'var(--v3-text-tertiary)', paddingTop: 2 }}>
                <span>
                  {secondaryToday
                    ? `Later today: ${secondaryToday.activity.title}${secondaryToday.activity.plannedStartMin != null ? ` · ${minutesToHhmm(secondaryToday.activity.plannedStartMin)}` : ''}`
                    : 'Nothing else today'}
                </span>
                <button
                  type="button"
                  style={{ background: 'transparent', border: 'none', color: 'var(--v3-text-secondary)', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', minHeight: 44, padding: '0 6px' }}
                  onClick={() => props.go('/train/schedule')}
                >
                  Schedule →
                </button>
              </div>
            </div>
          ) : (
            <div className="col" style={{ gap: 12 }}>
              <span className="v3-eyebrow ember">Today&apos;s plan</span>
              <div>
                <h2 className="v3-title-lg">No session planned today</h2>
                <div className="muted" style={{ fontSize: 13, marginTop: 3 }}>
                  Rest days count too — or jump straight into a quick shot set.
                </div>
              </div>
              <button
                type="button"
                className="btn primary v3-lg wide"
                onClick={() => props.go('/track')}
                data-testid="home-log-session-btn"
              >
                <Play size={18} aria-hidden="true" /> Start session
              </button>
              <div className="row between" style={{ fontSize: 12.5, color: 'var(--v3-text-tertiary)' }}>
                <span>{nextUp ? `Next: ${nextUp.title} · ${shortDate(nextUp.date)}` : 'Rest days count too'}</span>
                <button
                  type="button"
                  style={{ background: 'transparent', border: 'none', color: 'var(--v3-text-secondary)', fontSize: 12.5, fontWeight: 600, cursor: 'pointer', minHeight: 44, padding: '0 6px' }}
                  onClick={() => props.go('/train/schedule')}
                >
                  Schedule →
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 4. One Rotating Trend Card (Last 5 Games vs Prev 5 Games) */}
      <HomeTrendCard
        metric={trendMetric}
        setMetric={setTrendMetric}
        lastN={lastN}
        prevN={prevN}
        lastAgg={lastAgg}
        prevAgg={prevAgg}
        onOpenGames={() => props.go('/stats/games')}
        onLogGame={() => props.go('/stats/games/log')}
      />

      {/* 5. Quiet Wellness Strip (Recovery + Fuel) */}
      <div className="v3-wellness-strip">
        <button type="button" className="v3-wellness-pill" onClick={() => props.go('/me/recovery')} data-testid="home-recovery-pill">
          <div className="row" style={{ gap: 9 }}>
            <span className="v3-dot indigo" aria-hidden="true" />
            <div>
              <div style={{ fontWeight: 600, fontSize: 14 }} className="v3-mono">
                {wellness?.sleep ? fmtDuration(wellness.sleep.durationMin) : 'Log sleep'}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--v3-text-tertiary)' }}>Sleep · RESET</div>
            </div>
          </div>
          <ChevronRight size={16} color="var(--v3-text-tertiary)" aria-hidden="true" />
        </button>

        <button type="button" className="v3-wellness-pill" onClick={() => props.go('/me/fuel')} data-testid="home-fuel-pill">
          <div className="row" style={{ gap: 9 }}>
            <span className="v3-dot" style={{ background: 'var(--v3-fuel)' }} aria-hidden="true" />
            <div>
              <div style={{ fontWeight: 600, fontSize: 14 }} className="v3-mono">
                {wellness && (wellness.mealCount > 0 || waterText)
                  ? `${wellness.mealCount} ${wellness.mealCount === 1 ? 'meal' : 'meals'}${waterText ? ` · ${waterText}` : ''}`
                  : 'Log fuel'}
              </div>
              <div style={{ fontSize: 11.5, color: 'var(--v3-text-tertiary)' }}>Fuel · FUEL</div>
            </div>
          </div>
          <ChevronRight size={16} color="var(--v3-text-tertiary)" aria-hidden="true" />
        </button>
      </div>

      {editFocusOpen && (
        <FocusEditSheet
          initial={(focusGoals ?? []).map((g) => g.text)}
          onClose={() => setEditFocusOpen(false)}
          onSave={async (texts) => {
            await saveFocusGoals(db, texts);
            setEditFocusOpen(false);
          }}
        />
      )}
    </section>
  );
}

function HomeTrendCard(props: {
  metric: GameTrendMetric;
  setMetric: (m: GameTrendMetric) => void;
  lastN: ReturnType<typeof splitRecentGames>['lastN'];
  prevN: ReturnType<typeof splitRecentGames>['prevN'];
  lastAgg: ReturnType<typeof splitRecentGames>['lastAgg'];
  prevAgg: ReturnType<typeof splitRecentGames>['prevAgg'];
  onOpenGames: () => void;
  onLogGame: () => void;
}) {
  const { metric, setMetric, lastN, prevN, lastAgg, prevAgg } = props;
  if (lastN.length === 0) {
    return (
      <div className="v3-card" data-testid="home-trend-card">
        <div className="row between" style={{ marginBottom: 8 }}>
          <span className="v3-eyebrow">Game trend · Per 20 min</span>
          <button type="button" className="v3-pill sky" style={{ cursor: 'pointer' }} onClick={props.onLogGame}>
            + Log game
          </button>
        </div>
        <div className="muted" style={{ fontSize: 13.5 }}>
          Log games to track TOV/20, AST:TO, FT%, and TS% across your last 5 games.
        </div>
      </div>
    );
  }

  let headline = '—';
  let unit = '';
  let deltaText: string | null = null;
  let deltaGood = true;
  let goalLabel = '';
  let goalVal: number | null = null;

  if (metric === 'tov20') {
    headline = lastAgg.tovPer20 != null ? lastAgg.tovPer20.toFixed(1) : '—';
    unit = 'TOV / 20 min';
    goalLabel = `Goal ≤ ${APEX_TOV20_GOAL.toFixed(1)}`;
    goalVal = APEX_TOV20_GOAL;
    if (lastAgg.tovPer20 != null && prevN.length > 0 && prevAgg.tovPer20 != null) {
      const d = lastAgg.tovPer20 - prevAgg.tovPer20;
      deltaGood = d <= 0;
      deltaText = `${d <= 0 ? '↓' : '↑'} ${Math.abs(d).toFixed(1)} vs prev ${prevN.length}`;
    }
  } else if (metric === 'astTo') {
    headline = lastAgg.astTo.display;
    unit = 'AST : TO';
    goalLabel = 'Goal ≥ 2.0';
    goalVal = 2.0;
    if (lastAgg.astTo.value != null && Number.isFinite(lastAgg.astTo.value) && prevN.length > 0 && prevAgg.astTo.value != null && Number.isFinite(prevAgg.astTo.value)) {
      const d = lastAgg.astTo.value - prevAgg.astTo.value;
      deltaGood = d >= 0;
      deltaText = `${d >= 0 ? '↑' : '↓'} ${Math.abs(d).toFixed(1)} vs prev ${prevN.length}`;
    }
  } else if (metric === 'ftPct') {
    headline = lastAgg.ftPct != null ? `${Math.round(lastAgg.ftPct)}%` : '—';
    unit = lastAgg.ftaPer20 != null ? `FT% · ${lastAgg.ftaPer20.toFixed(1)} FTA/20` : 'FT%';
    goalLabel = 'Goal ≥ 75%';
    goalVal = 75;
    if (lastAgg.ftPct != null && prevN.length > 0 && prevAgg.ftPct != null) {
      const d = lastAgg.ftPct - prevAgg.ftPct;
      deltaGood = d >= 0;
      deltaText = `${d >= 0 ? '↑' : '↓'} ${Math.abs(Math.round(d))}% vs prev ${prevN.length}`;
    }
  } else {
    headline = lastAgg.tsPct != null ? `${lastAgg.tsPct.toFixed(1)}%` : '—';
    unit = 'True shooting';
    goalLabel = 'Goal ≥ 52%';
    goalVal = 52;
    if (lastAgg.tsPct != null && prevN.length > 0 && prevAgg.tsPct != null) {
      const d = lastAgg.tsPct - prevAgg.tsPct;
      deltaGood = d >= 0;
      deltaText = `${d >= 0 ? '↑' : '↓'} ${Math.abs(d).toFixed(1)}% vs prev ${prevN.length}`;
    }
  }

  const pts = lastN.map((g) => gameMetricValue(g, metric)).filter((v): v is number => v !== null && Number.isFinite(v));

  return (
    <div className="v3-card" data-testid="home-trend-card">
      <div className="row between" style={{ gap: 8, marginBottom: 10 }}>
        <span className="v3-eyebrow">Game trend · Last {lastN.length}</span>
        <div className="row" style={{ gap: 4 }}>
          {([
            ['tov20', 'TOV/20'],
            ['astTo', 'AST:TO'],
            ['ftPct', 'FT%'],
            ['tsPct', 'TS%'],
          ] as [GameTrendMetric, string][]).map(([m, label]) => (
            <button
              key={m}
              type="button"
              className={`v3-pill ${metric === m ? 'active' : ''}`}
              style={{ cursor: 'pointer', padding: '3px 8px', fontSize: 11 }}
              onClick={() => setMetric(m)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="row between" style={{ alignItems: 'flex-end', gap: 12 }} onClick={props.onOpenGames}>
        <div>
          <div className="row" style={{ alignItems: 'baseline', gap: 8 }}>
            <span className="v3-stat-lg">{headline}</span>
            <span className="muted" style={{ fontSize: 12.5 }}>{unit}</span>
          </div>
          <div className="row" style={{ gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
            {deltaText && <span className={`v3-pill ${deltaGood ? 'green' : 'red'}`}>{deltaText}</span>}
            {goalLabel && <span style={{ fontSize: 12, color: 'var(--v3-text-tertiary)' }}>{goalLabel}</span>}
          </div>
        </div>
        {pts.length >= 2 && <MiniSparkline values={pts} goal={goalVal} />}
      </div>
    </div>
  );
}

function MiniSparkline({ values, goal }: { values: number[]; goal: number | null }) {
  const w = 112;
  const h = 46;
  const pad = 6;
  const all = goal != null ? [...values, goal] : values;
  const min = Math.min(...all);
  const max = Math.max(...all);
  const span = Math.max(max - min, 0.5);
  const xAt = (i: number) => pad + (i / Math.max(values.length - 1, 1)) * (w - pad * 2);
  const yAt = (v: number) => h - pad - ((v - min) / span) * (h - pad * 2);
  const poly = values.map((v, i) => `${xAt(i).toFixed(1)},${yAt(v).toFixed(1)}`).join(' ');
  const area = `${xAt(0).toFixed(1)},${h} ${poly} ${xAt(values.length - 1).toFixed(1)},${h}`;
  const lastX = xAt(values.length - 1);
  const lastY = yAt(values[values.length - 1]!);

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" style={{ flexShrink: 0 }}>
      <defs>
        <linearGradient id="v3SparkGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FF6B1A" stopOpacity="0.26" />
          <stop offset="100%" stopColor="#FF6B1A" stopOpacity="0" />
        </linearGradient>
      </defs>
      {goal != null && (
        <line x1={pad} x2={w - pad} y1={yAt(goal)} y2={yAt(goal)} stroke="#22C55E" strokeOpacity="0.55" strokeWidth="1" strokeDasharray="3 3" />
      )}
      <polygon points={area} fill="url(#v3SparkGrad)" />
      <polyline points={poly} fill="none" stroke="#FF6B1A" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={lastX} cy={lastY} r="3.5" fill="#FF6B1A" stroke="#07080A" strokeWidth="1.5" />
    </svg>
  );
}

function FocusEditSheet(props: { initial: string[]; onClose: () => void; onSave: (texts: string[]) => Promise<void> }) {
  const saved = useState(() => loadDraft<{ f1: string; f2: string }>('focus-goals'))[0];
  const [restored] = useState(!!saved);
  const [f1, setF1] = useState(saved?.f1 ?? props.initial[0] ?? '');
  const [f2, setF2] = useState(saved?.f2 ?? props.initial[1] ?? '');
  const dirty = f1 !== (props.initial[0] ?? '') || f2 !== (props.initial[1] ?? '');
  useEffect(() => {
    if (dirty) saveDraft('focus-goals', { f1, f2 });
  }, [dirty, f1, f2]);
  const [saving, setSaving] = useState(false);

  async function submit() {
    setSaving(true);
    try {
      await props.onSave([f1, f2]);
      clearDraft('focus-goals');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet
      title="Today's focus"
      onClose={props.onClose}
      testId="focus-edit-sheet"
      dirty={dirty}
      onKeepDraft={() => { saveDraft('focus-goals', { f1, f2 }); props.onClose(); }}
      onDiscard={() => { clearDraft('focus-goals'); props.onClose(); }}
    >
      {(restored || dirty) && <span className="pill" style={{ alignSelf: 'flex-start', fontSize: 11.5 }}>{restored ? 'Draft restored' : 'Draft saved'}</span>}
      <div className="col" style={{ gap: 12, marginTop: 10 }}>
        <p className="muted" style={{ fontSize: 13 }}>
          Keep 1–2 short coaching priorities from APEX or your last game review.
        </p>
        <label className="field">
          <span>Priority 1</span>
          <input
            type="text"
            value={f1}
            onChange={(e) => setF1(e.target.value)}
            placeholder="e.g. TOV ≤ 2 per game — slow down in traffic"
            maxLength={100}
            data-testid="focus-input-1"
          />
        </label>
        <label className="field">
          <span>Priority 2 (optional)</span>
          <input
            type="text"
            value={f2}
            onChange={(e) => setF2(e.target.value)}
            placeholder="e.g. Two-foot finishes off both R & L hands"
            maxLength={100}
            data-testid="focus-input-2"
          />
        </label>
        <button type="button" className="btn primary wide v3-lg" disabled={saving} onClick={submit} data-testid="focus-save-btn">
          {saving ? 'Saving…' : 'Save focus'}
        </button>
      </div>
    </Sheet>
  );
}
