import type { PoolClient } from 'pg';
import { ConflictError, NotFoundError, ValidationError } from '../../lib/errors';
import { round } from '../../lib/uom';
import { convertQuantity } from '../../lib/uom';

export interface BomHeader {
  id: string;
  item_id: string;
  version: number;
  status: string;
  output_qty: string;
  output_uom: string;
  effective_from: string;
  notes: string | null;
}

export interface BomRequirement {
  itemId: string;
  sku: string;
  name: string;
  uom: string;
  requiredQty: number;
  unitCost: number;
  isBatchTracked: boolean;
  sourceUom: string;
  rawQuantityPer: number;
  scrapPercent: number;
}

export async function getActiveBom(client: PoolClient, itemId: string): Promise<BomHeader> {
  const result = await client.query<BomHeader>(
    `SELECT * FROM boms WHERE item_id = $1 AND status = 'ACTIVE' ORDER BY version DESC LIMIT 1`,
    [itemId],
  );
  const bom = result.rows[0];
  if (!bom) throw new ConflictError('No active BOM exists for this finished good');
  return bom;
}

export async function computeRequirements(
  client: PoolClient,
  bom: BomHeader,
  plannedQty: number,
): Promise<BomRequirement[]> {
  if (plannedQty <= 0) throw new ValidationError('Production quantity must be positive');
  const lines = await client.query(
    `SELECT bl.*, i.sku, i.name, i.uom AS item_uom, i.standard_cost,
            i.is_batch_tracked, i.status AS item_status
     FROM bom_lines bl JOIN items i ON i.id = bl.component_item_id
     WHERE bl.bom_id = $1 ORDER BY i.name`,
    [bom.id],
  );
  if (lines.rows.length === 0) throw new ConflictError('BOM has no component lines');

  const multiplier = plannedQty / Number(bom.output_qty);
  const requirements: BomRequirement[] = [];
  for (const line of lines.rows) {
    if (line.item_status !== 'ACTIVE') {
      throw new ConflictError(`Component ${line.sku} is inactive and cannot be planned`);
    }
    const rawQty =
      multiplier * Number(line.quantity_per) * (1 + Number(line.scrap_percent) / 100);
    const qtyInItemUom = await convertQuantity(
      client,
      String(line.component_item_id),
      rawQty,
      String(line.uom),
      String(line.item_uom),
    );
    requirements.push({
      itemId: String(line.component_item_id),
      sku: String(line.sku),
      name: String(line.name),
      uom: String(line.item_uom),
      requiredQty: round(qtyInItemUom),
      unitCost: Number(line.standard_cost),
      isBatchTracked: Boolean(line.is_batch_tracked),
      sourceUom: String(line.uom),
      rawQuantityPer: Number(line.quantity_per),
      scrapPercent: Number(line.scrap_percent),
    });
  }
  return requirements;
}

export async function validateBomStructure(
  client: PoolClient,
  bomId: string,
): Promise<{ valid: boolean; errors: string[]; warnings: string[] }> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const bomResult = await client.query<BomHeader>('SELECT * FROM boms WHERE id = $1', [bomId]);
  const bom = bomResult.rows[0];
  if (!bom) throw new NotFoundError('BOM');
  if (Number(bom.output_qty) <= 0) errors.push('Output quantity must be greater than zero');

  const item = await client.query('SELECT item_type, status FROM items WHERE id = $1', [bom.item_id]);
  if (!item.rows[0]) errors.push('Finished item does not exist');
  else if (item.rows[0].item_type !== 'FINISHED_GOOD') {
    warnings.push('BOM parent item is not marked as FINISHED_GOOD');
  }

  const lines = await client.query(
    `SELECT bl.*, i.uom AS item_uom, i.status, i.name
     FROM bom_lines bl JOIN items i ON i.id = bl.component_item_id WHERE bl.bom_id = $1`,
    [bomId],
  );
  if (lines.rows.length === 0) errors.push('BOM must contain at least one component');
  for (const line of lines.rows) {
    if (line.component_item_id === bom.item_id) errors.push('A BOM cannot contain its parent item');
    if (Number(line.quantity_per) <= 0) errors.push(`Invalid quantity for ${line.name}`);
    if (line.status !== 'ACTIVE') warnings.push(`Component ${line.name} is inactive`);
    const conversion = await client.query(
      `SELECT 1 FROM item_unit_conversions
       WHERE item_id = $1 AND ((from_uom = $2 AND to_uom = $3) OR (from_uom = $3 AND to_uom = $2))`,
      [line.component_item_id, String(line.uom).toUpperCase(), String(line.item_uom).toUpperCase()],
    );
    if (String(line.uom).toUpperCase() !== String(line.item_uom).toUpperCase() && !conversion.rows[0]) {
      errors.push(`No unit conversion for ${line.name} from ${line.uom} to ${line.item_uom}`);
    }
  }

  // Cycle detection across active/draft BOM graph.
  if (lines.rows.length > 0) {
    const cycle = await client.query(
      `WITH RECURSIVE deps AS (
         SELECT bl.component_item_id AS item_id
         FROM bom_lines bl WHERE bl.bom_id = $1
         UNION
         SELECT bl.component_item_id
         FROM bom_lines bl
         JOIN boms b ON b.id = bl.bom_id
         JOIN deps d ON b.item_id = d.item_id
         WHERE b.status IN ('ACTIVE', 'DRAFT')
       )
       SELECT 1 FROM deps WHERE item_id = $2 LIMIT 1`,
      [bomId, bom.item_id],
    );
    if (cycle.rows[0]) errors.push('Circular BOM dependency detected');
  }

  return { valid: errors.length === 0, errors, warnings };
}
