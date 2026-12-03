import type { PoolClient } from 'pg';
import { ValidationError } from './errors';

export async function convertQuantity(
  client: PoolClient,
  itemId: string,
  quantity: number,
  fromUom: string,
  toUom: string,
): Promise<number> {
  const from = fromUom.trim().toUpperCase();
  const to = toUom.trim().toUpperCase();
  if (from === to) return quantity;
  if (!Number.isFinite(quantity) || quantity < 0) {
    throw new ValidationError('Quantity must be a non-negative finite number');
  }

  const direct = await client.query<{ factor: string }>(
    `SELECT factor FROM item_unit_conversions
     WHERE item_id = $1 AND from_uom = $2 AND to_uom = $3`,
    [itemId, from, to],
  );
  if (direct.rows[0]) return round(quantity * Number(direct.rows[0].factor));

  const reverse = await client.query<{ factor: string }>(
    `SELECT factor FROM item_unit_conversions
     WHERE item_id = $1 AND from_uom = $2 AND to_uom = $3`,
    [itemId, to, from],
  );
  if (reverse.rows[0]) return round(quantity / Number(reverse.rows[0].factor));

  throw new ValidationError(`No unit conversion configured for this item from ${from} to ${to}`);
}

export function round(value: number, decimals = 4): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}
