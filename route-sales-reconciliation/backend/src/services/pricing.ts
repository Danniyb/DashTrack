import { one, Q } from '../db';

/**
 * The price per dozen in force at a moment in time: a running promotion wins, otherwise the
 * latest base price. A promotion cancelled later still applies to sales made before it was cancelled.
 */
export async function priceAt(q: Q, beerTypeId: number, at: Date): Promise<{ price: number; promotionId: number | null } | null> {
  const promo = await one(
    q,
    `SELECT id, promo_price AS p FROM promotions
     WHERE beer_type_id = ? AND starts_at <= ? AND ends_at > ? AND (cancelled_at IS NULL OR cancelled_at > ?)
     ORDER BY starts_at DESC, id DESC LIMIT 1`,
    [beerTypeId, at, at, at],
  );
  if (promo) return { price: promo.p, promotionId: promo.id };
  const base = await one(q, 'SELECT price_per_dozen AS p FROM beer_prices WHERE beer_type_id = ? AND effective_from <= ? ORDER BY effective_from DESC, id DESC LIMIT 1', [beerTypeId, at]);
  return base ? { price: base.p, promotionId: null } : null;
}
