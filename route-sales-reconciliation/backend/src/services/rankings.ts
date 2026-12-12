import { pool, rows } from '../db';

export type Range = 'week' | 'month' | 'all';
export const sinceFor = (range: Range) => (range === 'all' ? new Date('2000-01-01T00:00:00Z') : new Date(Date.now() - (range === 'month' ? 30 : 7) * 864e5));

/**
 * FR-38 rankings: top customers by value and by dozens, beer types and vehicles by sales value.
 * `scope` narrows the trips: an agent sees his vehicles, the FSR only reconciled trips (FR-37).
 * Only sales lines are read (dozens x frozen price): no cash, deposit, transfer or expense data.
 */
export async function rankings(range: Range, scope: { sql: string; params: unknown[] }) {
  const since = sinceFor(range);
  const base = `FROM sales s JOIN trips t ON t.id = s.trip_id JOIN vehicles v ON v.id = t.vehicle_id`;
  const p = [since, ...scope.params];
  const customerQ = (order: string) =>
    rows(pool, `SELECT c.id, c.name, SUM(s.dozens) AS dozens, SUM(s.dozens*s.unit_price) AS value ${base} JOIN customers c ON c.id = s.customer_id
      WHERE s.sold_at >= ? ${scope.sql} GROUP BY c.id, c.name ORDER BY ${order} DESC, c.name LIMIT 10`, p);
  const [customersByValue, customersByDozens, beers, vehicles] = await Promise.all([
    customerQ('value'),
    customerQ('dozens'),
    rows(pool, `SELECT b.id, b.name, SUM(s.dozens) AS dozens, SUM(s.dozens*s.unit_price) AS value ${base} JOIN beer_types b ON b.id = s.beer_type_id
      WHERE s.sold_at >= ? ${scope.sql} GROUP BY b.id, b.name ORDER BY value DESC, b.name`, p),
    rows(pool, `SELECT v.id, v.plate, SUM(s.dozens) AS dozens, SUM(s.dozens*s.unit_price) AS value ${base}
      WHERE s.sold_at >= ? ${scope.sql} GROUP BY v.id, v.plate ORDER BY value DESC, v.plate`, p),
  ]);
  const num = (r: any[]) => r.map((x) => ({ ...x, dozens: Number(x.dozens), value: Number(x.value) }));
  return { range, customersByValue: num(customersByValue), customersByDozens: num(customersByDozens), beers: num(beers), vehicles: num(vehicles) };
}
