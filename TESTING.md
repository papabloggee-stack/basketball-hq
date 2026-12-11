# Basketball HQ 2.0 — Testing

Last full run: **11 Dec 2026, after the Resume-drill and "Unknown spot" fixes (see the section below)**, on FORGE's build box. Commands and actual results:

| Suite | Command | Result |
|---|---|---|
| Unit (Vitest + fake IndexedDB) | `npx vitest run` | **113 passed, 0 failed** (13 files) |
| End-to-end (Playwright, Chromium, Pixel 7 emulation) | `npm run build:e2e && npx playwright test` | **31 passed, 0 failed** |

## What the end-to-end tests cover
- **Gate A persistence:** data survives reload and closing/reopening the browser; "no data" shown as "—", never 0%; invalid input (makes > attempts, non-numbers) rejected and nothing saved; stats worked example correct; works offline; delete → Undo survives reload.
- **Gate A backup/restore:** export → wipe all site data → restore gives a byte-identical backup (same SHA-256 checksum); restore into a fresh browser ("new phone"); tampered file rejected (checksum mismatch); non-backup file rejected; pre-restore safety copy; CSV export rows.
- **Gate A update:** new service worker + new build + additive database migration keeps all data.
- **Court:** shooter's view (right corner on screen-right), hoop at top, orientation label, "—" for no data, grey hatched small samples (<20 shots), table edits save, invalid edit rejected.
- **Workouts:** build a workout, add/rename/edit drill & sub-drill (set size, stat fields), reorder, duplicate, delete with confirm, schedule on a past date, edit that past instance (rename, reps/RPE with validation, tick sub-drill → parent done), all survives reload; the saved template is not changed by instance edits.
- **PIXEL v1.1 (new):** tracker header Open/Contested toggle is one tap and logs open and contested shots as separate entries at the same spot; the quick-log button reads "+ Set of N"; the "+ Log" pill is in the header on the five tab screens and absent on the tracker and builder (the floating button is gone); per-drill set-size chip (−/+ and the set-size sheet) saves; Add to schedule shows "Overlaps Strength & conditioning" when times overlap and "Add anyway" still adds.
- **Unit (new):** overlap detection (overlap, back-to-back, untimed, deleted, missing duration), duration estimate, contested allowed for 3PT/mid/finishing and rejected for free throws. Trend arrows need ≥ 50 attempts in both periods and FG% excludes FT (already covered by `stats.test.ts`).
- **Mobile layout:** every main screen (Home, Schedule, Train, Stats, More, Log, Data, Settings, quick tracker): no horizontal scroll, controls ≥ 48 px tall (the header save pill is 36 px with a 48 px tap area and is excluded), `viewport-fit=cover`, bottom bars use `calc(16px + env(safe-area-inset-bottom, 0px))`, viewport meta has `interactive-widget=resizes-content` (PIXEL §14.4).
- **Screenshot pass** (390×844): data entered through the real UI, 28 screenshots in `../app-screens/`. Side-by-side images against PIXEL's mockups are in `../app-screens/compare/` (PIXEL left, app right; 19 pairs, made with a Pillow script, eyeballed, not pixel-diffed).

## Table-edit / save-pill fix (11 Dec)
- `tests/e2e/tracker-edit.spec.ts` (8 tests): typing digit by digit with no blur at the end (exact values from the phone bug: 3/3, 3/15, 4/12, 6/19, 10/11 → 26/60, 43.3%), same on a 6x slower CPU with the keyboard resizing the viewport and CDP-inserted text, made > attempts message, no error on the in-between "1" of "15", leaving the screen right after typing, re-editing replaces (never adds) plus Make/Miss/Undo, two pages on the same origin, and a backup after edits containing the edited numbers. All 8 FAILED on the old build and pass now.
- `tests/unit/tableEdit.test.ts` (9 tests): absolute `replace` / `editRow` ops, a rejected edit does not wedge the queue, a hung write times out and the queue continues, save-pill watchdog (error instead of "Saving…", recovers to Saved), a throwing listener cannot break saving, backup after edits.
- Not reproduced in any simulation: the stuck "Saving…" itself. It is covered defensively (watchdog + queue timeout). The "Still opening…" blocked-open screen is not covered by an automated test.

## Resume-drill + "Unknown spot" fixes (11 Dec, second round)
- `tests/unit/resume.test.ts` (13 tests): which drill Resume opens (his exact state: 3PT has shots but isn't ticked, Free throws untouched -> Free throws; end-of-list; skipped drill; all done), which drill "Done with this drill" opens, and Home progress (`progressOf`) for his real workout (3PT 51/108 -> "drill 2 of 2, Next: Free throws", "Back to 3 point shots" shortcut; ticking and unticking).
- `tests/unit/statsBySpot.test.tsx` (4 tests, jsdom): his 8 by-spot numbers entered as data; with the spot names arriving late the table shows 8 rows, no "Unknown"; totals single-counted (3PT 183/358, Finishing 274/300, volume 658, 457 made); a row pointing at a spot that does not exist shows once as "Unknown spot" (never hidden); the Court screen agrees (183/358).
- `tests/e2e/resume-and-stats.spec.ts` (4 tests, 390x844): Resume + Home text agree; "Done with this drill → next" (button >= 48 px, ticks, opens the next drill, last drill goes Home; checkbox still unticks); logging shots does not tick a drill; Stats by spot with the spot names delayed 400 ms (an IndexedDB `getAll` shim): 8 rows, no "Unknown", totals right. All 4 FAIL on the previous build (fd72811) and pass now (checked by building fd72811 and running the same file).
- Root cause of "Unknown": a display bug, not bad data. See PROGRESS-REPORT.md.

## Test-harness notes
- `BHQ_PORT=<n>` moves the test web server off 4173 if something else already uses it (another agent was running tests on 4173 at the same time).
- `npx playwright test` serves the existing `dist/` build. Run `npm run build:e2e` first, or you are testing a stale build (this happened once during this round).
- A sheet that closes by itself calls `history.back()`; that popstate is now swallowed so it can't close a sheet opened in its place (found by the builder ⋯ menu → Add sub-drill test).

## Not tested yet
- A real Android phone (Raman's Vivo / Chrome). Emulation is not the same as a device — vibration, install-to-home-screen and the gesture-bar inset need a real phone.
- Storage eviction under real low-disk conditions.
- Hosting (nothing is published).
