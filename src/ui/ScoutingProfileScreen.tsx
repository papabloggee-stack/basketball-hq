import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState, type ChangeEvent } from 'react';
import { aggregateGames, type FilmClip, type GameLog, type PhysicalTest, type ScoutingProfile } from '../domain/games';
import { getScoutingProfile, saveScoutingProfile, v3Tables } from '../db/repo/v3';
import { useDb } from './context';
import { Copy, Download, Film, Pencil, Printer } from './icons';
import { Sheet, Toast } from './kit';
import { clearDraft, loadDraft, saveDraft } from './drafts';

const DEFAULT_PROFILE: Omit<ScoutingProfile, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'> = {
  fullName: 'Raman Kataria',
  age: 15,
  position: 'Guard',
  gradYear: '2026–27',
  club: 'Moscow Club',
  city: 'Moscow',
  languages: 'EN / RU',
  bio: '',
  headshotDataUrl: null,
  highlightUrl: '',
  highlightLabel: 'Highlight Reel',
  fullGameUrls: [],
  teamHistory: '',
};

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'RK';
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return (parts[0]![0]! + parts[parts.length - 1]![0]!).toUpperCase();
}

export function ScoutingProfileScreen() {
  const db = useDb();
  const [editOpen, setEditOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const data = useLiveQuery(async () => {
    const [profile, games, tests, clips] = await Promise.all([
      getScoutingProfile(db),
      v3Tables(db).gameLogs.toArray(),
      v3Tables(db).physicalTests.toArray(),
      v3Tables(db).filmClips.toArray(),
    ]);
    const liveGames = (games as GameLog[]).filter((g) => !g.deletedAt).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10);
    const liveTests = (tests as PhysicalTest[]).filter((t) => !t.deletedAt).sort((a, b) => b.date.localeCompare(a.date));
    const liveClips = (clips as FilmClip[]).filter((c) => !c.deletedAt).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 4);
    return { profile, games: liveGames, latestTest: liveTests[0] ?? null, clips: liveClips };
  }, [db]);

  const prof = data?.profile ?? DEFAULT_PROFILE;
  const agg = aggregateGames(data?.games ?? []);
  const t = data?.latestTest ?? null;

  function buildCoachText(): string {
    const lines = [
      `SCOUTING PROFILE — ${prof.fullName}`,
      `${prof.position} · Age ${prof.age} · ${prof.city} (${prof.club}) · ${prof.languages}`,
      '',
      'MEASURABLES',
      t
        ? `Height: ${t.heightCm ?? '—'} cm | Wingspan: ${t.wingspanCm ?? '—'} cm | Weight: ${t.weightKg ?? '—'} kg | Reach: ${t.standingReachCm ?? '—'} cm | Vertical: ${t.verticalCm ?? '—'} cm`
        : 'No physical test logged yet.',
      '',
      `PER-20-MIN GAME STATS (${agg.games} games, ${agg.minutes} min)`,
      agg.games > 0
        ? `AST:TO ${agg.astTo.display} | TS% ${agg.tsPct != null ? agg.tsPct.toFixed(1) + '%' : '—'} | FT% ${agg.ftPct != null ? Math.round(agg.ftPct) + '%' : '—'} (${agg.ftaPer20 != null ? agg.ftaPer20.toFixed(1) : '—'} FTA/20) | TOV/20 ${agg.tovPer20 != null ? agg.tovPer20.toFixed(1) : '—'} | PTS/20 ${agg.ptsPer20 != null ? agg.ptsPer20.toFixed(1) : '—'} | REB/20 ${agg.rebPer20 != null ? agg.rebPer20.toFixed(1) : '—'} | STL/20 ${agg.stlPer20 != null ? agg.stlPer20.toFixed(1) : '—'}`
        : 'No games logged yet.',
    ];
    if (prof.highlightUrl) lines.push('', `HIGHLIGHTS: ${prof.highlightLabel || 'Highlight Reel'} — ${prof.highlightUrl}`);
    for (const fg of prof.fullGameUrls ?? []) {
      if (fg.url) lines.push(`FULL GAME: ${fg.label} — ${fg.url}`);
    }
    for (const c of data?.clips ?? []) {
      lines.push(`CLIP [${c.timestamp}]: ${c.label} — ${c.url}`);
    }
    if (prof.teamHistory) lines.push('', `TEAM / LEAGUE HISTORY: ${prof.teamHistory}`);
    return lines.join('\n');
  }

  async function onCopyText() {
    try {
      await navigator.clipboard.writeText(buildCoachText());
      setToast('Coach summary copied to clipboard');
    } catch {
      setToast('Copy blocked — use Print / PDF');
    }
  }

  function onDownloadPng() {
    const canvas = document.createElement('canvas');
    canvas.width = 820;
    canvas.height = 1040;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#07080A';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#15181F';
    ctx.strokeStyle = 'rgba(56,189,248,0.45)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(36, 36, 748, 968, 28);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#38BDF8';
    ctx.font = '600 18px Inter, sans-serif';
    ctx.fillText(`ATHLETE ONE-PAGER · ${prof.gradYear || '2026–27'}`, 72, 92);
    ctx.fillStyle = '#F5F7FA';
    ctx.font = '700 44px "Space Grotesk", Inter, sans-serif';
    ctx.fillText(prof.fullName, 72, 148);
    ctx.fillStyle = '#A1A9B8';
    ctx.font = '500 22px Inter, sans-serif';
    ctx.fillText(`${prof.position} · Age ${prof.age} · ${prof.city} · ${prof.languages}`, 72, 186);

    ctx.fillStyle = '#687283';
    ctx.font = '600 16px Inter, sans-serif';
    ctx.fillText('MEASURABLES', 72, 256);
    const meas = [
      ['HT', t?.heightCm != null ? `${t.heightCm} cm` : '—'],
      ['WING', t?.wingspanCm != null ? `${t.wingspanCm} cm` : '—'],
      ['WT', t?.weightKg != null ? `${t.weightKg} kg` : '—'],
      ['REACH', t?.standingReachCm != null ? `${t.standingReachCm} cm` : '—'],
      ['VERT', t?.verticalCm != null ? `${t.verticalCm} cm` : '—'],
    ];
    meas.forEach(([k, v], i) => {
      const x = 72 + i * 138;
      ctx.fillStyle = '#687283';
      ctx.font = '600 14px Inter, sans-serif';
      ctx.fillText(k!, x, 290);
      ctx.fillStyle = '#F5F7FA';
      ctx.font = '700 28px "Space Grotesk", Inter, sans-serif';
      ctx.fillText(v!, x, 326);
    });

    ctx.fillStyle = '#687283';
    ctx.font = '600 16px Inter, sans-serif';
    ctx.fillText(`PER-20-MIN GAME STATS (${agg.games} GAMES)`, 72, 412);
    const stats = [
      ['AST:TO', agg.astTo.display, '#86EFAC'],
      ['TS%', agg.tsPct != null ? `${agg.tsPct.toFixed(1)}%` : '—', '#F5F7FA'],
      ['FT%', agg.ftPct != null ? `${Math.round(agg.ftPct)}%` : '—', '#F5F7FA'],
      ['TOV/20', agg.tovPer20 != null ? agg.tovPer20.toFixed(1) : '—', '#F5F7FA'],
    ];
    stats.forEach(([k, v, col], i) => {
      const x = 72 + i * 172;
      ctx.fillStyle = '#0F1115';
      ctx.beginPath();
      ctx.roundRect(x, 434, 156, 108, 16);
      ctx.fill();
      ctx.fillStyle = '#687283';
      ctx.font = '600 14px Inter, sans-serif';
      ctx.fillText(k!, x + 16, 464);
      ctx.fillStyle = col!;
      ctx.font = '700 32px "Space Grotesk", Inter, sans-serif';
      ctx.fillText(v!, x + 16, 512);
    });

    ctx.fillStyle = '#A1A9B8';
    ctx.font = '500 18px Inter, sans-serif';
    ctx.fillText(
      `PTS/20: ${agg.ptsPer20?.toFixed(1) ?? '—'}   ·   REB/20: ${agg.rebPer20?.toFixed(1) ?? '—'}   ·   STL/20: ${agg.stlPer20?.toFixed(1) ?? '—'}   ·   FTA/20: ${agg.ftaPer20?.toFixed(1) ?? '—'}`,
      72, 588
    );

    ctx.fillStyle = '#687283';
    ctx.font = '600 16px Inter, sans-serif';
    ctx.fillText('FILM & LINKS', 72, 660);
    ctx.fillStyle = '#F5F7FA';
    ctx.font = '500 18px Inter, sans-serif';
    let y = 698;
    if (prof.highlightUrl) {
      ctx.fillText(`• ${prof.highlightLabel || 'Highlights'}: ${prof.highlightUrl}`, 72, y);
      y += 34;
    }
    for (const c of data?.clips ?? []) {
      ctx.fillText(`• [${c.timestamp}] ${c.label}: ${c.url}`, 72, y);
      y += 34;
    }
    if (y === 698) ctx.fillText('Add highlight & full-game links in Edit Profile.', 72, y);

    const a = document.createElement('a');
    a.download = `scouting-profile-${prof.fullName.toLowerCase().replace(/\s+/g, '-')}.png`;
    a.href = canvas.toDataURL('image/png');
    a.click();
    setToast('PNG scouting card downloaded');
  }

  return (
    <section className="screen" aria-label="Scouting Profile" style={{ gap: 14 }} data-testid="scouting-screen">
      <div className="row between no-print">
        <span className="v3-eyebrow sky">Coach one-pager · Export ready</span>
        <button type="button" className="btn secondary sm" onClick={() => setEditOpen(true)} data-testid="scouting-edit-btn">
          <Pencil size={14} aria-hidden="true" /> Edit profile
        </button>
      </div>

      {/* Athlete One-Pager Card */}
      <div className="v3-card-hero sky col" style={{ gap: 16 }} data-testid="scouting-card">
        <div className="row between" style={{ gap: 12 }}>
          <div>
            <div className="v3-eyebrow sky">Athlete one-pager · {prof.gradYear || '2026–27'}</div>
            <h2 className="v3-title-lg" style={{ marginTop: 4 }}>{prof.fullName}</h2>
            <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>
              {prof.position} · Age {prof.age} · {prof.city} · {prof.languages}
            </div>
            {prof.club && <div className="dim" style={{ fontSize: 12, marginTop: 2 }}>{prof.club}</div>}
          </div>
          {prof.headshotDataUrl ? (
            <img
              src={prof.headshotDataUrl}
              alt={prof.fullName}
              style={{ width: 56, height: 56, borderRadius: 16, objectFit: 'cover', border: '1px solid var(--v3-game-border)' }}
            />
          ) : (
            <div
              style={{
                width: 56, height: 56, borderRadius: 16, background: 'var(--v3-game-subtle)',
                border: '1px solid var(--v3-game-border)', color: '#7DD3FC',
                fontFamily: 'var(--v3-font-display)', fontSize: 20, fontWeight: 700,
                display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
              }}
              data-testid="scouting-initials"
            >
              {initialsOf(prof.fullName)}
            </div>
          )}
        </div>

        {/* Measurables */}
        <div className="v3-card-quiet" style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6, textAlign: 'center', padding: '10px 8px' }}>
          <div><div className="v3-eyebrow">HT</div><div className="v3-stat-md" style={{ fontSize: 16, marginTop: 2 }}>{t?.heightCm ?? '—'}</div><div className="dim" style={{ fontSize: 10 }}>cm</div></div>
          <div><div className="v3-eyebrow">WING</div><div className="v3-stat-md" style={{ fontSize: 16, marginTop: 2 }}>{t?.wingspanCm ?? '—'}</div><div className="dim" style={{ fontSize: 10 }}>cm</div></div>
          <div><div className="v3-eyebrow">WT</div><div className="v3-stat-md" style={{ fontSize: 16, marginTop: 2 }}>{t?.weightKg ?? '—'}</div><div className="dim" style={{ fontSize: 10 }}>kg</div></div>
          <div><div className="v3-eyebrow">REACH</div><div className="v3-stat-md" style={{ fontSize: 16, marginTop: 2 }}>{t?.standingReachCm ?? '—'}</div><div className="dim" style={{ fontSize: 10 }}>cm</div></div>
          <div><div className="v3-eyebrow">VERT</div><div className="v3-stat-md" style={{ fontSize: 16, marginTop: 2 }}>{t?.verticalCm ?? '—'}</div><div className="dim" style={{ fontSize: 10 }}>cm</div></div>
        </div>

        {/* Per-20 Game Stats */}
        <div className="col" style={{ gap: 8 }}>
          <span className="v3-eyebrow">Per-20-min game stats ({agg.games > 0 ? `Last ${agg.games} games` : 'Log games in Stats'})</span>
          <div className="grid-4" style={{ gap: 6 }}>
            <div className="v3-card-quiet" style={{ textAlign: 'center', padding: '10px 6px' }}>
              <div className="v3-eyebrow">AST:TO</div>
              <div className="v3-stat-md" style={{ color: '#86EFAC', fontSize: 18, marginTop: 4 }}>{agg.astTo.display}</div>
            </div>
            <div className="v3-card-quiet" style={{ textAlign: 'center', padding: '10px 6px' }}>
              <div className="v3-eyebrow">TS%</div>
              <div className="v3-stat-md" style={{ fontSize: 18, marginTop: 4 }}>{agg.tsPct != null ? `${agg.tsPct.toFixed(1)}%` : '—'}</div>
            </div>
            <div className="v3-card-quiet" style={{ textAlign: 'center', padding: '10px 6px' }}>
              <div className="v3-eyebrow">FT%</div>
              <div className="v3-stat-md" style={{ fontSize: 18, marginTop: 4 }}>{agg.ftPct != null ? `${Math.round(agg.ftPct)}%` : '—'}</div>
            </div>
            <div className="v3-card-quiet" style={{ textAlign: 'center', padding: '10px 6px' }}>
              <div className="v3-eyebrow">TOV/20</div>
              <div className="v3-stat-md" style={{ fontSize: 18, marginTop: 4 }}>{agg.tovPer20 != null ? agg.tovPer20.toFixed(1) : '—'}</div>
            </div>
          </div>
          <div className="row between dim v3-mono" style={{ fontSize: 11.5, padding: '0 4px' }}>
            <span>PTS {agg.ptsPer20?.toFixed(1) ?? '—'}</span>
            <span>REB {agg.rebPer20?.toFixed(1) ?? '—'}</span>
            <span>STL {agg.stlPer20?.toFixed(1) ?? '—'}</span>
            <span>FTA {agg.ftaPer20?.toFixed(1) ?? '—'}</span>
          </div>
        </div>

        {/* Film Links */}
        <div className="col" style={{ gap: 8 }}>
          <span className="v3-eyebrow">Verified film links</span>
          {prof.highlightUrl ? (
            <a href={prof.highlightUrl} target="_blank" rel="noreferrer" className="v3-drill-row" style={{ textDecoration: 'none', color: 'inherit' }}>
              <span className="row" style={{ gap: 8 }}><Film size={16} color="var(--v3-game)" aria-hidden="true" /><span>{prof.highlightLabel || 'Highlight Reel'}</span></span>
              <span className="v3-pill sky">Highlights</span>
            </a>
          ) : null}
          {(data?.clips ?? []).map((c) => (
            <a key={c.id} href={c.url} target="_blank" rel="noreferrer" className="v3-drill-row" style={{ textDecoration: 'none', color: 'inherit' }}>
              <span className="row" style={{ gap: 8 }}><Film size={16} color="var(--v3-game)" aria-hidden="true" /><span>{c.label}</span></span>
              <span className="v3-pill v3-mono">{c.timestamp}</span>
            </a>
          ))}
          {!prof.highlightUrl && !(data?.clips?.length) && (
            <p className="muted" style={{ fontSize: 12.5 }}>Tap Edit profile to add your highlight reel &amp; full-game YouTube links.</p>
          )}
        </div>
      </div>

      {/* Export Buttons */}
      <div className="col no-print" style={{ gap: 8 }}>
        <button type="button" className="btn primary wide v3-lg" onClick={onDownloadPng} data-testid="scouting-export-png">
          <Download size={18} aria-hidden="true" /> Save PNG Card
        </button>
        <div className="grid-2" style={{ gap: 8 }}>
          <button type="button" className="btn secondary" onClick={() => void onCopyText()} data-testid="scouting-copy-btn">
            <Copy size={16} aria-hidden="true" /> Copy coach text
          </button>
          <button type="button" className="btn secondary" onClick={() => window.print()} data-testid="scouting-print-btn">
            <Printer size={16} aria-hidden="true" /> Print / PDF
          </button>
        </div>
      </div>

      {editOpen && (
        <EditScoutingSheet
          initial={prof}
          onClose={() => setEditOpen(false)}
          onSave={async (next) => {
            await saveScoutingProfile(db, next);
            setEditOpen(false);
            setToast('Scouting profile saved');
          }}
        />
      )}
      {toast && <Toast text={toast} onDone={() => setToast(null)} />}
    </section>
  );
}

interface ScoutingDraft {
  fullName: string; age: string; position: string; club: string; city: string;
  languages: string; highlightLabel: string; highlightUrl: string; teamHistory: string;
}

function EditScoutingSheet(props: {
  initial: Omit<ScoutingProfile, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>;
  onClose: () => void;
  onSave: (p: Omit<ScoutingProfile, 'id' | 'createdAt' | 'updatedAt' | 'deletedAt'>) => Promise<void>;
}) {
  const savedDraft = loadDraft<ScoutingDraft>('scouting-profile');
  const [restored] = useState(!!savedDraft);
  const initHighlightLabel = props.initial.highlightLabel ?? '2026 Winter Highlights';
  const initHighlightUrl = props.initial.highlightUrl ?? '';
  const initTeamHistory = props.initial.teamHistory ?? '';
  const initHeadshot = props.initial.headshotDataUrl ?? null;
  const [fullName, setFullName] = useState(savedDraft?.fullName ?? props.initial.fullName);
  const [age, setAge] = useState(savedDraft?.age ?? String(props.initial.age));
  const [position, setPosition] = useState(savedDraft?.position ?? props.initial.position);
  const [club, setClub] = useState(savedDraft?.club ?? props.initial.club);
  const [city, setCity] = useState(savedDraft?.city ?? props.initial.city);
  const [languages, setLanguages] = useState(savedDraft?.languages ?? props.initial.languages);
  const [highlightLabel, setHighlightLabel] = useState(savedDraft?.highlightLabel ?? initHighlightLabel);
  const [highlightUrl, setHighlightUrl] = useState(savedDraft?.highlightUrl ?? initHighlightUrl);
  const [teamHistory, setTeamHistory] = useState(savedDraft?.teamHistory ?? initTeamHistory);
  const [headshotDataUrl, setHeadshotDataUrl] = useState<string | null>(initHeadshot);

  const dirty =
    fullName !== props.initial.fullName ||
    age !== String(props.initial.age) ||
    position !== props.initial.position ||
    club !== props.initial.club ||
    city !== props.initial.city ||
    languages !== props.initial.languages ||
    highlightLabel !== initHighlightLabel ||
    highlightUrl !== initHighlightUrl ||
    teamHistory !== initTeamHistory ||
    headshotDataUrl !== initHeadshot;

  useEffect(() => {
    if (dirty) {
      saveDraft<ScoutingDraft>('scouting-profile', { fullName, age, position, club, city, languages, highlightLabel, highlightUrl, teamHistory });
    }
  }, [dirty, fullName, age, position, club, city, languages, highlightLabel, highlightUrl, teamHistory]);

  function onPhoto(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setHeadshotDataUrl(reader.result);
    };
    reader.readAsDataURL(file);
  }

  return (
    <Sheet
      title="Edit scouting profile"
      onClose={props.onClose}
      testId="scouting-edit-sheet"
      dirty={dirty}
      onKeepDraft={() => {
        saveDraft<ScoutingDraft>('scouting-profile', { fullName, age, position, club, city, languages, highlightLabel, highlightUrl, teamHistory });
        props.onClose();
      }}
      onDiscard={() => {
        clearDraft('scouting-profile');
        props.onClose();
      }}
    >
      <div className="col" style={{ gap: 10, marginTop: 10 }}>
        {(restored || dirty) && <span className="pill" style={{ alignSelf: 'flex-start', fontSize: 11.5 }}>{restored ? 'Draft restored' : 'Draft saved'}</span>}
        <div className="grid-2" style={{ gap: 8 }}>
          <label className="field"><span>Full name</span><input type="text" value={fullName} onChange={(e) => setFullName(e.target.value)} /></label>
          <label className="field"><span>Age</span><input type="number" value={age} onChange={(e) => setAge(e.target.value)} /></label>
          <label className="field"><span>Position</span><input type="text" value={position} onChange={(e) => setPosition(e.target.value)} /></label>
          <label className="field"><span>City</span><input type="text" value={city} onChange={(e) => setCity(e.target.value)} /></label>
          <label className="field"><span>Club</span><input type="text" value={club} onChange={(e) => setClub(e.target.value)} /></label>
          <label className="field"><span>Languages</span><input type="text" value={languages} onChange={(e) => setLanguages(e.target.value)} /></label>
        </div>
        <label className="field"><span>Highlight reel title</span><input type="text" value={highlightLabel} onChange={(e) => setHighlightLabel(e.target.value)} /></label>
        <label className="field"><span>Highlight reel URL</span><input type="url" value={highlightUrl} onChange={(e) => setHighlightUrl(e.target.value)} placeholder="https://youtu.be/..." /></label>
        <label className="field"><span>Team / league history</span><input type="text" value={teamHistory} onChange={(e) => setTeamHistory(e.target.value)} placeholder="Moscow U16 League" /></label>
        <label className="field">
          <span>Headshot photo (optional — initials used if empty)</span>
          <input type="file" accept="image/*" onChange={onPhoto} />
        </label>
        <button
          type="button"
          className="btn primary wide v3-lg"
          onClick={() => { clearDraft('scouting-profile'); void props.onSave({
            fullName: fullName.trim() || 'Raman Kataria',
            age: Math.max(10, Number(age) || 15),
            position: position.trim() || 'Guard',
            gradYear: props.initial.gradYear ?? '2026–27',
            club: club.trim(),
            city: city.trim() || 'Moscow',
            languages: languages.trim() || 'EN / RU',
            headshotDataUrl,
            highlightLabel: highlightLabel.trim(),
            highlightUrl: highlightUrl.trim(),
            fullGameUrls: props.initial.fullGameUrls ?? [],
            teamHistory: teamHistory.trim(),
          }); }}
          data-testid="scouting-save-btn"
        >
          Save profile
        </button>
      </div>
    </Sheet>
  );
}
