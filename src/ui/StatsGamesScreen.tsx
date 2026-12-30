import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { todayLocal } from '../domain/dates';
import { shortDate } from '../share/summary';
import {
  APEX_TOV20_GOAL,
  DEFAULT_PREGAME_WARMUP,
  TURNOVER_TAGS,
  TURNOVER_TAG_COLOR,
  TURNOVER_TAG_LABEL,
  astToRatio,
  emptyTurnoverTags,
  gameMetricValue,
  splitRecentGames,
  tsPct,
  type FilmClip,
  type GameCheckinGoal,
  type GameTrendMetric,
  type GoalScore,
  type TurnoverTag,
} from '../domain/games';
import { addFilmClip, deleteGameLog, saveGameCheckin, saveGameLog, v3Tables } from '../db/repo/v3';
import { useDb } from './context';
import { Check, Clapperboard, Film, Plus, Target, Trash2 } from './icons';
import { DisabledHint, Toast } from './kit';
import { clearDraft, emitGlobalToast, loadDraft, saveDraft } from './drafts';

export function StatsGamesScreen(props: { go: (r: string) => void }) {
  const db = useDb();
  const [metric, setMetric] = useState<GameTrendMetric>('tov20');
  const games = useLiveQuery(async () => {
    const rows = await v3Tables(db).gameLogs.toArray();
    return rows.filter((g) => !g.deletedAt).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  }, [db]);
  const clips = useLiveQuery(async () => (await v3Tables(db).filmClips.toArray()).filter((c) => !c.deletedAt), [db], [] as FilmClip[]);

  if (games === undefined) return <div className="v3-card-quiet muted">Loading games…</div>;

  const { lastN, prevN, lastAgg, prevAgg } = splitRecentGames(games, 5);

  if (games.length === 0) {
    return (
      <div className="col" style={{ gap: 14 }} data-testid="stats-games-empty">
        <div className="v3-empty-card">
          <svg width="56" height="42" viewBox="0 0 56 42" fill="none" aria-hidden="true">
            <rect x="2" y="2" width="52" height="38" rx="6" stroke="#334155" strokeWidth="1.5" strokeDasharray="4 3" />
            <rect x="18" y="2" width="20" height="16" stroke="#334155" strokeWidth="1.5" />
            <circle cx="28" cy="10" r="3.2" stroke="#FF6B1A" strokeWidth="2" />
            <path d="M10 2 C10 26 46 26 46 2" stroke="#334155" strokeWidth="1.5" />
          </svg>
          <div className="v3-title-md">No games logged yet</div>
          <p className="muted" style={{ fontSize: 13.5, maxWidth: 290 }}>
            Log your game box line and turnover types to track Per-20 impact (TOV/20, AST:TO, FT%, TS%) for APEX.
          </p>
          <div className="row" style={{ gap: 8, marginTop: 4, flexWrap: 'wrap', justifyContent: 'center' }}>
            <button type="button" className="btn primary" onClick={() => props.go('/stats/games/log')} data-testid="games-log-first-btn">
              <Plus size={16} aria-hidden="true" /> Log game
            </button>
            <button type="button" className="btn secondary" onClick={() => props.go('/stats/games/pregame')} data-testid="games-pregame-empty-btn">
              <Target size={16} aria-hidden="true" /> Pre-game checklist
            </button>
          </div>
        </div>
      </div>
    );
  }

  const tovDelta = lastAgg.tovPer20 != null && prevN.length > 0 && prevAgg.tovPer20 != null
    ? lastAgg.tovPer20 - prevAgg.tovPer20
    : null;

  const trendValues = lastN.map((g) => ({
    label: shortDate(g.date).replace(/,.*$/, ''),
    val: gameMetricValue(g, metric),
  })).filter((p): p is { label: string; val: number } => p.val !== null && Number.isFinite(p.val));

  const prevAvg = prevN.length > 0
    ? (metric === 'tov20' ? prevAgg.tovPer20 : metric === 'astTo' ? (Number.isFinite(prevAgg.astTo.value) ? prevAgg.astTo.value : null) : metric === 'ftPct' ? prevAgg.ftPct : prevAgg.tsPct)
    : null;

  const goalForMetric = metric === 'tov20' ? APEX_TOV20_GOAL : metric === 'astTo' ? 2.0 : metric === 'ftPct' ? 75 : 52;
  const goalText = metric === 'tov20' ? 'Goal ≤ 2.0' : metric === 'astTo' ? 'Goal ≥ 2.0' : metric === 'ftPct' ? 'Goal ≥ 75%' : 'Goal ≥ 52%';

  return (
    <div className="col" style={{ gap: 14 }} data-testid="stats-games-view">
      {/* Per-20 Game Impact Hero */}
      <div className="v3-card-hero" data-testid="games-per20-hero">
        <div className="row between" style={{ marginBottom: 10 }}>
          <span className="v3-eyebrow ember">Per-20 game impact · Last {lastN.length} {lastN.length === 1 ? 'game' : 'games'}</span>
          {tovDelta !== null && (
            <span className={`v3-pill ${tovDelta <= 0 ? 'green' : 'red'}`}>
              {tovDelta <= 0 ? '↓' : '↑'} {Math.abs(tovDelta).toFixed(1)} TOV/20
            </span>
          )}
        </div>
        <div className="row between" style={{ alignItems: 'flex-end', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <div className="v3-stat-hero" data-testid="hero-tov20">{lastAgg.tovPer20 != null ? lastAgg.tovPer20.toFixed(1) : '—'}</div>
            <div className="muted" style={{ fontSize: 12.5, marginTop: 4 }}>TOV / 20 min · Goal ≤ 2.0</div>
          </div>
          <div className="row" style={{ gap: 16 }}>
            <div>
              <div className="v3-eyebrow">AST:TO</div>
              <div className="v3-stat-md" style={{ color: '#86EFAC', marginTop: 2 }} data-testid="hero-ast-to">{lastAgg.astTo.display}</div>
            </div>
            <div>
              <div className="v3-eyebrow">FT%</div>
              <div className="v3-stat-md" style={{ marginTop: 2 }} data-testid="hero-ft-pct">
                {lastAgg.ftPct != null ? `${Math.round(lastAgg.ftPct)}%` : '—'}
              </div>
              {lastAgg.ftaPer20 != null && <div className="dim v3-mono" style={{ fontSize: 11 }}>{lastAgg.ftaPer20.toFixed(1)}/20</div>}
            </div>
            <div>
              <div className="v3-eyebrow">TS%</div>
              <div className="v3-stat-md" style={{ marginTop: 2 }} data-testid="hero-ts-pct">
                {lastAgg.tsPct != null ? `${lastAgg.tsPct.toFixed(1)}%` : '—'}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* SVG Trend Line Chart */}
      <div className="v3-card" data-testid="games-trend-chart">
        <div className="row between" style={{ gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
          <div className="row" style={{ gap: 4 }}>
            {([
              ['tov20', 'TOV/20'],
              ['astTo', 'AST:TO'],
              ['tsPct', 'TS%'],
              ['ftPct', 'FT%'],
            ] as [GameTrendMetric, string][]).map(([m, label]) => (
              <button key={m} type="button" className={`v3-pill ${metric === m ? 'active' : ''}`} style={{ cursor: 'pointer' }} onClick={() => setMetric(m)}>
                {label}
              </button>
            ))}
          </div>
          {prevAvg != null && (
            <span className="dim v3-mono" style={{ fontSize: 11.5 }}>Prev {prevN.length} avg: {prevAvg.toFixed(1)}</span>
          )}
        </div>
        {trendValues.length >= 2 ? (
          <TrendSvgChart points={trendValues} goal={goalForMetric} goalText={goalText} prevAvg={prevAvg} />
        ) : (
          <p className="muted" style={{ fontSize: 13 }}>Log at least 2 games to display the trend line.</p>
        )}
      </div>

      {/* Secondary Per-20 Strip */}
      <div className="grid-4" style={{ gap: 8 }}>
        <div className="v3-card-quiet" style={{ padding: '10px 10px' }}>
          <div className="v3-eyebrow" style={{ whiteSpace: 'nowrap' }}>Rim C%</div>
          <div className="v3-stat-md" style={{ marginTop: 4 }}>
            {lastAgg.rimContPct != null ? `${Math.round(lastAgg.rimContPct)}%` : '—'}
          </div>
        </div>
        <div className="v3-card-quiet" style={{ padding: '10px 10px' }}>
          <div className="v3-eyebrow">REB/20</div>
          <div className="v3-stat-md" style={{ marginTop: 4 }}>
            {lastAgg.rebPer20 != null ? lastAgg.rebPer20.toFixed(1) : '—'}
          </div>
        </div>
        <div className="v3-card-quiet" style={{ padding: '10px 10px' }}>
          <div className="v3-eyebrow">STL/20</div>
          <div className="v3-stat-md" style={{ marginTop: 4 }}>
            {lastAgg.stlPer20 != null ? lastAgg.stlPer20.toFixed(1) : '—'}
          </div>
        </div>
        <div className="v3-card-quiet" style={{ padding: '10px 10px' }}>
          <div className="v3-eyebrow">PF/20</div>
          <div className="v3-stat-md" style={{ marginTop: 4 }}>
            {lastAgg.pfPer20 != null ? lastAgg.pfPer20.toFixed(1) : '—'}
          </div>
        </div>
      </div>

      {/* Turnover Tag Breakdown */}
      <div className="v3-card" data-testid="turnover-breakdown-card">
        <div className="row between" style={{ marginBottom: 10 }}>
          <span className="v3-eyebrow">Turnover types (Last {lastN.length} · {lastAgg.taggedTurnoversTotal} tagged)</span>
        </div>
        {lastAgg.taggedTurnoversTotal > 0 ? (
          <>
            <div style={{ display: 'flex', height: 10, borderRadius: 999, overflow: 'hidden', gap: 2, marginBottom: 10 }}>
              {TURNOVER_TAGS.filter((t) => lastAgg.turnoverTags[t] > 0).map((t) => (
                <div
                  key={t}
                  style={{
                    flex: lastAgg.turnoverTags[t],
                    background: TURNOVER_TAG_COLOR[t],
                  }}
                  title={`${TURNOVER_TAG_LABEL[t]}: ${lastAgg.turnoverTags[t]}`}
                />
              ))}
            </div>
            <div className="row" style={{ flexWrap: 'wrap', gap: 10, fontSize: 12.5 }}>
              {TURNOVER_TAGS.filter((t) => lastAgg.turnoverTags[t] > 0).map((t) => (
                <span key={t} className="row" style={{ gap: 5 }}>
                  <b style={{ color: TURNOVER_TAG_COLOR[t] }}>{lastAgg.turnoverTags[t]}</b>
                  <span className="muted">{TURNOVER_TAG_LABEL[t]}</span>
                </span>
              ))}
            </div>
          </>
        ) : (
          <p className="muted" style={{ fontSize: 13 }}>Tag turnover causes when logging a game or post-game check-in.</p>
        )}
      </div>

      {/* Quick Action Row */}
      <div className="grid-3" style={{ gap: 8 }}>
        <button type="button" className="btn primary sm" onClick={() => props.go('/stats/games/log')} data-testid="games-log-btn">
          <Plus size={15} aria-hidden="true" /> Log game
        </button>
        <button type="button" className="btn secondary sm" onClick={() => props.go('/stats/games/pregame')} data-testid="games-pregame-btn">
          <Target size={15} aria-hidden="true" /> Pre-game
        </button>
        <button type="button" className="btn secondary sm" onClick={() => props.go('/stats/games/postgame')} data-testid="games-postgame-btn">
          <Check size={15} aria-hidden="true" /> Check-in
        </button>
      </div>

      {/* Recent Games List */}
      <div className="col" style={{ gap: 8 }} data-testid="recent-games-list">
        <span className="v3-eyebrow">Recent games</span>
        {games.map((g) => {
          const gClips = clips.filter((c) => c.gameId === g.id);
          const gAstTo = astToRatio(g.ast, g.tov).display;
          return (
            <button
              key={g.id}
              type="button"
              className="v3-drill-row"
              style={{ width: '100%', textAlign: 'left', cursor: 'pointer' }}
              onClick={() => props.go(`/stats/games/postgame/${g.id}`)}
              data-testid={`game-row-${g.id}`}
            >
              <div style={{ minWidth: 0 }}>
                <div className="row" style={{ gap: 6 }}>
                  <span style={{ fontWeight: 600, fontSize: 15 }}>vs. {g.opponent}</span>
                  {g.result && (
                    <span className={`v3-pill ${g.result === 'W' ? 'green' : 'red'}`} style={{ padding: '1px 7px', fontSize: 11 }}>
                      {g.result}{g.scoreUs != null && g.scoreThem != null ? ` ${g.scoreUs}–${g.scoreThem}` : ''}
                    </span>
                  )}
                </div>
                <div className="dim v3-mono" style={{ fontSize: 12, marginTop: 2 }}>
                  {shortDate(g.date)} · {g.minutes}m · {g.pts} PTS · {g.ast} AST · {g.tov} TOV ({gAstTo})
                </div>
              </div>
              {gClips.length > 0 && (
                <span className="v3-pill sky">
                  <Film size={12} aria-hidden="true" /> {gClips.length}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function TrendSvgChart(props: { points: { label: string; val: number }[]; goal: number; goalText: string; prevAvg: number | null }) {
  const w = 340;
  const h = 132;
  const padL = 28;
  const padR = 16;
  const padT = 14;
  const padB = 24;
  const vals = props.points.map((p) => p.val);
  const all = [...vals, props.goal, ...(props.prevAvg != null ? [props.prevAvg] : [])];
  const min = Math.max(0, Math.floor(Math.min(...all) * 0.85));
  const max = Math.ceil(Math.max(...all) * 1.15) || 1;
  const span = Math.max(max - min, 1);

  const xAt = (i: number) => padL + (i / Math.max(props.points.length - 1, 1)) * (w - padL - padR);
  const yAt = (v: number) => padT + (1 - (v - min) / span) * (h - padT - padB);
  const poly = props.points.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.val).toFixed(1)}`).join(' ');
  const area = `${xAt(0).toFixed(1)},${h - padB} ${poly} ${xAt(props.points.length - 1).toFixed(1)},${h - padB}`;

  return (
    <svg viewBox={`0 0 ${w} ${h}`} width="100%" style={{ display: 'block', overflow: 'visible' }} role="img" aria-label="Game trend chart">
      <defs>
        <linearGradient id="v3TrendArea" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#FF6B1A" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#FF6B1A" stopOpacity="0" />
        </linearGradient>
      </defs>
      {[0, 0.5, 1].map((t) => {
        const y = padT + t * (h - padT - padB);
        const v = max - t * span;
        return (
          <g key={t}>
            <line x1={padL} x2={w - padR} y1={y} y2={y} stroke="rgba(255,255,255,0.06)" strokeWidth="1" />
            <text x={padL - 6} y={y + 3} textAnchor="end" fill="#687283" fontSize="10" fontFamily="var(--v3-font-mono)">
              {v.toFixed(0)}
            </text>
          </g>
        );
      })}
      {/* Goal threshold line */}
      <line x1={padL} x2={w - padR} y1={yAt(props.goal)} y2={yAt(props.goal)} stroke="#22C55E" strokeOpacity="0.65" strokeWidth="1.2" strokeDasharray="4 3" />
      <text x={padL + 4} y={yAt(props.goal) - 4} fill="#86EFAC" fontSize="10" fontWeight="600">{props.goalText}</text>
      {/* Trend area + line + dots */}
      <polygon points={area} fill="url(#v3TrendArea)" />
      <polyline points={poly} fill="none" stroke="#FF6B1A" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      {props.points.map((p, i) => (
        <g key={i}>
          <circle cx={xAt(i)} cy={yAt(p.val)} r={i === props.points.length - 1 ? 4.5 : 3.2} fill="#FF6B1A" stroke="#07080A" strokeWidth="1.5" />
          <text x={xAt(i)} y={h - 6} textAnchor={props.points.length > 1 && i === 0 ? 'start' : props.points.length > 1 && i === props.points.length - 1 ? 'end' : 'middle'} fill={i === props.points.length - 1 ? '#F5F7FA' : '#687283'} fontSize="10">
            {p.label}
          </text>
        </g>
      ))}
    </svg>
  );
}

/** Log a game with full box score + turnover tags (#/stats/games/log) */
interface GameLogDraft {
  date: string; opponent: string; result: 'W' | 'L' | ''; scoreUs: string; scoreThem: string;
  minutes: string; pts: string; fgm: string; fga: string; tpm: string; tpa: string;
  ftm: string; fta: string; oreb: string; dreb: string; ast: string; tov: string;
  stl: string; pf: string; tags: Record<TurnoverTag, number>; coachFeedback: string; reflection: string;
}

export function GameLogFormScreen(props: { go: (r: string) => void }) {
  const db = useDb();
  const savedDraft = loadDraft<GameLogDraft>('log-game');
  const [restored] = useState(!!savedDraft);
  const opponentRef = useRef<HTMLInputElement>(null);
  const [date, setDate] = useState(savedDraft?.date ?? todayLocal());
  const [opponent, setOpponent] = useState(savedDraft?.opponent ?? '');
  const [result, setResult] = useState<'W' | 'L' | ''>(savedDraft?.result === 'W' || savedDraft?.result === 'L' ? savedDraft.result : '');
  const [scoreUs, setScoreUs] = useState(savedDraft?.scoreUs ?? '');
  const [scoreThem, setScoreThem] = useState(savedDraft?.scoreThem ?? '');
  const [minutes, setMinutes] = useState(savedDraft?.minutes ?? '');
  const [pts, setPts] = useState(savedDraft?.pts ?? '0');
  const [fgm, setFgm] = useState(savedDraft?.fgm ?? '0');
  const [fga, setFga] = useState(savedDraft?.fga ?? '0');
  const [tpm, setTpm] = useState(savedDraft?.tpm ?? '0');
  const [tpa, setTpa] = useState(savedDraft?.tpa ?? '0');
  const [ftm, setFtm] = useState(savedDraft?.ftm ?? '0');
  const [fta, setFta] = useState(savedDraft?.fta ?? '0');
  const [oreb, setOreb] = useState(savedDraft?.oreb ?? '0');
  const [dreb, setDreb] = useState(savedDraft?.dreb ?? '0');
  const [ast, setAst] = useState(savedDraft?.ast ?? '0');
  const [tov, setTov] = useState(savedDraft?.tov ?? '0');
  const [stl, setStl] = useState(savedDraft?.stl ?? '0');
  const [pf, setPf] = useState(savedDraft?.pf ?? '0');
  const [tags, setTags] = useState<Record<TurnoverTag, number>>(savedDraft?.tags ?? emptyTurnoverTags());
  const [coachFeedback, setCoachFeedback] = useState(savedDraft?.coachFeedback ?? '');
  const [reflection, setReflection] = useState(savedDraft?.reflection ?? '');

  const hasChanges = !!(opponent.trim() || scoreUs.trim() || scoreThem.trim() || Number(pts) > 0 || coachFeedback.trim() || reflection.trim());
  // L13: leaving with typed input asks Keep draft / Keep editing / Discard changes (input is already kept as a draft).
  const [leaveAsk, setLeaveAsk] = useState(false);
  const guardRef = useRef(false);
  guardRef.current = hasChanges || restored;
  const allowLeave = useRef(false);
  useEffect(() => {
    const onBackClick = (e: MouseEvent) => {
      const btn = (e.target as HTMLElement | null)?.closest?.('[data-testid="back"]');
      if (!btn || !guardRef.current || allowLeave.current) return;
      e.preventDefault();
      e.stopPropagation();
      setLeaveAsk(true);
    };
    document.addEventListener('click', onBackClick, true);
    return () => document.removeEventListener('click', onBackClick, true);
  }, []);
  useEffect(() => {
    if (hasChanges) {
      saveDraft<GameLogDraft>('log-game', {
        date, opponent, result, scoreUs, scoreThem, minutes, pts, fgm, fga, tpm, tpa, ftm, fta,
        oreb, dreb, ast, tov, stl, pf, tags, coachFeedback, reflection,
      });
    }
  }, [hasChanges, date, opponent, result, scoreUs, scoreThem, minutes, pts, fgm, fga, tpm, tpa, ftm, fta, oreb, dreb, ast, tov, stl, pf, tags, coachFeedback, reflection]);

  function bumpTag(t: TurnoverTag, delta: number) {
    setTags((prev) => ({ ...prev, [t]: Math.max(0, (prev[t] ?? 0) + delta) }));
  }

  async function onSave() {
    if (!opponent.trim()) {
      opponentRef.current?.focus();
      return;
    }
    if (result !== 'W' && result !== 'L') return;
    if (!minutes.trim()) return;
    const taggedSum = TURNOVER_TAGS.reduce((s, t) => s + (tags[t] ?? 0), 0);
    const tovNum = Math.max(Number(tov) || 0, taggedSum);
    const saved = await saveGameLog(db, {
      date,
      opponent: opponent.trim(),
      result,
      scoreUs: scoreUs.trim() ? Number(scoreUs) : null,
      scoreThem: scoreThem.trim() ? Number(scoreThem) : null,
      minutes: Number(minutes) || 0,
      pts: Number(pts) || 0,
      fgm: Number(fgm) || 0,
      fga: Number(fga) || 0,
      tpm: Number(tpm) || 0,
      tpa: Number(tpa) || 0,
      ftm: Number(ftm) || 0,
      fta: Number(fta) || 0,
      oreb: Number(oreb) || 0,
      dreb: Number(dreb) || 0,
      ast: Number(ast) || 0,
      tov: tovNum,
      stl: Number(stl) || 0,
      pf: Number(pf) || 0,
      turnoverTags: tags,
      coachFeedback,
      reflection,
    });
    clearDraft('log-game');
    emitGlobalToast('Game saved');
    props.go(`/stats/games/postgame/${saved.id}`);
  }

  return (
    <section className="screen" aria-label="Log game" style={{ gap: 14 }}>
      <div className="v3-card col" style={{ gap: 12 }}>
        <span className="v3-eyebrow sky">Game details</span>
        <div className="grid-2" style={{ gap: 10 }}>
          <label className="field"><span>Date</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} data-testid="glog-date" /></label>
          <label className="field"><span>Opponent</span><input ref={opponentRef} type="text" value={opponent} onChange={(e) => setOpponent(e.target.value)} placeholder="e.g. Dynamo U16" data-testid="glog-opponent" /></label>
        </div>
        <div className="grid-3" style={{ gap: 8 }}>
          <div className="field">
            <span>Result</span>
            <div className="seg">
              <button type="button" className={result === 'W' ? 'on' : ''} aria-pressed={result === 'W'} onClick={() => setResult('W')} data-testid="glog-result-w">W</button>
              <button type="button" className={result === 'L' ? 'on' : ''} aria-pressed={result === 'L'} onClick={() => setResult('L')} data-testid="glog-result-l">L</button>
            </div>
          </div>
          <label className="field"><span>Us</span><input type="number" inputMode="numeric" value={scoreUs} onChange={(e) => setScoreUs(e.target.value)} placeholder="68" /></label>
          <label className="field"><span>Them</span><input type="number" inputMode="numeric" value={scoreThem} onChange={(e) => setScoreThem(e.target.value)} placeholder="61" /></label>
        </div>
      </div>

      <div className="v3-card col" style={{ gap: 10 }}>
        <span className="v3-eyebrow">Box line</span>
        <div className="grid-4" style={{ gap: 8 }}>
          <label className="field"><span>MIN</span><input type="number" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} placeholder="e.g. 16" data-testid="glog-min" /></label>
          <label className="field"><span>PTS</span><input type="number" inputMode="numeric" value={pts} onChange={(e) => setPts(e.target.value)} data-testid="glog-pts" /></label>
          <label className="field"><span>AST</span><input type="number" inputMode="numeric" value={ast} onChange={(e) => setAst(e.target.value)} data-testid="glog-ast" /></label>
          <label className="field"><span>TOV</span><input type="number" inputMode="numeric" value={tov} onChange={(e) => setTov(e.target.value)} data-testid="glog-tov" /></label>
          <label className="field"><span>FGM</span><input type="number" inputMode="numeric" value={fgm} onChange={(e) => setFgm(e.target.value)} data-testid="glog-fgm" /></label>
          <label className="field"><span>FGA</span><input type="number" inputMode="numeric" value={fga} onChange={(e) => setFga(e.target.value)} data-testid="glog-fga" /></label>
          <label className="field"><span>3PM</span><input type="number" inputMode="numeric" value={tpm} onChange={(e) => setTpm(e.target.value)} /></label>
          <label className="field"><span>3PA</span><input type="number" inputMode="numeric" value={tpa} onChange={(e) => setTpa(e.target.value)} /></label>
          <label className="field"><span>FTM</span><input type="number" inputMode="numeric" value={ftm} onChange={(e) => setFtm(e.target.value)} data-testid="glog-ftm" /></label>
          <label className="field"><span>FTA</span><input type="number" inputMode="numeric" value={fta} onChange={(e) => setFta(e.target.value)} data-testid="glog-fta" /></label>
          <label className="field"><span>OREB</span><input type="number" inputMode="numeric" value={oreb} onChange={(e) => setOreb(e.target.value)} /></label>
          <label className="field"><span>DREB</span><input type="number" inputMode="numeric" value={dreb} onChange={(e) => setDreb(e.target.value)} /></label>
          <label className="field"><span>STL</span><input type="number" inputMode="numeric" value={stl} onChange={(e) => setStl(e.target.value)} /></label>
          <label className="field"><span>PF</span><input type="number" inputMode="numeric" value={pf} onChange={(e) => setPf(e.target.value)} /></label>
        </div>
      </div>

      <div className="v3-card col" style={{ gap: 10 }}>
        <span className="v3-eyebrow">Tag turnovers (tap to add)</span>
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {TURNOVER_TAGS.map((t) => (
            <button
              key={t}
              type="button"
              className={`v3-pill ${tags[t] > 0 ? 'amber' : ''}`}
              style={{ cursor: 'pointer', minHeight: 38 }}
              onClick={() => bumpTag(t, 1)}
              data-testid={`glog-tag-${t}`}
            >
              {TURNOVER_TAG_LABEL[t]} · {tags[t]}
            </button>
          ))}
        </div>
      </div>

      <div className="v3-card col" style={{ gap: 10 }}>
        <label className="field">
          <span>Coach feedback (optional)</span>
          <input type="text" value={coachFeedback} onChange={(e) => setCoachFeedback(e.target.value)} placeholder="e.g. Stay on two feet in the paint" />
        </label>
        <label className="field">
          <span>1–2 line reflection</span>
          <textarea rows={2} value={reflection} onChange={(e) => setReflection(e.target.value)} placeholder="What worked and what to clean up next game?" />
        </label>
      </div>

      {(restored || hasChanges) && (
        <div className="row between" style={{ alignItems: 'center' }}>
          <span className="pill" style={{ fontSize: 11.5 }}>{restored ? 'Draft restored' : 'Draft saved'}</span>
          <button type="button" className="btn ghost sm danger-text" onClick={() => { clearDraft('log-game'); setOpponent(''); setScoreUs(''); setScoreThem(''); setCoachFeedback(''); setReflection(''); }}>Discard draft</button>
        </div>
      )}
      <button type="button" className="btn primary wide v3-lg" disabled={!opponent.trim() || !result || !minutes.trim()} onClick={() => void onSave()} data-testid="glog-save-btn">
        Save game &amp; open 2-min check-in
      </button>
      {leaveAsk && (
        <div className="scrim center" style={{ zIndex: 70 }} data-testid="unsaved-sheet-prompt">
          <div className="dialog" role="alertdialog" aria-modal="true" aria-label="Unsaved changes">
            <h2>Keep your draft?</h2>
            <p>You have unsaved changes in Log game. You can keep them as a draft on this phone or discard them.</p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
              <button type="button" className="btn primary" data-testid="unsaved-keep-draft" onClick={() => { setLeaveAsk(false); allowLeave.current = true; props.go('/stats/games'); }}>Keep draft</button>
              <button type="button" className="btn secondary" data-testid="unsaved-keep-editing" onClick={() => setLeaveAsk(false)}>Keep editing</button>
              <button type="button" className="btn ghost danger-text" data-testid="unsaved-discard" onClick={() => { clearDraft('log-game'); setLeaveAsk(false); allowLeave.current = true; props.go('/stats/games'); }}>Discard changes</button>
            </div>
          </div>
        </div>
      )}
      <DisabledHint reason={!opponent.trim() ? 'Enter the opponent' : !result ? 'Choose W or L' : !minutes.trim() ? 'Enter your minutes played' : null} onFocusField={() => { if (!opponent.trim()) opponentRef.current?.focus(); }} testId="glog-save-hint" />
    </section>
  );
}

/** Pre-game checklist: 3 personal goals + RESET warm-up (#/stats/games/pregame) */
export function PreGameChecklistScreen(props: { go: (r: string) => void }) {
  const db = useDb();
  const today = todayLocal();
  const existing = useLiveQuery(async () => {
    const rows = await v3Tables(db).gameCheckins.where('date').equals(today).toArray();
    return rows.find((c) => !c.deletedAt && c.kind === 'pre') ?? null;
  }, [db, today]);

  const [g1, setG1] = useState('TOV ≤ 2 in game');
  const [g2, setG2] = useState('Two-foot finishes in the paint');
  const [g3, setG3] = useState('3+ rebounds — hit a body on every shot');
  const [wu, setWu] = useState<string[]>([]);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  if (existing && loadedId !== existing.id) {
    setLoadedId(existing.id);
    setG1(existing.goals[0]?.text ?? '');
    setG2(existing.goals[1]?.text ?? '');
    setG3(existing.goals[2]?.text ?? '');
    setWu(existing.warmupDoneIds ?? []);
  }

  function toggleWu(id: string) {
    setWu((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function onSave() {
    const goals: GameCheckinGoal[] = [g1, g2, g3]
      .map((t, i) => ({ id: `g-${i + 1}`, text: t.trim(), score: null as GoalScore }))
      .filter((g) => g.text.length > 0);
    await saveGameCheckin(db, {
      id: existing?.id,
      date: today,
      kind: 'pre',
      goals,
      warmupDoneIds: wu,
    });
    setToast('Pre-game checklist saved');
  }

  return (
    <section className="screen" aria-label="Pre-game checklist" style={{ gap: 14 }}>
      <div className="v3-card-hero sky col" style={{ gap: 10 }}>
        <span className="v3-eyebrow sky">Pre-game · 3 personal goals</span>
        <p className="muted" style={{ fontSize: 13 }}>Set 3 clear goals before tip-off. You&apos;ll score them in your 2-minute post-game check-in.</p>
        <label className="field"><span>Goal 1</span><input type="text" value={g1} onChange={(e) => setG1(e.target.value)} data-testid="pregame-goal-1" /></label>
        <label className="field"><span>Goal 2</span><input type="text" value={g2} onChange={(e) => setG2(e.target.value)} data-testid="pregame-goal-2" /></label>
        <label className="field"><span>Goal 3</span><input type="text" value={g3} onChange={(e) => setG3(e.target.value)} data-testid="pregame-goal-3" /></label>
      </div>

      <div className="v3-card col" style={{ gap: 8 }}>
        <div className="row between">
          <span className="v3-eyebrow indigo">RESET warm-up checklist</span>
          <span className="v3-pill indigo">{wu.length} / {DEFAULT_PREGAME_WARMUP.length}</span>
        </div>
        {DEFAULT_PREGAME_WARMUP.map((item) => {
          const checked = wu.includes(item.id);
          return (
            <button
              key={item.id}
              type="button"
              className="v3-drill-row"
              style={{ width: '100%', cursor: 'pointer' }}
              onClick={() => toggleWu(item.id)}
              data-testid={`pregame-wu-${item.id}`}
            >
              <span className="row" style={{ gap: 10 }}>
                <span className={`v3-pill ${checked ? 'indigo' : ''}`} style={{ width: 26, height: 26, padding: 0, justifyContent: 'center' }}>
                  {checked && <Check size={14} aria-hidden="true" />}
                </span>
                <span style={{ opacity: checked ? 0.65 : 1 }}>{item.label}</span>
              </span>
            </button>
          );
        })}
      </div>

      <button type="button" className="btn primary wide v3-lg" onClick={() => void onSave()} data-testid="pregame-save-btn">
        Save pre-game checklist
      </button>
      <button type="button" className="btn secondary wide" onClick={() => props.go('/stats/games')}>
        Back to Games
      </button>
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </section>
  );
}

/** 2-minute Post-Game Check-in (#/stats/games/postgame[/:gameId]) */
export function PostGameCheckinScreen(props: { gameId?: string; go: (r: string) => void }) {
  const db = useDb();
  const game = useLiveQuery(async () => {
    const all = (await v3Tables(db).gameLogs.toArray()).filter((g) => !g.deletedAt);
    if (props.gameId) return all.find((g) => g.id === props.gameId) ?? null;
    return all.sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))[0] ?? null;
  }, [db, props.gameId]);

  const preCheckin = useLiveQuery(async () => {
    if (!game) return null;
    const rows = (await v3Tables(db).gameCheckins.where('date').equals(game.date).toArray()).filter((c) => !c.deletedAt);
    // Prefer the most recently saved post-game check-in for this game (older builds could create duplicates).
    const posts = rows.filter((c) => c.kind === 'post' && c.gameId === game.id).sort((x, y) => y.updatedAt.localeCompare(x.updatedAt));
    return posts[0] ?? rows.find((c) => c.kind === 'pre') ?? null;
  }, [db, game?.id, game?.date]);

  const clips = useLiveQuery(async () => {
    if (!game) return [] as FilmClip[];
    return (await v3Tables(db).filmClips.where('gameId').equals(game.id).toArray()).filter((c) => !c.deletedAt);
  }, [db, game?.id], [] as FilmClip[]);

  const [goals, setGoals] = useState<GameCheckinGoal[]>([
    { id: 'g-1', text: 'TOV ≤ 2 in game', score: null },
    { id: 'g-2', text: 'Two-foot finishes in paint', score: null },
    { id: 'g-3', text: 'Talk on screens & rebound', score: null },
  ]);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [tags, setTags] = useState<Record<TurnoverTag, number>>(emptyTurnoverTags());
  const [reflection, setReflection] = useState('');
  const [clipUrl, setClipUrl] = useState('');
  const [clipTs, setClipTs] = useState('00:00');
  const [clipLabel, setClipLabel] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  if (game && loadedKey !== `${game.id}|${preCheckin?.id ?? ''}`) {
    setLoadedKey(`${game.id}|${preCheckin?.id ?? ''}`);
    if (preCheckin?.goals?.length) setGoals(preCheckin.goals);
    setTags({ ...emptyTurnoverTags(), ...(game.turnoverTags ?? {}) });
    setReflection(game.reflection ?? preCheckin?.reflection ?? '');
  }

  if (game === undefined) return <div className="v3-card-quiet muted">Loading…</div>;
  if (!game) {
    return (
      <section className="screen">
        <div className="v3-empty-card">
          <div className="v3-title-md">Log a game first</div>
          <p className="muted" style={{ fontSize: 13.5 }}>Your 2-minute post-game check-in attaches to a logged game.</p>
          <button type="button" className="btn primary" onClick={() => props.go('/stats/games/log')}>+ Log game</button>
        </div>
      </section>
    );
  }

  const gTs = tsPct(game.pts, game.fga, game.fta);
  const hitCount = goals.reduce((s, g) => s + (g.score === 'hit' ? 1 : g.score === 'partial' ? 0.5 : 0), 0);

  function cycleScore(id: string) {
    const order: GoalScore[] = ['hit', 'partial', 'missed'];
    setGoals((prev) => prev.map((g) => {
      if (g.id !== id) return g;
      const idx = g.score ? order.indexOf(g.score) : -1;
      return { ...g, score: order[(idx + 1) % order.length]! };
    }));
  }

  async function onAddClip() {
    if (!clipUrl.trim() && !clipLabel.trim()) return;
    await addFilmClip(db, {
      gameId: game!.id,
      date: game!.date,
      url: clipUrl.trim() || 'https://youtu.be/',
      timestamp: clipTs.trim() || '00:00',
      label: clipLabel.trim() || 'Game clip',
    });
    setClipUrl('');
    setClipLabel('');
    setToast('Film clip attached');
  }

  async function onSaveCheckin() {
    // L14: Never lose a typed clip if the user taps Save check-in without tapping Add clip first.
    if (clipUrl.trim() || clipLabel.trim()) {
      await addFilmClip(db, {
        gameId: game!.id,
        date: game!.date,
        url: clipUrl.trim() || 'https://youtu.be/',
        timestamp: clipTs.trim() || '00:00',
        label: clipLabel.trim() || 'Game clip',
      });
      setClipUrl('');
      setClipLabel('');
    }
    await saveGameCheckin(db, {
      id: preCheckin?.kind === 'post' ? preCheckin.id : undefined,
      gameId: game!.id,
      date: game!.date,
      kind: 'post',
      goals,
      reflection,
    });
    await saveGameLog(db, {
      ...game!,
      turnoverTags: tags,
      reflection,
    });
    setToast('Post-game check-in saved for APEX share');
    props.go('/stats/games');
  }

  return (
    <section className="screen" aria-label="Post-game check-in" style={{ gap: 14 }} data-testid="postgame-screen">
      {/* Compact Box Line */}
      <div className="v3-card">
        <div className="row between" style={{ marginBottom: 8 }}>
          <div>
            <div className="v3-title-md">vs. {game.opponent}</div>
            <div className="dim v3-mono" style={{ fontSize: 12 }}>
              {shortDate(game.date)}{game.result ? ` · ${game.result}` : ''}{game.scoreUs != null && game.scoreThem != null ? ` ${game.scoreUs}–${game.scoreThem}` : ''} · {game.minutes} min
            </div>
          </div>
          <button
            type="button"
            className="icon-btn"
            aria-label="Delete game"
            onClick={async () => {
              await deleteGameLog(db, game.id);
              props.go('/stats/games');
            }}
          >
            <Trash2 size={16} aria-hidden="true" />
          </button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6, textAlign: 'center' }}>
          <div><div className="v3-eyebrow">PTS</div><div className="v3-stat-md">{game.pts}</div></div>
          <div><div className="v3-eyebrow">AST</div><div className="v3-stat-md" style={{ color: '#86EFAC' }}>{game.ast}</div></div>
          <div><div className="v3-eyebrow">TOV</div><div className="v3-stat-md" style={{ color: '#FCD34D' }}>{game.tov}</div></div>
          <div><div className="v3-eyebrow">FT</div><div className="v3-stat-md">{game.ftm}/{game.fta}</div></div>
          <div><div className="v3-eyebrow">TS%</div><div className="v3-stat-md">{gTs != null ? `${gTs.toFixed(1)}%` : '—'}</div></div>
        </div>
      </div>

      {/* Score Pre-Game Goals */}
      <div className="v3-card col" style={{ gap: 8 }}>
        <div className="row between">
          <span className="v3-eyebrow sky">Pre-game goals · 2-min check-in</span>
          <span className="v3-pill green">{hitCount} / {goals.length} hit</span>
        </div>
        {goals.map((g, idx) => (
          <button
            key={g.id}
            type="button"
            className="v3-drill-row"
            style={{ width: '100%', cursor: 'pointer' }}
            onClick={() => cycleScore(g.id)}
            data-testid={`postgame-goal-${idx}`}
          >
            <span style={{ fontSize: 14, textAlign: 'left' }}>{idx + 1}. {g.text}</span>
            <span className={`v3-pill ${g.score === 'hit' ? 'green' : g.score === 'partial' ? 'amber' : g.score === 'missed' ? 'red' : ''}`}>
              {g.score === 'hit' ? 'Hit' : g.score === 'partial' ? 'Partial' : g.score === 'missed' ? 'Missed' : 'Tap to score'}
            </span>
          </button>
        ))}
      </div>

      {/* Turnover Tags */}
      <div className="v3-card col" style={{ gap: 10 }}>
        <span className="v3-eyebrow">Tag turnovers ({TURNOVER_TAGS.reduce((s, t) => s + (tags[t] ?? 0), 0)} tagged)</span>
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {TURNOVER_TAGS.map((t) => (
            <button
              key={t}
              type="button"
              className={`v3-pill ${tags[t] > 0 ? 'amber' : ''}`}
              style={{ cursor: 'pointer', minHeight: 36 }}
              onClick={() => setTags((p) => ({ ...p, [t]: (p[t] ?? 0) + 1 }))}
              data-testid={`postgame-tag-${t}`}
            >
              {TURNOVER_TAG_LABEL[t]} · {tags[t]}
            </button>
          ))}
        </div>
      </div>

      {/* Film Clip & Reflection */}
      <div className="v3-card col" style={{ gap: 10 }}>
        <span className="v3-eyebrow">Film clips &amp; reflection</span>
        {clips.map((c) => (
          <div key={c.id} className="v3-card-quiet row between" style={{ gap: 8 }}>
            <span className="row" style={{ gap: 8, minWidth: 0 }}>
              <span className="v3-pill v3-mono">{c.timestamp}</span>
              <span style={{ fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.label}</span>
            </span>
            <Clapperboard size={16} color="var(--v3-game)" aria-hidden="true" />
          </div>
        ))}
        <div className="grid-2" style={{ gap: 8 }}>
          <input type="text" value={clipLabel} onChange={(e) => setClipLabel(e.target.value)} placeholder="Clip note (e.g. 2-ft finish)" data-testid="clip-label-input" />
          <input type="text" value={clipTs} onChange={(e) => setClipTs(e.target.value)} placeholder="04:18" data-testid="clip-ts-input" />
        </div>
        <div className="row" style={{ gap: 8 }}>
          <input type="url" value={clipUrl} onChange={(e) => setClipUrl(e.target.value)} placeholder="https://youtu.be/..." style={{ flex: 1 }} data-testid="clip-url-input" />
          <button type="button" className="btn secondary sm" onClick={() => void onAddClip()} data-testid="clip-add-btn">Add clip</button>
        </div>
        <textarea rows={2} value={reflection} onChange={(e) => setReflection(e.target.value)} placeholder="1–2 line reflection for APEX…" data-testid="postgame-reflection" />
      </div>

      <button type="button" className="btn primary wide v3-lg" onClick={() => void onSaveCheckin()} data-testid="postgame-save-btn">
        Save check-in &amp; include in APEX share
      </button>
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </section>
  );
}
