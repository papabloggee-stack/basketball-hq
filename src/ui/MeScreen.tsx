import { useLiveQuery } from 'dexie-react-hooks';
import { todayLocal } from '../domain/dates';
import { fmtDuration } from '../domain/recovery';
import type { Meal, SleepLog, WaterLog } from '../domain/wellbeing';
import { wellbeingTables } from '../db/repo/wellbeing';
import { v3Tables } from '../db/repo/v3';
import { useDb } from './context';
import { Apple, Award, ChevronRight, HardDrive, Moon, NotebookPen, Settings, Share2 } from './icons';

export function MeScreen(props: { go: (route: string) => void; onShare: () => void }) {
  const db = useDb();
  const today = todayLocal();

  const summary = useLiveQuery(async () => {
    const tb = wellbeingTables(db);
    const [sleeps, meals, waters, tests] = await Promise.all([
      tb.sleepLogs.where('date').equals(today).toArray(),
      tb.meals.where('date').equals(today).toArray(),
      tb.waterLogs.where('date').equals(today).toArray(),
      v3Tables(db).physicalTests.toArray(),
    ]);
    const sleep = (sleeps as SleepLog[]).find((s) => !s.deletedAt) ?? null;
    const mealCount = (meals as Meal[]).filter((m) => !m.deletedAt).length;
    const water = (waters as WaterLog[]).find((w) => !w.deletedAt) ?? null;
    const testCount = tests.filter((t) => !t.deletedAt).length;
    return { sleep, mealCount, water, testCount };
  }, [db, today]);

  return (
    <section className="screen" aria-label="Me" style={{ gap: 12 }} data-testid="me-screen">
      <span className="v3-eyebrow">Athlete pillars</span>

      {/* Recovery (RESET) */}
      <button
        type="button"
        className="v3-card-hero indigo"
        style={{ width: '100%', textAlign: 'left', cursor: 'pointer', padding: '16px' }}
        onClick={() => props.go('/me/recovery')}
        data-testid="me-recovery-card"
      >
        <div className="row between">
          <div className="row" style={{ gap: 12 }}>
            <span className="v3-pill indigo" style={{ width: 40, height: 40, padding: 0, justifyContent: 'center' }}>
              <Moon size={20} aria-hidden="true" />
            </span>
            <div>
              <div className="v3-eyebrow indigo">RESET · Sleep &amp; Recovery</div>
              <div className="v3-title-md" style={{ marginTop: 2 }}>Recovery</div>
              <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                {summary?.sleep
                  ? `Last night: ${fmtDuration(summary.sleep.durationMin)} · Soreness ${summary.sleep.soreness}/5`
                  : 'Log sleep, soreness, routines & share with RESET'}
              </div>
            </div>
          </div>
          <ChevronRight size={18} color="var(--v3-text-tertiary)" aria-hidden="true" />
        </div>
      </button>

      {/* Fuel (FUEL) */}
      <button
        type="button"
        className="v3-card-hero emerald"
        style={{ width: '100%', textAlign: 'left', cursor: 'pointer', padding: '16px' }}
        onClick={() => props.go('/me/fuel')}
        data-testid="me-fuel-card"
      >
        <div className="row between">
          <div className="row" style={{ gap: 12 }}>
            <span className="v3-pill emerald" style={{ width: 40, height: 40, padding: 0, justifyContent: 'center' }}>
              <Apple size={20} aria-hidden="true" />
            </span>
            <div>
              <div className="v3-eyebrow emerald">FUEL · Nutrition &amp; Water</div>
              <div className="v3-title-md" style={{ marginTop: 2 }}>Fuel</div>
              <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                {summary && (summary.mealCount > 0 || summary.water)
                  ? `Today: ${summary.mealCount} ${summary.mealCount === 1 ? 'meal' : 'meals'}${summary.water ? ` · ${summary.water.amount} ${summary.water.unit}` : ''}`
                  : 'Log meals vs training, water & share with FUEL'}
              </div>
            </div>
          </div>
          <ChevronRight size={18} color="var(--v3-text-tertiary)" aria-hidden="true" />
        </div>
      </button>

      {/* Scouting Profile */}
      <button
        type="button"
        className="v3-card-hero sky"
        style={{ width: '100%', textAlign: 'left', cursor: 'pointer', padding: '16px' }}
        onClick={() => props.go('/me/scouting')}
        data-testid="me-scouting-card"
      >
        <div className="row between">
          <div className="row" style={{ gap: 12 }}>
            <span className="v3-pill sky" style={{ width: 40, height: 40, padding: 0, justifyContent: 'center' }}>
              <Award size={20} aria-hidden="true" />
            </span>
            <div>
              <div className="v3-eyebrow sky">London · Spain · Serbia · Russia</div>
              <div className="v3-title-md" style={{ marginTop: 2 }}>Scouting Profile</div>
              <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                One-page coach export · measurables, per-20 stats &amp; film
              </div>
            </div>
          </div>
          <ChevronRight size={18} color="var(--v3-text-tertiary)" aria-hidden="true" />
        </div>
      </button>

      <span className="v3-eyebrow" style={{ marginTop: 6 }}>Tools &amp; Device</span>

      <div className="col" style={{ gap: 8 }}>
        <button type="button" className="v3-drill-row" style={{ width: '100%', cursor: 'pointer' }} onClick={props.onShare} data-testid="me-share-apex">
          <span className="row" style={{ gap: 12 }}><Share2 size={18} aria-hidden="true" /><span>Weekly Share with APEX</span></span>
          <ChevronRight size={18} color="var(--v3-text-tertiary)" aria-hidden="true" />
        </button>

        <button type="button" className="v3-drill-row" style={{ width: '100%', cursor: 'pointer' }} onClick={() => props.go('/log')} data-testid="me-manual-log">
          <span className="row" style={{ gap: 12 }}><NotebookPen size={18} aria-hidden="true" /><span>Manual shot log &amp; corrections</span></span>
          <ChevronRight size={18} color="var(--v3-text-tertiary)" aria-hidden="true" />
        </button>

        <button type="button" className="v3-drill-row" style={{ width: '100%', cursor: 'pointer' }} onClick={() => props.go('/me/settings')} data-testid="me-settings">
          <span className="row" style={{ gap: 12 }}><Settings size={18} aria-hidden="true" /><span>Settings (vibration, Court Mode, thresholds)</span></span>
          <ChevronRight size={18} color="var(--v3-text-tertiary)" aria-hidden="true" />
        </button>

        <button type="button" className="v3-drill-row" style={{ width: '100%', cursor: 'pointer' }} onClick={() => props.go('/me/data')} data-testid="me-data">
          <span className="row" style={{ gap: 12 }}><HardDrive size={18} aria-hidden="true" /><span>Data, Backup, CSV &amp; 30-day Trash</span></span>
          <ChevronRight size={18} color="var(--v3-text-tertiary)" aria-hidden="true" />
        </button>
      </div>
    </section>
  );
}
