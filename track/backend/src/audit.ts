import { exec, Q } from './db';

/** Record a privileged action: who, what, when (when = DB timestamp). */
export const audit = (q: Q, userId: number, action: string, entity: string, entityId: string | number | null, details?: unknown) =>
  exec(q, 'INSERT INTO audit_log (user_id, action, entity, entity_id, details) VALUES (?,?,?,?,?)', [
    userId,
    action,
    entity,
    entityId === null ? null : String(entityId),
    details === undefined ? null : JSON.stringify(details),
  ]);
