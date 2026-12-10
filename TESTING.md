# Basketball HQ 2.0 — Testing

Last full run: **11 Dec 2026, ~00:25 (Moscow time, UTC+3)**, on FORGE's build box. Commands and actual results:

| Suite | Command | Result |
|---|---|---|
| Unit (Vitest + fake IndexedDB) | `npx vitest run` | **67 passed, 0 failed** (9 files) |
| End-to-end (Playwright, Chromium, Pixel 7 emulation) | `npm run build:e2e && npx playwright test` | **15 passed, 0 failed** |

## What the end-to-end tests cover
- **Gate A persistence:** data survives reload and closing/reopening the browser; "no data" shown as "—", never 0%; invalid input (makes > attempts, non-numbers) rejected and nothing saved; stats worked example correct; works offline; delete → Undo survives reload.
- **Gate A backup/restore:** export → wipe all site data → restore gives a byte-identical backup (same SHA-256 checksum); restore into a fresh browser ("new phone"); tampered file rejected (checksum mismatch); non-backup file rejected; pre-restore safety copy; CSV export rows.
- **Gate A update:** new service worker + new build + additive database migration keeps all data.
- **Court:** shooter's view (right corner on screen-right), hoop at top, orientation label, "—" for no data, grey hatched small samples (<20 shots), table edits save, invalid edit rejected.
- **Workouts:** build a workout, add/rename/edit drill & sub-drill (set size, stat fields), reorder, duplicate, delete with confirm, schedule on a past date, edit that past instance (rename, reps/RPE with validation, tick sub-drill → parent done), all survives reload; the saved template is not changed by instance edits.
- **Mobile layout:** every main screen (Home, Schedule, Train, Stats, More, Log, Data, Settings, quick tracker): no horizontal scroll, controls ≥ 48 px tall (the header save pill is 36 px with a 48 px tap area and is excluded), `viewport-fit=cover`, tab bar uses `env(safe-area-inset-bottom)`.
- **Screenshot pass** (390×844): data entered through the real UI, screenshots in `../app-screens/`.

## Not tested yet
- A real Android phone (Raman's Vivo / Chrome). Emulation is not the same as a device — vibration, install-to-home-screen and the gesture-bar inset need a real phone.
- Storage eviction under real low-disk conditions.
- Hosting (nothing is published).
