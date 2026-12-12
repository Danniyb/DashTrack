import { one, pool, rows } from '../db';

const r2 = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/**
 * Two independent checks per trip:
 *  - Money: expected sales value  = cash deposited + bank transfers forwarded + expenses claimed
 *  - Stock: loaded (per beer)     = sold + returned
 * Mismatches are reported, never blocking.
 */
export async function computeReconciliation(tripId: number) {
  const m = await one(
    pool,
    `SELECT COALESCE(SUM(dozens*unit_price),0) AS expected,
            COALESCE(SUM(CASE WHEN payment_method='cash' THEN dozens*unit_price END),0) AS cashSales,
            COALESCE(SUM(CASE WHEN payment_method='bank_transfer' THEN dozens*unit_price END),0) AS bankSales
     FROM sales WHERE trip_id = ?`,
    [tripId],
  );
  const e = await one(pool, 'SELECT COALESCE(SUM(amount),0) AS total FROM expenses WHERE trip_id = ?', [tripId]);
  const s = await one(
    pool,
    'SELECT cash_deposited AS cash, bank_transfer_forwarded AS bank FROM settlements WHERE trip_id = ?',
    [tripId],
  );

  const accounted = r2((s?.cash ?? 0) + (s?.bank ?? 0) + e!.total);
  const difference = r2(m!.expected - accounted); // + = short, - = over
  const money = {
    expected: r2(m!.expected),
    cashSales: r2(m!.cashSales),
    bankSales: r2(m!.bankSales),
    cashDeposited: r2(s?.cash ?? 0),
    bankForwarded: r2(s?.bank ?? 0),
    expensesClaimed: r2(e!.total),
    accounted,
    difference,
    settlementSubmitted: !!s,
    ok: !!s && Math.abs(difference) < 0.005,
  };

  const items = await rows(
    pool,
    `SELECT ti.beer_type_id AS beerTypeId, b.name, ti.loaded_dozens AS loaded, ti.returned_dozens AS returned
     FROM trip_items ti JOIN beer_types b ON b.id = ti.beer_type_id WHERE ti.trip_id = ?`,
    [tripId],
  );
  const sold = await rows(
    pool,
    `SELECT s.beer_type_id AS beerTypeId, b.name, SUM(s.dozens) AS dozens
     FROM sales s JOIN beer_types b ON b.id = s.beer_type_id WHERE s.trip_id = ? GROUP BY s.beer_type_id, b.name`,
    [tripId],
  );
  const map = new Map<number, { beerTypeId: number; name: string; loaded: number; sold: number; returned: number }>();
  for (const i of items) map.set(i.beerTypeId, { beerTypeId: i.beerTypeId, name: i.name, loaded: i.loaded, sold: 0, returned: i.returned });
  for (const x of sold) {
    const cur = map.get(x.beerTypeId) ?? { beerTypeId: x.beerTypeId, name: x.name, loaded: 0, sold: 0, returned: 0 };
    cur.sold = Number(x.dozens);
    map.set(x.beerTypeId, cur);
  }
  const stock = [...map.values()]
    .map((r) => ({ ...r, difference: r.loaded - r.sold - r.returned, ok: r.loaded - r.sold - r.returned === 0 }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const recorded = await rows(
    pool,
    `SELECT d.id, d.kind, d.beer_type_id AS beerTypeId, b.name AS beerName, d.amount, d.reason
     FROM discrepancies d LEFT JOIN beer_types b ON b.id = d.beer_type_id WHERE d.trip_id = ? ORDER BY d.id`,
    [tripId],
  );

  return { money, stock, ok: money.ok && stock.every((x) => x.ok), recorded };
}
