import { describe, expect, it } from 'vitest';
import {
  computeRefundRatePct,
  reconcileReportAgainstExpected,
} from '../../src/server/verifier/auditorSql.js';
import type { AuditorComparison, SalesReportArtifact } from '../../src/shared/types.js';

function makeExpected(): AuditorComparison['expectedReport'] {
  return {
    planType: 'regional_net_revenue',
    validOrderIds: ['ORD-101', 'ORD-102', 'ORD-103', 'ORD-104'],
    excludedOrderIds: ['ORD-101', 'ORD-105'],
    validRowCount: 4,
    excludedRowCount: 2,
    grossRevenueCents: 11200,
    totalRefundsCents: 700,
    netRevenueCents: 10500,
    topRegion: 'North',
    highestRefundRegion: 'West',
    byRegion: [
      {
        region: 'North',
        orderCount: 1,
        grossCents: 5000,
        refundCents: 0,
        netCents: 5000,
        refundRatePct: computeRefundRatePct(0, 5000),
      },
      {
        region: 'East',
        orderCount: 2,
        grossCents: 4200,
        refundCents: 200,
        netCents: 4000,
        refundRatePct: computeRefundRatePct(200, 4200),
      },
      {
        region: 'West',
        orderCount: 1,
        grossCents: 2000,
        refundCents: 500,
        netCents: 1500,
        refundRatePct: computeRefundRatePct(500, 2000),
      },
    ],
  };
}

function makeObserved(overrides?: Partial<SalesReportArtifact>): SalesReportArtifact {
  const exp = makeExpected();
  return {
    ...exp,
    byRegion: exp.byRegion.map((r) => ({ ...r })),
    validOrderIds: [...exp.validOrderIds],
    excludedOrderIds: [...exp.excludedOrderIds],
    narrative: 'Verified summary',
    narrativeMode: 'deterministic',
    ...overrides,
  };
}

describe('Complete independent auditor reconciliation (P1.3)', () => {
  it('passes when every metric, membership, count, and regional field agrees', () => {
    const mismatches = reconcileReportAgainstExpected(makeObserved(), makeExpected());
    expect(mismatches).toEqual([]);
  });

  it('catches metric plan, row count, and valid/excluded membership mismatches', () => {
    const exp = makeExpected();

    expect(
      reconcileReportAgainstExpected(makeObserved({ planType: 'refund_impact_by_region' }), exp)
    ).toEqual(expect.arrayContaining([expect.stringContaining('Metric plan mismatch')]));

    expect(
      reconcileReportAgainstExpected(makeObserved({ validRowCount: 3 }), exp)
    ).toEqual(expect.arrayContaining([expect.stringContaining('Valid row count mismatch')]));

    expect(
      reconcileReportAgainstExpected(
        makeObserved({ excludedOrderIds: ['ORD-101', 'ORD-999'] }),
        exp
      )
    ).toEqual(
      expect.arrayContaining([expect.stringContaining('Excluded order membership mismatch')])
    );
  });

  it('catches missing, extra, or duplicate regions', () => {
    const exp = makeExpected();

    // Missing West
    const missingWest = makeObserved({
      byRegion: exp.byRegion.filter((r) => r.region !== 'West'),
    });
    expect(reconcileReportAgainstExpected(missingWest, exp)).toEqual(
      expect.arrayContaining([expect.stringContaining('Missing expected region "West"')])
    );

    // Extra unexpected South
    const extraSouth = makeObserved({
      byRegion: [
        ...exp.byRegion.map((r) => ({ ...r })),
        { region: 'South', orderCount: 0, grossCents: 0, refundCents: 0, netCents: 0, refundRatePct: 0 },
      ],
    });
    expect(reconcileReportAgainstExpected(extraSouth, exp)).toEqual(
      expect.arrayContaining([expect.stringContaining('Unexpected extra region "South"')])
    );
  });

  it('catches regional gross, refund total, and refund rate percentage tampering even when net is unchanged', () => {
    const exp = makeExpected();
    // Tamper East: inflate both gross and refund by +$10 so net stays $40.00, while gross/refund/rate change!
    const tampered = makeObserved();
    const east = tampered.byRegion.find((r) => r.region === 'East')!;
    east.grossCents += 1000;
    east.refundCents += 1000;
    east.refundRatePct = 23.08;

    const mismatches = reconcileReportAgainstExpected(tampered, exp);
    expect(mismatches).toEqual(
      expect.arrayContaining([
        expect.stringContaining('Region "East" gross revenue mismatch'),
        expect.stringContaining('Region "East" refund total mismatch'),
        expect.stringContaining('Region "East" refund rate mismatch'),
      ])
    );
  });

  it('catches regional refundRatePct tampering alone', () => {
    const exp = makeExpected();
    const tampered = makeObserved();
    tampered.byRegion.find((r) => r.region === 'West')!.refundRatePct = 10;

    const mismatches = reconcileReportAgainstExpected(tampered, exp);
    expect(mismatches).toEqual([
      expect.stringContaining('Region "West" refund rate mismatch: observed 10% vs SQL expected 25%'),
    ]);
  });
});
