import 'dotenv/config';

export const config = {
  port: Number(process.env.PORT ?? 4000),
  jwtSecret: process.env.JWT_SECRET ?? 'dev-secret-change-me',
  db: {
    host: process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.DB_PORT ?? 3306),
    user: process.env.DB_USER ?? 'dashtrack',
    password: process.env.DB_PASSWORD ?? 'dashtrack',
    database: process.env.DB_NAME ?? 'dashtrack',
  },
  expenseFlagThreshold: Number(process.env.EXPENSE_FLAG_THRESHOLD ?? 1000),
  timezone: process.env.APP_TIMEZONE ?? 'Africa/Addis_Ababa',
};

/** Today's calendar date (YYYY-MM-DD) in the company's timezone. */
export const todayStr = () => new Date().toLocaleDateString('en-CA', { timeZone: config.timezone });

if (process.env.NODE_ENV === 'production' && config.jwtSecret === 'dev-secret-change-me')
  throw new Error('JWT_SECRET must be set in production');
