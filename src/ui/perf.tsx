/** Performance glyphs (▲ ◆ ▼), DESIGN-SPEC §2.2: colour is never the only cue. */
export function Glyph(props: { band: 'high' | 'mid' | 'low' }) {
  const d = props.band === 'high' ? 'M6 1 L11 10 L1 10 Z' : props.band === 'mid' ? 'M6 0.5 L11.5 6 L6 11.5 L0.5 6 Z' : 'M6 11 L11 2 L1 2 Z';
  return <svg className={`glyph perf-${props.band}`} width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d={d} fill="currentColor" /></svg>;
}
