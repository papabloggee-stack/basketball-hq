import type { ShotCategory } from '../domain/types';

/** Half-court shooting view — built after Gate A (see TESTING.md). */
export function CourtScreen(_props: { date: string; setDate: (d: string) => void; onLogSpot: (c: ShotCategory, id: string) => void }) {
  return (
    <section className="screen">
      <h1>Court</h1>
      <p className="empty">Coming next (after the storage tests pass).</p>
    </section>
  );
}
