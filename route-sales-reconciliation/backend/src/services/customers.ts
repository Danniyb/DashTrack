import { exec, one, Q } from '../db';

/**
 * FR-16: find a customer by name (case-insensitive through the column collation) or create one.
 * A merged record redirects to the customer it was merged into (FR-17), so later entries land on the survivor.
 */
export async function findOrCreateCustomer(q: Q, name: string, userId: number): Promise<number> {
  const found = await one(q, 'SELECT id, merged_into_id AS mergedInto FROM customers WHERE name = ?', [name]);
  if (found) return found.mergedInto ?? found.id;
  const r = await exec(q, 'INSERT INTO customers (name, created_by) VALUES (?,?)', [name, userId]);
  return r.insertId;
}
