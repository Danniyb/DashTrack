import { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { config } from './config';
import { HttpError } from './http';

/** Security headers for every API response (the web server adds its own for the app files). */
export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  res.setHeader('Permissions-Policy', 'geolocation=(), camera=(), microphone=()');
  res.setHeader('Cache-Control', 'no-store');
  if (config.isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
}

/** One JSON line per request: method, path (no query string, so nothing sensitive), status, duration, user. */
export function requestLogger(req: Request, res: Response, next: NextFunction) {
  if (config.logLevel === 'silent') return next();
  const t0 = process.hrtime.bigint();
  res.on('finish', () => {
    if (config.logLevel === 'error' && res.statusCode < 500) return;
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    console.log(JSON.stringify({ t: new Date().toISOString(), method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode, ms: Math.round(ms), user: req.user?.id ?? null }));
  });
  next();
}

/** Small in-memory fixed-window limiter (one installation serves one distributor company, NFR-14). */
export function rateLimit(opts: { max: number; windowMs: number; key: (req: Request) => string; message: string }) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now();
    const k = opts.key(req);
    const h = hits.get(k);
    const cur = h && h.reset > now ? { n: h.n + 1, reset: h.reset } : { n: 1, reset: now + opts.windowMs };
    hits.set(k, cur);
    if (hits.size > 10_000) for (const [key, v] of hits) if (v.reset <= now) hits.delete(key);
    if (cur.n > opts.max) {
      res.setHeader('Retry-After', String(Math.ceil((cur.reset - now) / 1000)));
      throw new HttpError(429, opts.message);
    }
    next();
  };
}

export function notFound(req: Request) {
  throw new HttpError(404, `No such endpoint: ${req.method} ${req.originalUrl.split('?')[0]}`);
}

/** Uniform error format { error, code, details? }. Stack traces are logged on the server, never sent. */
export function errorHandler(err: any, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError)
    return res.status(err.status).json({ error: err.message, code: err.code, ...(err.details ? { details: err.details } : {}) });
  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
    return res.status(400).json({ error: details.map((d) => (d.field ? `${d.field}: ${d.message}` : d.message)).join('; '), code: 'VALIDATION_ERROR', details });
  }
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'The request body is not valid JSON', code: 'BAD_REQUEST' });
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'The request is too large', code: 'PAYLOAD_TOO_LARGE' });
  if (err?.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'That already exists', code: 'CONFLICT' });
  if (err?.code === 'ER_NO_REFERENCED_ROW_2' || err?.code === 'ER_NO_REFERENCED_ROW')
    return res.status(400).json({ error: 'A referenced record does not exist', code: 'VALIDATION_ERROR' });
  if (config.logLevel !== 'silent' || process.env.LOG_ERRORS === '1')
    console.error(JSON.stringify({ t: new Date().toISOString(), level: 'error', method: req.method, path: req.originalUrl.split('?')[0], user: req.user?.id ?? null, message: err?.message, stack: err?.stack }));
  res.status(500).json({ error: 'Something went wrong on the server', code: 'INTERNAL' });
}
