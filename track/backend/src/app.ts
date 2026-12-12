import express, { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { blockIfPasswordChangeRequired, requireAuth } from './auth';
import { config, todayStr } from './config';
import { HttpError } from './http';
import { analytics, reports } from './routes/analytics';
import { authRoutes } from './routes/auth';
import { catalog } from './routes/catalog';
import { highlights } from './routes/highlights';
import { permissions } from './routes/permissions';
import { promotions } from './routes/promotions';
import { restock, stock } from './routes/restock';
import { shifts } from './routes/shifts';
import { expenses, sales } from './routes/sales';
import { trips } from './routes/trips';
import { users } from './routes/users';

export const app = express();
app.set('trust proxy', 1); // behind Caddy/nginx in production
// No CORS: the app and API are served from one origin (Vite proxy in dev, Caddy in production).
app.use(express.json());

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.use('/api/auth', authRoutes);
app.use('/api', requireAuth, blockIfPasswordChangeRequired); // everything below needs a signed-in user
// The server decides what "today" is (company timezone), so devices with a different clock/timezone can't disagree.
app.get('/api/meta', (_req, res) => res.json({ today: todayStr(), timezone: config.timezone }));
app.use('/api', catalog);
app.use('/api/trips', trips);
app.use('/api/sales', sales);
app.use('/api/expenses', expenses);
app.use('/api/restock', restock);
app.use('/api/stock', stock);
app.use('/api/analytics', analytics);
app.use('/api/reports', reports);
app.use('/api/permissions', permissions);
app.use('/api/shifts', shifts);
app.use('/api/users', users);
app.use('/api/promotions', promotions);
app.use('/api/highlights', highlights);

app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, code: err.code });
  if (err instanceof ZodError) return res.status(400).json({ error: err.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
  if (err?.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That already exists' });
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on the server' });
});
