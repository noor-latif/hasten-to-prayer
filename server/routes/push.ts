import express, { type Request, type Response, type Router } from 'express';

/**
 * Notifications in the app this was extracted from are backed by Firestore subscriptions, VAPID
 * keys and a scheduler; a standalone copy carries none of that. The four endpoints still exist so
 * the page's own probe (GET /push/key) gets a plain answer instead of a 404, and the Notiser dialog
 * can say why notifications are off instead of failing on the first tap.
 *
 * To turn notifications on, serve these four paths from a backend that stores subscriptions and
 * sends with VAPID: see "Notifications" in README.md.
 */
export function createPushRouter(): Router {
  const router = express.Router();
  // The page probes this one at boot. A null key is the honest answer: no sender behind it. It is
  // a 200 on purpose, so a copy without notifications logs no failed request on every open.
  router.get('/push/key', (_req: Request, res: Response): void => {
    res.json({ key: null });
  });
  const notConfigured = (_req: Request, res: Response): void => {
    res
      .status(501)
      .json({ error: 'Notiser är inte konfigurerade i den här installationen.', code: 'push_not_configured' });
  };
  router.post('/push/subscribe', notConfigured);
  router.post('/push/prefs', notConfigured);
  router.post('/push/unsubscribe', notConfigured);
  return router;
}
