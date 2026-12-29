# AGENTS.md — Hasten to Prayer

Prayer times for Göteborg as an installable web app: a static ES-module client in `public/`, an
Express server in `server/` that answers its two JSON endpoints from the mosque's own timetable.
`README.md` describes what the app is; this file is the part the code does not tell you.

## Verify before you call anything done

`npm run typecheck` and `npm test` both pass. 193 tests, no mocks of the timetable: they read the
real CSVs. The service-worker tests run the worker in a `vm` context with the clock scaled 100×, so
two of them depend on real timing — a busy machine can make `client-sw.test.ts` flake. Re-run it;
never widen the timing window to make it green.

## The shape that must not drift

**One origin, one root.** The app is served at `/`, so a file's path *is* its URL: `public/sky.js` is
`/sky.js`, and `public/kalender/index.html` is `/kalender`. There is no build step and no bundler —
the browser loads these modules as written, which is why they can be read top to bottom.

**Four things move together** when the mount point or the shell changes: the absolute paths in
`public/*.js` and the pages, the service worker's `PAGES` and `SHELL` (`public/sw.js`), the
manifest's `start_url` and `scope`, and `server.ts`'s `PAGES`. Mounting this app at a prefix instead
of the root is what broke the worker's navigation and static-file guards last time: at a prefix
`pathname.replace(/\/$/, '')` and `startsWith(...)` keep their meaning, at the root they collapse to
`''` and a tautology. Read both after any move.

**The service worker owns every GET on this origin** except `/api/`, `/push/` and `/sw.js`, and pages
(which are navigations). A new endpoint that must not be cached is a new exclusion there. Bump
`VERSION` in `public/sw.js` whenever the shell changes, or installed copies keep the old files.

**Pages get no redirects.** `express.static` answers `/kalender` with a 301 to `/kalender/`, and a
redirect handed back to a navigation is not a page; `server.ts` therefore serves the app's pages
directly. Add a page to `PAGES` rather than relying on the directory index.

## The timetable is the mosque's, not a calculation

`server/prayer/data/*.csv` is the truth. Outside the published year the engine calculates instead,
and the answer says so in its `source` field — keep it saying so rather than passing a calculation
off as the mosque's times. `tests/server/prayer-contract.test.ts` pins the JSON shape the client
depends on; changing a field means changing that test in the same commit.

`server/prayer/` and `public/` are a copy of the same code in the Fajr Akademin workspace, which
serves it at `/bonetider`. A fix to the engine or the client is a decision for both places; say
which one you touched.

## The client

The modules in `public/` run twice: in the browser, and in Node under `vitest` with no DOM. Keep DOM
access inside functions that only run in the browser, and keep the pure logic (`model.js`,
`sources.js`, `calendar.js`, `moon.js`) importable on its own — those are the tested surface.

The interface is Swedish, because it is for people in Göteborg. Refactoring moves strings, it does
not translate them. Comments and code are English.

The theme is read before the first paint by `public/theme.js`, from the same key `model.js` exports
as `THEME_KEY`. Change one, change both, or the page flashes the wrong theme on every open.

## Notifications are deliberately half a feature

The client in `public/push.js` and the worker's `push` handler are complete. The backend is not
here: `GET /push/key` answers `{ "key": null }`, the page probes it at boot, and the Notiser dialog
says notifications are not configured instead of failing on the first tap. That is a working state,
not an unfinished one — the README says what to add to turn them on. Do not "clean up" the unused
client by deleting it.
