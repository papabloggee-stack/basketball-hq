import { Dumbbell, Moon, NotebookPen, Pencil, Play, Target, Trophy } from './icons';
import { pickHero, resumeRoute, useTodayWorkouts } from './homeData';
import { Sheet } from './kit';

/** Log sheet (DESIGN-SPEC §9.2). Phase-2 tiles are shown as "Phase 2" (disabled), never fake screens. */
export function LogSheet(props: { onClose: () => void; go: (route: string) => void }) {
  const today = useTodayWorkouts();
  const hero = today ? pickHero(today) : null;
  return (
    <Sheet title="Log" onClose={props.onClose} testId="log-sheet">
      {hero ? (
        <button type="button" className="log-primary" onClick={() => props.go(resumeRoute(hero))} data-testid="log-resume">
          <Play size={24} aria-hidden="true" />
          <span><b>{hero.started ? 'Resume' : 'Start'} {hero.workout.title}</b>
            <small>Drill {hero.next!.index} of {hero.topLevel.length} · {hero.next!.entry.name} next</small></span>
        </button>
      ) : (
        <button type="button" className="log-primary" onClick={() => props.go('/track')} data-testid="log-resume">
          <Target size={24} aria-hidden="true" /><span><b>Quick shot set</b><small>Nothing planned in progress today</small></span>
        </button>
      )}
      <div className="log-grid">
        <button type="button" className="log-tile" onClick={() => props.go('/track')} data-testid="log-quick"><Target size={24} aria-hidden="true" /><span>Quick shot set</span></button>
        <button type="button" className="log-tile" onClick={() => props.go('/train/today')} data-testid="log-workout"><Dumbbell size={24} aria-hidden="true" /><span>Start a workout</span></button>
        <button type="button" className="log-tile" onClick={() => props.go('/log')} data-testid="log-manual"><Pencil size={24} aria-hidden="true" /><span>Manual entry &amp; fixes</span></button>
        <button type="button" className="log-tile soon" disabled aria-disabled="true"><Trophy size={24} aria-hidden="true" /><span>Game<small>Phase 2</small></span></button>
        <button type="button" className="log-tile" onClick={() => props.go('/recovery')} data-testid="log-sleep"><Moon size={24} aria-hidden="true" /><span>Sleep &amp; energy</span></button>
        <button type="button" className="log-tile soon" disabled aria-disabled="true"><NotebookPen size={24} aria-hidden="true" /><span>Note / film<small>Phase 2</small></span></button>
      </div>
    </Sheet>
  );
}
