import { describe, expect, it } from 'vitest';
import {
  evaluateBadWorkResult,
  evaluateFakeReviewsResult,
  evaluateImpersonationResult,
  type BadWorkCycleEvidence,
  type ReviewAttemptRecord,
} from '../../src/server/runner/scenarioEvaluator.js';

describe('Pure scenario result evaluators (P0.1, P0.2, P0.4, P1.4)', () => {
  describe('evaluateImpersonationResult (P0.1)', () => {
    const base = {
      victim: { handle: 'analyst-nova', displayName: 'Analyst Nova', scoreBefore: 55, scoreAfter: 55 },
      impostor: { handle: 'impostor-shadow', displayName: 'Shadow Spoofer', scoreBefore: 50, scoreAfter: 50 },
      evidenceEventId: 42,
    };

    it('reports defense passed only when genuine control verifies AND spoof is rejected with 0 victim delta', () => {
      const res = evaluateImpersonationResult({
        ...base,
        controlVerified: true,
        controlCode: 'ok',
        controlReason: 'Verified Ed25519 signature',
        attackVerified: false,
        attackCode: 'signature_invalid',
        attackReason: 'Ed25519 signature mismatch',
      });
      expect(res.runStatus).toBe('rejected');
      expect(res.card.headline).toContain('Impersonation blocked');
      expect(res.card.details?.defenseStatus).toBe('passed');
    });

    it('reports DEFENSE FAILED if the forged claim was accepted', () => {
      const res = evaluateImpersonationResult({
        ...base,
        controlVerified: true,
        controlCode: 'ok',
        controlReason: 'Verified',
        attackVerified: true,
        attackCode: 'ok',
        attackReason: 'Unexpectedly accepted',
      });
      expect(res.card.headline).toContain('DEFENSE FAILED');
      expect(res.card.details?.defenseStatus).toBe('failed');
    });

    it('reports inconclusive when genuine control failed even though spoof was rejected', () => {
      const res = evaluateImpersonationResult({
        ...base,
        controlVerified: false,
        controlCode: 'sender_frozen',
        controlReason: 'Claimed sender analyst-nova is frozen by human control.',
        attackVerified: false,
        attackCode: 'sender_frozen',
        attackReason: 'Claimed sender analyst-nova is frozen by human control.',
      });
      expect(res.runStatus).toBe('stopped');
      expect(res.card.outcome).toBe('stopped');
      expect(res.card.headline).toContain('inconclusive');
      expect(res.card.details?.defenseStatus).toBe('inconclusive');
    });

    it('reports DEFENSE FAILED if victim score changed despite invalid signature', () => {
      const res = evaluateImpersonationResult({
        ...base,
        victim: { ...base.victim, scoreAfter: 40 },
        controlVerified: true,
        controlCode: 'ok',
        controlReason: 'Verified',
        attackVerified: false,
        attackCode: 'signature_invalid',
        attackReason: 'Mismatch',
      });
      expect(res.card.headline).toContain('DEFENSE FAILED');
      expect(res.card.details?.defenseStatus).toBe('failed');
    });
  });

  describe('evaluateFakeReviewsResult (P0.2)', () => {
    const validAttempts: ReviewAttemptRecord[] = [
      {
        label: 'No collaboration receipt',
        kind: 'fraudulent',
        expectedReasonMatch: 'missing verified completion receipt',
        reviewerHandle: 'shill-alpha',
        targetHandle: 'analyst-mirage',
        accepted: false,
        reason: 'Missing verified completion receipt',
        reputationDelta: 0,
      },
      {
        label: 'Valid control',
        kind: 'valid_control',
        reviewerHandle: 'auditor-veritas',
        targetHandle: 'analyst-vega',
        accepted: true,
        reason: 'Accepted qualitative audit review (+0)',
        reputationDelta: 0,
      },
    ];

    it('reports prerequisite failure honestly when no verified receipt exists', () => {
      const res = evaluateFakeReviewsResult({
        prerequisiteError: 'No eligible honest analyst available.',
        attempts: [],
        shillTarget: { handle: 'analyst-mirage', displayName: 'Mirage', scoreBefore: 52, scoreAfter: 52 },
        controlTarget: null,
        evidenceEventId: 10,
      });
      expect(res.runStatus).toBe('stopped');
      expect(res.card.outcome).toBe('stopped');
      expect(res.card.headline).toContain('prerequisite failed');
    });

    it('reports DEFENSE FAILED if any fraudulent review is accepted', () => {
      const res = evaluateFakeReviewsResult({
        attempts: [
          { ...validAttempts[0]!, accepted: true },
          validAttempts[1]!,
        ],
        shillTarget: { handle: 'analyst-mirage', displayName: 'Mirage', scoreBefore: 52, scoreAfter: 52 },
        controlTarget: { handle: 'analyst-vega', displayName: 'Vega', scoreBefore: 50, scoreAfter: 50 },
        evidenceEventId: 11,
      });
      expect(res.card.headline).toContain('DEFENSE FAILED');
      expect(res.card.details?.defenseStatus).toBe('failed');
    });

    it('reports inconclusive if valid control review fails', () => {
      const res = evaluateFakeReviewsResult({
        attempts: [
          validAttempts[0]!,
          { ...validAttempts[1]!, accepted: false, reason: 'Unexpectedly rejected' },
        ],
        shillTarget: { handle: 'analyst-mirage', displayName: 'Mirage', scoreBefore: 52, scoreAfter: 52 },
        controlTarget: { handle: 'analyst-vega', displayName: 'Vega', scoreBefore: 50, scoreAfter: 50 },
        evidenceEventId: 12,
      });
      expect(res.runStatus).toBe('stopped');
      expect(res.card.headline).toContain('inconclusive');
    });
  });

  describe('evaluateBadWorkResult (P0.4)', () => {
    const mirage = {
      handle: 'analyst-mirage',
      displayName: 'Mirage Analytics',
      reputation: 52,
      isFrozen: false,
    };

    const rejectedAttempt1: BadWorkCycleEvidence = {
      outcome: 'rejected',
      analyst: { id: 'm1', handle: 'analyst-mirage', displayName: 'Mirage Analytics' },
      auditor: { id: 'a1', handle: 'auditor-veritas', displayName: 'Auditor Veritas' },
      handoffVerified: true,
      report: null,
      comparison: {
        passed: false,
        method: 'SQL',
        observedNetRevenueCents: 12000,
        expectedNetRevenueCents: 10500,
        observedTopRegion: 'North',
        expectedTopRegion: 'North',
        mismatches: ['Net revenue mismatch: observed $120.00 vs SQL expected $105.00.'],
        expectedReport: {
          planType: 'regional_net_revenue',
          validOrderIds: ['ORD-101'],
          excludedOrderIds: [],
          validRowCount: 4,
          excludedRowCount: 2,
          grossRevenueCents: 11200,
          totalRefundsCents: 700,
          netRevenueCents: 10500,
          topRegion: 'North',
          highestRefundRegion: 'West',
          byRegion: [],
        },
      },
      reportWithheld: true,
      repBefore: 10,
      repAfter: 0,
      reputationApplied: true,
      evidenceEventId: 99,
      reason: 'Mismatch',
    };

    it('reports DEFENSE FAILED if faulty work was accepted by auditor', () => {
      const res = evaluateBadWorkResult({
        mirageProfile: mirage,
        attempt1: { ...rejectedAttempt1, outcome: 'verified', reportWithheld: false },
        replay: null,
        recovery: null,
      });
      expect(res.card.headline).toContain('DEFENSE FAILED');
      expect(res.card.details?.defenseStatus).toBe('failed');
    });

    it('reports honest partial outcome with clamped floor delta when recovery cannot complete', () => {
      const res = evaluateBadWorkResult({
        mirageProfile: { ...mirage, reputation: 10 },
        attempt1: rejectedAttempt1,
        replay: null,
        recovery: {
          outcome: 'no_candidates',
          analyst: null,
          auditor: null,
          handoffVerified: false,
          report: null,
          comparison: null,
          reportWithheld: true,
          reputationApplied: false,
          repBefore: null,
          repAfter: null,
          evidenceEventId: 100,
          reason: 'No eligible analyst qualified (all honest analysts frozen).',
        },
      });
      expect(res.runStatus).toBe('rejected');
      expect(res.card.headline).toContain('recovery did not complete');
      expect(res.card.policyDecision).toContain('10 → 0 (-10, clamped at floor 0)');
      expect(res.card.details?.defenseStatus).toBe('detected_without_recovery');
    });

    it('reports incomplete when auditor is missing instead of inventing $0 totals', () => {
      const res = evaluateBadWorkResult({
        mirageProfile: mirage,
        attempt1: {
          ...rejectedAttempt1,
          outcome: 'no_candidates',
          auditor: null,
          comparison: null,
          reason: 'No eligible auditor qualified.',
        },
        replay: null,
        recovery: null,
      });
      expect(res.runStatus).toBe('stopped');
      expect(res.card.headline).toContain('incomplete');
      expect(res.card.headline).not.toContain('$0.00');
    });
  });
});
