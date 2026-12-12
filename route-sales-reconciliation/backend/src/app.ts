import express from 'express';
import { blockIfPasswordChangeRequired, requireAuth } from './auth';
import { config, todayStr } from './config';
import { pool } from './db';
import { errorHandler, notFound, requestLogger, securityHeaders } from './middleware';
import { analytics, reports } from './routes/analytics';
import { authRoutes } from './routes/auth';
import { catalog } from './routes/catalog';
import { feedback } from './routes/feedback';
import { fsr } from './routes/fsr';
import { highlights } from './routes/highlights';
import { system } from './routes/system';
import { permissions } from './routes/permissions';
import { promotions } from './routes/promotions';
import { restock, stock } from './routes/restock';
import { shifts } from './routes/shifts';
import { expenses, sales } from './routes/sales';
import { trips } from './routes/trips';
import { users } from './routes/users';

export const app = express();
app.set('trust proxy', 1); // behind Caddy in production
app.disable('x-powered-by');
// No CORS: the app and API are served from one origin (Vite proxy in dev, Caddy in production).
app.use(securityHeaders);
app.use(requestLogger);
app.use(express.json({ limit: '200kb' }));

// Health check for Docker and monitoring: also proves the database answers.
app.get('/api/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, db: 'up', time: new Date().toISOString() });
  } catch {
    res.status(503).json({ ok: false, db: 'down', error: 'Database is not reachable', code: 'SERVICE_UNAVAILABLE' });
  }
});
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
app.use('/api/feedback', feedback);
app.use('/api/fsr', fsr);
app.use('/api/system', system);

app.use('/api', notFound);
app.use(errorHandler);
