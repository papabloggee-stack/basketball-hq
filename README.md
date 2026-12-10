# Basketball HQ 2.0 (app)

Private, local-first basketball development app for Raman. Android Chrome first, installable (PWA), works offline. All data stays on the phone (IndexedDB); backups are files you save.

- Stack: Vite + React + TypeScript, Dexie (IndexedDB), vite-plugin-pwa, Zod. Design: PIXEL's DESIGN-SPEC + tokens (`src/styles/tokens.css`), Barlow Condensed + Inter (self-hosted), Lucide icons. Licences: `THIRD-PARTY-LICENSES.md`.
- Run locally: `npm install`, `npm run dev`. Build: `npm run build`.
- Tests: `npm test` (unit), `npm run test:e2e` (build + Playwright). Results: `TESTING.md`.
- Navigation: Home · Schedule · Train (Today / Workouts / Drills) · Stats (Shooting / Summary) · More (Data & backup, Settings, Manual entry), plus the floating Log button.
- Not published anywhere yet. Hosting on GitHub Pages needs Raman's sign-in and explicit approval.
