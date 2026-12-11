/**
 * Which drill is the athlete "on"? (pure; used by Home's Resume button, the Log sheet and the tracker's "Done → next drill".)
 *
 * `leaves` are the drills you actually log or tick (drills with no sub-drills, plus every sub-drill), in workout order.
 * A leaf is "touched" when shots are logged for it, or it is ticked done.
 *
 * Resume rule (11 Dec 2026, from Raman's phone: 3PT logged 51/108 but not ticked, Free throws untouched -> Resume must open Free throws):
 *  1. the first not-done drill AFTER the last touched drill;
 *  2. else the last touched drill, if it is not done (you are at the end of the list, mid-drill);
 *  3. else the first not-done drill anywhere (something earlier was skipped);
 *  4. else nothing (every drill is done).
 */
export interface LeafState {
  id: string;
  completed: boolean;
  /** number of live shot rows with attempts > 0 logged for this drill */
  shotRows: number;
}

const touched = (l: LeafState) => l.completed || l.shotRows > 0;

export function lastTouchedIndex(leaves: readonly LeafState[]): number {
  for (let i = leaves.length - 1; i >= 0; i--) if (touched(leaves[i]!)) return i;
  return -1;
}

/** Index in `leaves` of the drill Resume should open, or -1 when every drill is done. */
export function pickResumeIndex(leaves: readonly LeafState[]): number {
  const last = lastTouchedIndex(leaves);
  for (let i = last + 1; i < leaves.length; i++) if (!leaves[i]!.completed) return i;
  if (last >= 0 && !leaves[last]!.completed) return last;
  return leaves.findIndex((l) => !l.completed);
}

/** The drill to open after finishing `currentId`: the next not-done one in order, wrapping to the start; -1 if none are left. */
export function pickAfterIndex(leaves: readonly LeafState[], currentId: string): number {
  const cur = leaves.findIndex((l) => l.id === currentId);
  const open = (l: LeafState) => !l.completed && l.id !== currentId;
  for (let i = cur + 1; i < leaves.length; i++) if (open(leaves[i]!)) return i;
  for (let i = 0; i < cur; i++) if (open(leaves[i]!)) return i;
  return -1;
}

/**
 * The drill you were in the middle of (touched, not done) when Resume points somewhere else — offered as a "Back to …" shortcut.
 * Returns -1 when there is none.
 */
export function pickBackIndex(leaves: readonly LeafState[], resumeIdx: number): number {
  const last = lastTouchedIndex(leaves);
  return last >= 0 && last !== resumeIdx && !leaves[last]!.completed ? last : -1;
}
