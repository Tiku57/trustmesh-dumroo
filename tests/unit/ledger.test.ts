import { describe, expect, it } from 'vitest';
import {
  MINIMAL_TEST_FIXTURE,
  buildLedgerWithQuantityOverride,
  validateRawLedger,
} from '../../src/shared/ledgerFixture.js';
import { runAnalystAgent } from '../../src/server/agents/runtime.js';

describe('Synthetic sales ledger math and inclusion rules', () => {
  it('computes $45 on 2x$15 + 1x$20 - $5 refund with duplicate and invalid row excluded', async () => {
    const rows = buildLedgerWithQuantityOverride(MINIMAL_TEST_FIXTURE, 2);
    const { validRows, excludedRows } = validateRawLedger(rows);

    expect(validRows.map((r) => r.orderId)).toEqual(['ORD-101', 'ORD-102']);
    expect(excludedRows.map((r) => r.reasonCode)).toEqual([
      'duplicate_order_id',
      'invalid_quantity',
    ]);

    const report = await runAnalystAgent({
      agentHandle: 'analyst-nova',
      planType: 'regional_net_revenue',
      validRows,
      excludedRows,
    });

    expect(report.netRevenueCents).toBe(4500);
    expect(report.grossRevenueCents).toBe(5000);
    expect(report.totalRefundsCents).toBe(500);
    expect(report.topRegion).toBe('East');
  });

  it('updates net revenue from $45 to $60 when quantity changes from 2 to 3', async () => {
    const rows = buildLedgerWithQuantityOverride(MINIMAL_TEST_FIXTURE, 3);
    const { validRows, excludedRows } = validateRawLedger(rows);

    expect(validRows).toHaveLength(2);
    expect(excludedRows).toHaveLength(2);

    const report = await runAnalystAgent({
      agentHandle: 'analyst-nova',
      planType: 'regional_net_revenue',
      validRows,
      excludedRows,
    });

    expect(report.netRevenueCents).toBe(6000);
    expect(report.topRegion).toBe('East');
  });
});
