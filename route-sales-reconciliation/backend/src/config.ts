import 'dotenv/config';

const DEV_SECRET = 'dev-secret-change-me';
const isProd = process.env.NODE_ENV === 'production';

export const config = {
  env: process.env.NODE_ENV ?? 'development',
  isProd,
  port: Number(process.env.PORT ?? 4000),
  jwtSecret: process.env.JWT_SECRET || DEV_SECRET,
  db: {
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT ?? 3306),
    user: process.env.DB_USER ?? 'route_sales',
    password: process.env.DB_PASSWORD ?? 'route_sales',
    database: process.env.DB_NAME ?? 'route_sales',
  },
  // FR-19: threshold for the non-blocking "unusual expense" flag, set in the server configuration.
  expenseFlagThreshold: Number(process.env.EXPENSE_FLAG_THRESHOLD ?? 1000),
  timezone: process.env.APP_TIMEZONE ?? 'Africa/Addis_Ababa',
  // Request logging: "info" logs every request, "error" only failures, "silent" nothing (tests).
  logLevel: (process.env.LOG_LEVEL ?? (process.env.DB_NAME?.endsWith('_test') ? 'silent' : 'info')) as 'info' | 'error' | 'silent',
  // Login rate limit per client IP (on top of the per-username lockout).
  loginRateLimit: { max: Number(process.env.LOGIN_RATE_MAX ?? 30), windowMs: Number(process.env.LOGIN_RATE_WINDOW_MS ?? 60_000) },
};

/** Today's calendar date (YYYY-MM-DD) in the company's timezone (NFR-19). */
export const todayStr = () => new Date().toLocaleDateString('en-CA', { timeZone: config.timezone });

/** NFR-05: refuse to start in production with unsafe settings. Returns the problems found (empty = OK). */
export function productionProblems(env: NodeJS.ProcessEnv = process.env): string[] {
  const p: string[] = [];
  const secret = env.JWT_SECRET ?? '';
  if (!secret || secret === DEV_SECRET || secret === 'change-me') p.push('JWT_SECRET must be set to a new random value (openssl rand -hex 32)');
  else if (secret.length < 32) p.push('JWT_SECRET must be at least 32 characters');
  if (!env.DB_PASSWORD || ['route_sales', 'change-me', 'password'].includes(env.DB_PASSWORD)) p.push('DB_PASSWORD must be set and must not be a default value');
  if (env.DB_NAME?.endsWith('_test')) p.push('DB_NAME must not be a test database in production');
  return p;
}

if (isProd) {
  const problems = productionProblems();
  if (problems.length) throw new Error(`Unsafe production configuration:\n - ${problems.join('\n - ')}`);
}
