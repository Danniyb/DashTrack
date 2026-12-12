import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { todayStr } from './config';

/** Machine-readable error codes. Every error response has the shape { error, code, details? }. */
export type ErrorCode =
  | 'VALIDATION_ERROR' | 'UNAUTHORIZED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'UNPROCESSABLE'
  | 'RATE_LIMITED' | 'PAYLOAD_TOO_LARGE' | 'INTERNAL' | 'SERVICE_UNAVAILABLE' | 'PASSWORD_CHANGE_REQUIRED' | 'BAD_REQUEST';

const DEFAULT_CODE: Record<number, ErrorCode> = {
  400: 'BAD_REQUEST', 401: 'UNAUTHORIZED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE', 422: 'UNPROCESSABLE', 429: 'RATE_LIMITED', 500: 'INTERNAL', 503: 'SERVICE_UNAVAILABLE',
};

export class HttpError extends Error {
  public code: ErrorCode;
  constructor(public status: number, message: string, code?: ErrorCode, public details?: unknown) {
    super(message);
    this.code = code ?? DEFAULT_CODE[status] ?? 'INTERNAL';
  }
}

/** Shared Zod pieces so every route validates params and queries the same way. */
export const zId = z.coerce.number().int().positive();
export const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the date format YYYY-MM-DD');
export const idParam = (req: Request, name = 'id') => {
  const r = zId.safeParse(req.params[name]);
  if (!r.success) throw new HttpError(400, `Invalid ${name} in the address`, 'VALIDATION_ERROR');
  return r.data;
};

/** Pagination for list endpoints: ?limit=&offset= (limit 1..200). The total goes in the X-Total-Count header. */
const zPage = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), offset: z.coerce.number().int().min(0).default(0) });
export const page = (req: Request, defaultLimit = 50) => {
  const p = zPage.parse({ limit: req.query.limit ?? defaultLimit, offset: req.query.offset ?? 0 });
  return { ...p, sql: ` LIMIT ${p.limit} OFFSET ${p.offset}` };
};
export const setTotal = (res: Response, total: number) => {
  res.setHeader('X-Total-Count', String(total));
  return res;
};

export type Handler = (req: Request, res: Response, next: NextFunction) => unknown;

/** Query helpers: ?tripId=, ?date= (company "today" by default), ?q= (search text). */
export const qTripId = (req: Request) => {
  const r = zId.safeParse(req.query.tripId);
  if (!r.success) throw new HttpError(400, 'tripId is required and must be a positive number', 'VALIDATION_ERROR');
  return r.data;
};
export const qDate = (req: Request) => {
  if (req.query.date === undefined || req.query.date === '') return todayStr();
  const r = zDate.safeParse(req.query.date);
  if (!r.success) throw new HttpError(400, 'date must use the format YYYY-MM-DD', 'VALIDATION_ERROR');
  return r.data;
};
export const qText = (req: Request, max = 100) => String(req.query.q ?? '').trim().slice(0, max);
