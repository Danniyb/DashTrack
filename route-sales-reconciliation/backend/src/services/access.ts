import { AuthUser } from '../auth';
import { HttpError } from '../http';
import { one, pool } from '../db';

/** Load a trip and enforce who may touch it (cashier: own vehicle, agent: supervised vehicles). */
export async function loadTrip(id: number, user: AuthUser) {
  const t = await one(
    pool,
    `SELECT t.id, t.vehicle_id AS vehicleId, t.status, t.trip_date AS tripDate, v.plate, v.agent_id AS agentId
     FROM trips t JOIN vehicles v ON v.id = t.vehicle_id WHERE t.id = ?`,
    [id],
  );
  if (!t) throw new HttpError(404, 'Trip not found');
  // The FSR (NFR-04) and the System Admin never get the full trip record: it carries money data.
  if (user.role === 'fsr' || user.role === 'admin') throw new HttpError(403, 'Not allowed for your role');
  if (user.role === 'cashier' && t.vehicleId !== user.vehicleId) throw new HttpError(403, 'Not your vehicle');
  if (user.role === 'agent' && t.agentId !== user.id) throw new HttpError(403, 'Not a vehicle you supervise');
  return t as { id: number; vehicleId: number; status: 'planned' | 'loaded' | 'closed' | 'reconciled'; tripDate: string; plate: string; agentId: number | null };
}
