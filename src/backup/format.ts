/** Backup file format + canonical checksum (pure functions; no database access). */
export const BACKUP_FORMAT = 'basketball-hq-backup';

export type Tables = Record<string, unknown[]>;

export interface BackupFile {
  format: typeof BACKUP_FORMAT;
  schemaVersion: number;
  appVersion: string;
  exportedAt: string;
  counts: Record<string, number>;
  tables: Tables;
  checksum: { algo: 'SHA-256'; value: string };
}

/** JSON with object keys sorted at every level, so equal data => identical text. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== 'object') {
    if (typeof v === 'number' && !Number.isFinite(v)) throw new Error('Non-finite number in data');
    return JSON.stringify(v) ?? 'null';
  }
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
}

/** Sort each table's rows by primary key so ordering never changes the checksum. */
export function normalizeTables(tables: Tables, pkOf: (table: string) => string): Tables {
  const out: Tables = {};
  for (const name of Object.keys(tables).sort()) {
    const pk = pkOf(name);
    const rows = [...(tables[name] ?? [])];
    rows.sort((a, b) => {
      const ka = String((a as Record<string, unknown>)[pk]);
      const kb = String((b as Record<string, unknown>)[pk]);
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
    out[name] = rows;
  }
  return out;
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function tablesChecksum(tables: Tables): Promise<string> {
  return sha256Hex(canonicalJson(tables));
}

export async function makeBackupFile(
  rawTables: Tables,
  schemaVersion: number,
  pkOf: (table: string) => string,
  appVersion: string,
  exportedAt = new Date().toISOString(),
): Promise<BackupFile> {
  const tables = normalizeTables(rawTables, pkOf);
  const counts: Record<string, number> = {};
  for (const [k, v] of Object.entries(tables)) counts[k] = v.length;
  return {
    format: BACKUP_FORMAT,
    schemaVersion,
    appVersion,
    exportedAt,
    counts,
    tables,
    checksum: { algo: 'SHA-256', value: await tablesChecksum(tables) },
  };
}
