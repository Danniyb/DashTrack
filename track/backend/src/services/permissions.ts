import { AuthUser } from '../auth';
import { pool, rows } from '../db';

/** Privileged actions management can grant to individual agents. Management always has all of them. */
export const PERMISSIONS = [
  { key: 'price.change', label: 'Change beer prices' },
  { key: 'beer_type.manage', label: 'Add and deactivate beer types' },
  { key: 'promotion.manage', label: 'Create and cancel promotions' },
  { key: 'customer.merge', label: 'Merge duplicate customers' },
] as const;

export async function permsFor(u: AuthUser): Promise<string[]> {
  if (u.role === 'management') return PERMISSIONS.map((p) => p.key);
  if (u.role !== 'agent') return [];
  return (await rows(pool, 'SELECT permission FROM agent_permissions WHERE user_id = ?', [u.id])).map((r) => r.permission);
}
