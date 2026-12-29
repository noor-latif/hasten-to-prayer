import path from 'node:path';
import express from 'express';
import { createPrayerRouter } from './server/routes/prayer.ts';
import { createPushRouter } from './server/routes/push.ts';

const PORT = Number(process.env.PORT ?? 3000);
const PUBLIC_DIR = path.join(import.meta.dirname, 'public');

/**
 * The app's own pages, each served at one address with no trailing-slash redirect: the service
 * worker answers navigations to these, and a redirect handed back to a navigation is not a page.
 */
const PAGES: Record<string, string> = {
  '/kalender': 'kalender/index.html',
  '/manad': 'manad/index.html',
};

/**
 * The whole app: two JSON endpoints over the Göteborg timetables, the snapshot page for Android
 * widget apps, and the static PWA (the page, the calendar, the month table, the service worker).
 *
 * The prayer router comes first on purpose: it owns `/widget`, while the static files below own
 * `/widget/main.js` and `/widget/snap.css`. Everything is same-origin, which the service worker
 * and the manifest's scope both rely on.
 */
export function createApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(createPrayerRouter());
  app.use(createPushRouter());
  for (const [route, file] of Object.entries(PAGES)) {
    app.get(route, (_req, res) => void res.sendFile(path.join(PUBLIC_DIR, file)));
  }
  app.use(express.static(PUBLIC_DIR));
  return app;
}

// Started directly (`npm run dev`, `npm start`) rather than imported by a test.
if (process.argv[1] && import.meta.filename === path.resolve(process.argv[1])) {
  createApp().listen(PORT, () => {
    console.log(`Hasten to Prayer — http://localhost:${PORT}`);
  });
}
