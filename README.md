# Hasten to Prayer

**Hasten to prayer, hasten to success.**

For a live working deployment, check https://fajr.se/bonetider

Prayer times for Göteborg as an installable web app: today's timetable, the next prayer counting
down, the sun's path over the city, a printable month table, and the year's fasting days and
events. Bilingual in the way that matters: the interface speaks Swedish, the timetable is
Sunnicentret's own.

<p>
  <img src="docs/screenshots/dusk.png" alt="Nästa bön i Skymning, mörkt tema" width="300" />
  <img src="docs/screenshots/dawn.png" alt="Samma sida i Gryning, ljust tema" width="300" />
</p>

<img src="docs/screenshots/theme-flip.gif" alt="Temat växlar mellan Skymning och Gryning med en cirkel som växer ur knappen" width="300" />

The night and day themes are one control in the header: a disc that grows a circle of the other
theme out of itself with a View Transition, and remembers the choice on the device.

## What it does

- **Today, live.** The next prayer with a countdown that keeps ticking, then every prayer's
  *Börjar* and *Iqamah* in one row. Midnight rolls the page over to the next day by itself.
- **The sky.** The skyline and the gradient follow the sun's real altitude over Göteborg; the moon
  draws its own phase. `?now=2026-03-21T18:40:00` freezes the clock to any moment.
- **Two timetables.** Sunnicentret (the default) and Göteborgs moské, a switch rather than a
  setting, and every link and cache follows the one you chose.
- **The month.** `/manad` is a whole month of times, made to print.
- **The year.** `/kalender` lists the recommended fasting days and the Islamic events, with Diyanet
  as the calendar, and how many days are left to Ramadan and Eid.
- **Installed.** A manifest, a service worker and a set of icons: the app opens offline with the
  last answer it had, and on the home screen it looks like it belongs there.
- **Widgets.** A Scriptable script for the iPhone home and lock screen (`/Scriptable.js`, built to
  order from the page so it follows your timetable and theme), and a snapshot page at `/widget` for
  Android widget apps that take a URL.

## Run it

```bash
npm install
npm run dev          # http://localhost:3000
```

Node 22 or newer. `PORT` changes the port; the app is same-origin only, so there is nothing else to
configure.

| Command | What it does |
| --- | --- |
| `npm run dev` | The server, restarted on change |
| `npm start` | The server, once |
| `npm test` | 193 tests: the prayer engine, the timetables, the API contract, the client model, the service worker |
| `npm run typecheck` | `tsc --noEmit` over `server.ts` and `server/` |

## The API

Everything the page knows comes from three endpoints, all public and read-only:

| Endpoint | Answer |
| --- | --- |
| `GET /api/prayer-times` | Today's rows (Börjar, Iqamah and the exact instant of each), the next and previous prayer, tonight's last third, tomorrow, the Hijri date and the sun's altitude every 15 minutes |
| `GET /api/prayer-times?date=2026-03-21` | The same for another day (cached an hour) |
| `GET /api/prayer-times?month=2026-03` | The whole month for the month table |
| `GET /api/prayer-times?source=goteborgsmoske` | The other mosque's timetable |
| `GET /api/islamic-calendar` | Fasting days, forbidden days and events for the next 400 days (`?from=`, `?days=`) |
| `GET /widget` | The snapshot page, with its answer written into the HTML, for widget apps that will not wait for a fetch |
| `GET /push/key` | `{ "key": null }`: this copy has no notification sender (see below) |

The shape of each answer is documented at the top of `server/routes/prayer.ts` and pinned by
`tests/server/prayer-contract.test.ts`.

## Where the times come from

The timetable is not a calculation. It is the mosque's own:

- `server/prayer/data/sunnicentret-2026.csv`: Islamiska Sunni Centret's 2026 timetable.
- `server/prayer/data/goteborgsmoske-2026.csv`: Göteborgs moské's 2026 timetable.
- `server/prayer/data/shuruk-2026.json`: the mosque's earlier Shuruk, where it differs from the
  astronomical sunrise.
- `server/prayer/data/diyanet-hijri.json`: Diyanet's Hijri calendar.

Outside the published year the timetable falls back to the astronomical calculation
(`server/prayer/engine.ts`), and says so in the answer's `source` field rather than pretending.
The Sunnicentret rows are also the data behind a wall display in the mosque; this app is the same
times in your pocket.

## Notifications

The client is complete: `public/push.js` handles permission, subscription, per-prayer choices and
the calendar reminders, and `public/sw.js` shows what arrives. What a standalone copy cannot carry
is the other half, which in the original app is Firestore plus VAPID keys plus a scheduler. So:

- `GET /push/key` answers `{ "key": null }`, and the app's Notiser dialog says notifications are
  not configured here instead of failing on the first tap.
- The three endpoints that would store a subscription (`/push/subscribe`, `/push/prefs`,
  `/push/unsubscribe`) answer `501`.

To turn notifications on, serve those four paths from a backend that keeps subscriptions in
`server/push/events.ts`'s event model and sends with VAPID.

## Layout

```
server.ts                  Express: the prayer router, the push stub, the static app
server/routes/prayer.ts    /api/prayer-times, /api/islamic-calendar, /widget
server/prayer/            the engine, the CSV timetables, the Hijri and Islamic calendars
server/push/              the notification event model and its message texts (no sender)
public/index.html         the page: front, the day, the install and widget steps
public/widget.js          the page's boot: model, render, theme, notifications, Scriptable
public/model.js           everything the page derives from an API answer
public/sw.js              the service worker: offline shell, last answers, notifications
public/theme.js           the theme, set before the first paint
public/theme-flip.js      the View Transition circle behind the theme switch
public/calendar.js        the fasting days and events, shared with /kalender
public/kalender/          the year of fasting days and events
public/manad/             the printable month table
public/Scriptable.js      the iPhone widget script
tests/server/            the engine, the API, and the client's own logic
```

No build step: the browser loads these modules as they are, which is why the whole app can be read
top to bottom.

## Provenance

The design, the prayer engine and the client were built for **Fajr Akademin**
([fajr.se](https://fajr.se)) and are published here as a standalone app of their own. The
timetable data is Islamiska Sunni Centret Göteborg's; the Hijri calendar is Diyanet's; the fonts are
Lora, Plus Jakarta Sans and Rubik from Google Fonts.

© Noor Latif. No licence is granted yet.
