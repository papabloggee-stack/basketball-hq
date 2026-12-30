import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { clearDraft, loadDraft, saveDraft } from './drafts';
import { todayLocal } from '../domain/dates';
import { shortDate } from '../share/summary';
import { APEX_VERTICAL_GAIN_CM, APEX_WEIGHT_GOAL_KG, type PhysicalTest } from '../domain/games';
import { savePhysicalTest, v3Tables } from '../db/repo/v3';
import { useDb } from './context';
import { Plus, Ruler } from './icons';
import { Sheet, Toast } from './kit';

export function StatsPhysicalScreen() {
  const db = useDb();
  const [addOpen, setAddOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const tests = useLiveQuery(async () => {
    const rows = await v3Tables(db).physicalTests.toArray();
    return rows.filter((t) => !t.deletedAt).sort((a, b) => a.date.localeCompare(b.date));
  }, [db]);

  if (tests === undefined) return <div className="v3-card-quiet muted">Loading physical tests…</div>;

  const latest = tests[tests.length - 1] ?? null;
  const first = tests[0] ?? null;

  if (!latest) {
    return (
      <div className="col" style={{ gap: 14 }} data-testid="stats-physical-empty">
        <div className="v3-empty-card">
          <Ruler size={36} color="#64748B" aria-hidden="true" />
          <div className="v3-title-md">No physical tests logged</div>
          <p className="muted" style={{ fontSize: 13.5, maxWidth: 290 }}>
            Log monthly weight (goal 75 kg), vertical jump (+6 cm goal), height, wingspan, reach, and sprint/agility times.
          </p>
          <button type="button" className="btn primary" onClick={() => setAddOpen(true)} data-testid="physical-log-first-btn">
            <Plus size={16} aria-hidden="true" /> Log monthly test
          </button>
        </div>
        {addOpen && <LogPhysicalSheet onClose={() => setAddOpen(false)} onSaved={() => { setAddOpen(false); setToast('Physical test saved'); }} />}
        {toast && <Toast text={toast} onDone={() => setToast(null)} />}
      </div>
    );
  }

  const weightPct = latest.weightKg != null ? Math.min(100, Math.max(0, (latest.weightKg / APEX_WEIGHT_GOAL_KG) * 100)) : 0;
  const weightDelta = latest.weightKg != null && first?.weightKg != null && tests.length > 1 ? latest.weightKg - first.weightKg : null;
  const baseVert = first?.verticalCm ?? latest.verticalCm ?? 0;
  const vertTarget = baseVert ? baseVert + APEX_VERTICAL_GAIN_CM : null;
  const vertGain = latest.verticalCm != null && first?.verticalCm != null && tests.length > 1 ? latest.verticalCm - first.verticalCm : null;
  const vertPct = latest.verticalCm != null && vertTarget ? Math.min(100, Math.max(10, ((latest.verticalCm - (baseVert - 2)) / (APEX_VERTICAL_GAIN_CM + 2)) * 100)) : 0;
  const vertSeries = tests.filter((t) => t.verticalCm != null).map((t) => ({ label: shortDate(t.date).slice(0, 6), val: t.verticalCm! }));

  return (
    <div className="col" style={{ gap: 14 }} data-testid="stats-physical-view">
      <div className="row between">
        <span className="v3-eyebrow">Monthly testing · Latest {shortDate(latest.date)}</span>
        <button type="button" className="btn secondary sm" onClick={() => setAddOpen(true)} data-testid="physical-log-btn">
          <Plus size={15} aria-hidden="true" /> Log test
        </button>
      </div>

      {/* APEX Goals Hero */}
      <div className="v3-card-hero col" style={{ gap: 16 }}>
        <div>
          <div className="row between" style={{ marginBottom: 4 }}>
            <span className="v3-eyebrow ember">Body weight goal</span>
            {weightDelta != null && (
              <span className={`v3-pill ${weightDelta >= 0 ? 'green' : 'amber'}`}>
                {weightDelta >= 0 ? '+' : ''}{weightDelta.toFixed(1)} kg
              </span>
            )}
          </div>
          <div className="row" style={{ alignItems: 'baseline', gap: 6, marginBottom: 8 }}>
            <span className="v3-stat-lg">{latest.weightKg != null ? latest.weightKg.toFixed(1) : '—'}</span>
            <span className="muted">/ {APEX_WEIGHT_GOAL_KG.toFixed(1)} kg</span>
          </div>
          <div className="v3-bar-track"><div className="v3-bar-fill" style={{ width: `${weightPct}%`, background: 'var(--v3-accent)' }} /></div>
        </div>

        <div>
          <div className="row between" style={{ marginBottom: 4 }}>
            <span className="v3-eyebrow sky">Vertical jump goal (+{APEX_VERTICAL_GAIN_CM} cm)</span>
            {vertGain != null && (
              <span className="v3-pill sky">{vertGain >= 0 ? '+' : ''}{vertGain.toFixed(1)} cm</span>
            )}
          </div>
          <div className="row" style={{ alignItems: 'baseline', gap: 6, marginBottom: 8 }}>
            <span className="v3-stat-lg">{latest.verticalCm != null ? latest.verticalCm.toFixed(1) : '—'}</span>
            <span className="muted">cm{vertTarget ? ` · Target ${vertTarget.toFixed(1)} cm` : ''}</span>
          </div>
          <div className="v3-bar-track"><div className="v3-bar-fill" style={{ width: `${vertPct}%`, background: 'var(--v3-game)' }} /></div>
        </div>
      </div>

      {/* Measurables Grid */}
      <div className="grid-3" style={{ gap: 8 }}>
        <div className="v3-card-quiet">
          <div className="v3-eyebrow">Height</div>
          <div className="v3-stat-md" style={{ marginTop: 4 }}>{latest.heightCm != null ? `${latest.heightCm} cm` : '—'}</div>
        </div>
        <div className="v3-card-quiet">
          <div className="v3-eyebrow">Wingspan</div>
          <div className="v3-stat-md" style={{ marginTop: 4 }}>{latest.wingspanCm != null ? `${latest.wingspanCm} cm` : '—'}</div>
        </div>
        <div className="v3-card-quiet">
          <div className="v3-eyebrow">Reach</div>
          <div className="v3-stat-md" style={{ marginTop: 4 }}>{latest.standingReachCm != null ? `${latest.standingReachCm} cm` : '—'}</div>
        </div>
      </div>

      <div className="grid-2" style={{ gap: 8 }}>
        <div className="v3-card-quiet">
          <div className="v3-eyebrow">20m Sprint</div>
          <div className="v3-stat-md" style={{ marginTop: 4 }}>{latest.sprint20mSec != null ? `${latest.sprint20mSec.toFixed(2)}s` : '—'}</div>
        </div>
        <div className="v3-card-quiet">
          <div className="v3-eyebrow">Pro Agility (5-10-5)</div>
          <div className="v3-stat-md" style={{ marginTop: 4 }}>{latest.agilitySec != null ? `${latest.agilitySec.toFixed(2)}s` : '—'}</div>
        </div>
      </div>

      {/* Vertical History Chart */}
      {vertSeries.length >= 2 && (
        <div className="v3-card">
          <span className="v3-eyebrow">Vertical jump history</span>
          <svg viewBox="0 0 320 96" width="100%" style={{ display: 'block', marginTop: 10 }}>
            {(() => {
              const vals = vertSeries.map((v) => v.val);
              const min = Math.min(...vals) - 2;
              const max = Math.max(...vals, vertTarget ?? 0) + 1;
              const span = Math.max(max - min, 1);
              const xAt = (i: number) => 20 + (i / (vertSeries.length - 1)) * 280;
              const yAt = (v: number) => 12 + (1 - (v - min) / span) * 60;
              const poly = vertSeries.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.val).toFixed(1)}`).join(' ');
              return (
                <>
                  {vertTarget && <line x1="16" x2="304" y1={yAt(vertTarget)} y2={yAt(vertTarget)} stroke="#38BDF8" strokeOpacity="0.45" strokeDasharray="4 3" />}
                  <polyline points={poly} fill="none" stroke="#38BDF8" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                  {vertSeries.map((p, i) => (
                    <g key={i}>
                      <circle cx={xAt(i)} cy={yAt(p.val)} r="4" fill="#38BDF8" stroke="#07080A" strokeWidth="1.5" />
                      <text x={xAt(i)} y="90" textAnchor="middle" fill="#A1A9B8" fontSize="10">{p.label} · {p.val}</text>
                    </g>
                  ))}
                </>
              );
            })()}
          </svg>
        </div>
      )}

      {addOpen && <LogPhysicalSheet initial={latest} onClose={() => setAddOpen(false)} onSaved={() => { setAddOpen(false); setToast('Physical test saved'); }} />}
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </div>
  );
}

function LogPhysicalSheet(props: { initial?: PhysicalTest | null; onClose: () => void; onSaved: () => void }) {
  const db = useDb();
  const saved = useState(() => loadDraft<Record<string, string>>('physical-test'))[0];
  const [restored] = useState(!!saved);
  const [date, setDate] = useState(saved?.date ?? todayLocal());
  const [weight, setWeight] = useState(saved?.weight ?? props.initial?.weightKg?.toString() ?? '');
  const [vertical, setVertical] = useState(saved?.vertical ?? props.initial?.verticalCm?.toString() ?? '');
  const [height, setHeight] = useState(saved?.height ?? props.initial?.heightCm?.toString() ?? '');
  const [wingspan, setWingspan] = useState(saved?.wingspan ?? props.initial?.wingspanCm?.toString() ?? '');
  const [reach, setReach] = useState(saved?.reach ?? props.initial?.standingReachCm?.toString() ?? '');
  const [sprint, setSprint] = useState(saved?.sprint ?? props.initial?.sprint20mSec?.toString() ?? '');
  const [agility, setAgility] = useState(saved?.agility ?? props.initial?.agilitySec?.toString() ?? '');

  const num = (s: string) => (s.trim() ? Number(s) : null);
  const dirty = !!(weight.trim() || vertical.trim() || height.trim() || wingspan.trim() || reach.trim() || sprint.trim() || agility.trim()) &&
    (restored || [weight, vertical, height, wingspan, reach, sprint, agility].some((v, i) => v !== ([props.initial?.weightKg, props.initial?.verticalCm, props.initial?.heightCm, props.initial?.wingspanCm, props.initial?.standingReachCm, props.initial?.sprint20mSec, props.initial?.agilitySec][i]?.toString() ?? '')));
  const snap = () => ({ date, weight, vertical, height, wingspan, reach, sprint, agility });
  useEffect(() => {
    if (dirty) saveDraft('physical-test', snap());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dirty, date, weight, vertical, height, wingspan, reach, sprint, agility]);

  async function submit() {
    await savePhysicalTest(db, {
      date,
      weightKg: num(weight),
      verticalCm: num(vertical),
      heightCm: num(height),
      wingspanCm: num(wingspan),
      standingReachCm: num(reach),
      sprint20mSec: num(sprint),
      agilitySec: num(agility),
    });
    clearDraft('physical-test');
    props.onSaved();
  }

  return (
    <Sheet
      title="Log monthly test"
      onClose={props.onClose}
      testId="physical-log-sheet"
      dirty={dirty}
      onKeepDraft={() => { saveDraft('physical-test', snap()); props.onClose(); }}
      onDiscard={() => { clearDraft('physical-test'); props.onClose(); }}
    >
      {(restored || dirty) && <span className="pill" style={{ alignSelf: 'flex-start', fontSize: 11.5 }}>{restored ? 'Draft restored' : 'Draft saved'}</span>}
      <div className="col" style={{ gap: 10, marginTop: 10 }}>
        <label className="field"><span>Date</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <div className="grid-2" style={{ gap: 8 }}>
          <label className="field"><span>Weight (kg)</span><input type="number" step="0.1" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="71.4" data-testid="phys-weight" /></label>
          <label className="field"><span>Vertical (cm)</span><input type="number" step="0.5" value={vertical} onChange={(e) => setVertical(e.target.value)} placeholder="66.5" data-testid="phys-vertical" /></label>
          <label className="field"><span>Height (cm)</span><input type="number" step="0.5" value={height} onChange={(e) => setHeight(e.target.value)} placeholder="184" data-testid="phys-height" /></label>
          <label className="field"><span>Wingspan (cm)</span><input type="number" step="0.5" value={wingspan} onChange={(e) => setWingspan(e.target.value)} placeholder="189" /></label>
          <label className="field"><span>Standing reach (cm)</span><input type="number" step="0.5" value={reach} onChange={(e) => setReach(e.target.value)} placeholder="238" /></label>
          <label className="field"><span>20m Sprint (s)</span><input type="number" step="0.01" value={sprint} onChange={(e) => setSprint(e.target.value)} placeholder="3.08" /></label>
          <label className="field"><span>Pro Agility (s)</span><input type="number" step="0.01" value={agility} onChange={(e) => setAgility(e.target.value)} placeholder="4.42" /></label>
        </div>
        <button type="button" className="btn primary wide v3-lg" onClick={() => void submit()} data-testid="phys-save-btn">
          Save test
        </button>
      </div>
    </Sheet>
  );
}
