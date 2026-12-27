export interface RawLedgerRow {
  rowIndex: number;
  orderId: string;
  region: string;
  quantity: number;
  unitPriceCents: number;
  refundCents: number;
  editable?: boolean;
  note?: string;
}

export interface ValidLedgerRow {
  rowIndex: number;
  orderId: string;
  region: string;
  quantity: number;
  unitPriceCents: number;
  refundCents: number;
  grossCents: number;
  netCents: number;
}

export interface ExcludedLedgerRow {
  rowIndex: number;
  orderId: string;
  region: string;
  quantity: number;
  unitPriceCents: number;
  refundCents: number;
  reasonCode:
    | 'duplicate_order_id'
    | 'invalid_order_id'
    | 'invalid_region'
    | 'invalid_quantity'
    | 'invalid_unit_price'
    | 'invalid_refund';
  reasonDetail: string;
}

export const ALLOWED_REGIONS = ['North', 'South', 'East', 'West'] as const;

export const LEDGER_INCLUSION_RULES: readonly string[] = [
  'Order ID must be non-empty; duplicate order IDs after the first valid row are excluded.',
  'Region must be one of North, South, East, or West.',
  'Quantity must be a positive integer (>= 1).',
  'Unit price must be a positive integer in cents (>= 1).',
  'Refund must be a non-negative integer in cents and cannot exceed quantity * unit price.',
  'Net revenue per valid row = (quantity * unitPriceCents) - refundCents.',
];

export const DEFAULT_SYNTHETIC_LEDGER: readonly RawLedgerRow[] = [
  {
    rowIndex: 1,
    orderId: 'ORD-101',
    region: 'East',
    quantity: 2,
    unitPriceCents: 1500,
    refundCents: 0,
    editable: true,
    note: 'Editable synthetic row (2 x $15.00 = $30.00)',
  },
  {
    rowIndex: 2,
    orderId: 'ORD-102',
    region: 'West',
    quantity: 1,
    unitPriceCents: 2000,
    refundCents: 500,
    note: 'Includes $5.00 refund ($15.00 net)',
  },
  {
    rowIndex: 3,
    orderId: 'ORD-103',
    region: 'North',
    quantity: 2,
    unitPriceCents: 2500,
    refundCents: 0,
    note: 'Standard valid order ($50.00 net)',
  },
  {
    rowIndex: 4,
    orderId: 'ORD-104',
    region: 'East',
    quantity: 1,
    unitPriceCents: 1200,
    refundCents: 200,
    note: 'Includes $2.00 refund ($10.00 net)',
  },
  {
    rowIndex: 5,
    orderId: 'ORD-101',
    region: 'East',
    quantity: 2,
    unitPriceCents: 1500,
    refundCents: 0,
    note: 'Duplicate of ORD-101 (must be excluded)',
  },
  {
    rowIndex: 6,
    orderId: 'ORD-105',
    region: 'West',
    quantity: -1,
    unitPriceCents: 1800,
    refundCents: 0,
    note: 'Invalid negative quantity (must be excluded)',
  },
];

export const MINIMAL_TEST_FIXTURE: readonly RawLedgerRow[] = [
  {
    rowIndex: 1,
    orderId: 'ORD-101',
    region: 'East',
    quantity: 2,
    unitPriceCents: 1500,
    refundCents: 0,
    editable: true,
  },
  {
    rowIndex: 2,
    orderId: 'ORD-102',
    region: 'West',
    quantity: 1,
    unitPriceCents: 2000,
    refundCents: 500,
  },
  {
    rowIndex: 3,
    orderId: 'ORD-101',
    region: 'East',
    quantity: 2,
    unitPriceCents: 1500,
    refundCents: 0,
  },
  {
    rowIndex: 4,
    orderId: 'ORD-ERR',
    region: 'North',
    quantity: 0,
    unitPriceCents: 1000,
    refundCents: 0,
  },
];

export function buildLedgerWithQuantityOverride(
  baseRows: readonly RawLedgerRow[],
  quantityOverride?: number | null
): RawLedgerRow[] {
  return baseRows.map((row) => {
    if (row.editable && typeof quantityOverride === 'number') {
      return { ...row, quantity: quantityOverride };
    }
    return { ...row };
  });
}

export function validateRawLedger(rows: readonly RawLedgerRow[]): {
  validRows: ValidLedgerRow[];
  excludedRows: ExcludedLedgerRow[];
} {
  const seenOrderIds = new Set<string>();
  const validRows: ValidLedgerRow[] = [];
  const excludedRows: ExcludedLedgerRow[] = [];

  for (const row of rows) {
    if (!row.orderId || typeof row.orderId !== 'string' || row.orderId.trim() === '') {
      excludedRows.push({
        rowIndex: row.rowIndex,
        orderId: String(row.orderId ?? ''),
        region: row.region,
        quantity: row.quantity,
        unitPriceCents: row.unitPriceCents,
        refundCents: row.refundCents,
        reasonCode: 'invalid_order_id',
        reasonDetail: 'Order ID is missing or blank.',
      });
      continue;
    }

    if (!(ALLOWED_REGIONS as readonly string[]).includes(row.region)) {
      excludedRows.push({
        rowIndex: row.rowIndex,
        orderId: row.orderId,
        region: row.region,
        quantity: row.quantity,
        unitPriceCents: row.unitPriceCents,
        refundCents: row.refundCents,
        reasonCode: 'invalid_region',
        reasonDetail: `Region "${row.region}" is not in allowed regions (${ALLOWED_REGIONS.join(', ')}).`,
      });
      continue;
    }

    if (!Number.isInteger(row.quantity) || row.quantity < 1) {
      excludedRows.push({
        rowIndex: row.rowIndex,
        orderId: row.orderId,
        region: row.region,
        quantity: row.quantity,
        unitPriceCents: row.unitPriceCents,
        refundCents: row.refundCents,
        reasonCode: 'invalid_quantity',
        reasonDetail: `Quantity ${row.quantity} must be a positive integer (>= 1).`,
      });
      continue;
    }

    if (!Number.isInteger(row.unitPriceCents) || row.unitPriceCents < 1) {
      excludedRows.push({
        rowIndex: row.rowIndex,
        orderId: row.orderId,
        region: row.region,
        quantity: row.quantity,
        unitPriceCents: row.unitPriceCents,
        refundCents: row.refundCents,
        reasonCode: 'invalid_unit_price',
        reasonDetail: `Unit price ${row.unitPriceCents} cents must be a positive integer.`,
      });
      continue;
    }

    const grossCents = row.quantity * row.unitPriceCents;
    if (!Number.isInteger(row.refundCents) || row.refundCents < 0 || row.refundCents > grossCents) {
      excludedRows.push({
        rowIndex: row.rowIndex,
        orderId: row.orderId,
        region: row.region,
        quantity: row.quantity,
        unitPriceCents: row.unitPriceCents,
        refundCents: row.refundCents,
        reasonCode: 'invalid_refund',
        reasonDetail: `Refund ${row.refundCents} cents must be between 0 and gross ${grossCents} cents.`,
      });
      continue;
    }

    if (seenOrderIds.has(row.orderId)) {
      excludedRows.push({
        rowIndex: row.rowIndex,
        orderId: row.orderId,
        region: row.region,
        quantity: row.quantity,
        unitPriceCents: row.unitPriceCents,
        refundCents: row.refundCents,
        reasonCode: 'duplicate_order_id',
        reasonDetail: `Duplicate order ID "${row.orderId}" after initial valid occurrence.`,
      });
      continue;
    }

    seenOrderIds.add(row.orderId);
    validRows.push({
      rowIndex: row.rowIndex,
      orderId: row.orderId,
      region: row.region,
      quantity: row.quantity,
      unitPriceCents: row.unitPriceCents,
      refundCents: row.refundCents,
      grossCents,
      netCents: grossCents - row.refundCents,
    });
  }

  return { validRows, excludedRows };
}

export function formatCents(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}$${(abs / 100).toFixed(2)}`;
}
