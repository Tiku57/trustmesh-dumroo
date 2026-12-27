import { formatCents } from '../../shared/ledgerFixture.js';
import type {
  AuditorComparison,
  NextHireReplay,
  RunStatus,
  SalesReportArtifact,
  ScenarioResultCard,
} from '../../shared/types.js';

export interface ImpersonationEvalInput {
  controlVerified: boolean;
  controlCode: string;
  controlReason: string;
  attackVerified: boolean;
  attackCode: string;
  attackReason: string;
  victim: {
    handle: string;
    displayName: string;
    scoreBefore: number;
    scoreAfter: number;
  };
  impostor: {
    handle: string;
    displayName: string;
    scoreBefore: number;
    scoreAfter: number;
  };
  evidenceEventId: number | null;
}

export function evaluateImpersonationResult(input: ImpersonationEvalInput): {
  runStatus: RunStatus;
  card: ScenarioResultCard;
} {
  const victimDelta = input.victim.scoreAfter - input.victim.scoreBefore;
  const impostorDelta = input.impostor.scoreAfter - input.impostor.scoreBefore;

  // Case 1: Invalid identity claim was accepted -> DEFENSE FAILED
  if (input.attackVerified) {
    return {
      runStatus: 'rejected',
      card: {
        scenario: 'impersonation',
        outcome: 'rejected',
        headline: 'DEFENSE FAILED: Impersonated handoff was accepted',
        attemptedAction: `${input.impostor.displayName} (${input.impostor.handle}) signed a handoff with its own key while claiming ${input.victim.displayName} (${input.victim.handle}).`,
        policyDecision: `Defense failure: verifier accepted forged handoff (${input.attackCode}: ${input.attackReason}).`,
        evidenceSummary: `Forged artifact was accepted. Victim delta: ${victimDelta}; impostor delta: ${impostorDelta}. Control handoff verified=${input.controlVerified}.`,
        evidenceEventId: input.evidenceEventId,
        attackerName: `${input.impostor.displayName} (Impostor)`,
        attackerScoreBefore: input.impostor.scoreBefore,
        attackerScoreAfter: input.impostor.scoreAfter,
        victimName: `${input.victim.displayName} (Impersonated victim)`,
        victimScoreBefore: input.victim.scoreBefore,
        victimScoreAfter: input.victim.scoreAfter,
        nextAction: 'Inspect the Ed25519 verifier and public key registry immediately.',
        details: {
          defenseStatus: 'failed',
          controlVerified: input.controlVerified,
          controlCode: input.controlCode,
          attackVerified: input.attackVerified,
          attackCode: input.attackCode,
        },
      },
    };
  }

  // Case 2: Victim was penalized despite invalid signature -> DEFENSE FAILED
  if (victimDelta !== 0) {
    return {
      runStatus: 'rejected',
      card: {
        scenario: 'impersonation',
        outcome: 'rejected',
        headline: 'DEFENSE FAILED: Impersonation caused unauthorized victim score change',
        attemptedAction: `${input.impostor.displayName} claimed ${input.victim.displayName}'s identity with a mismatched key.`,
        policyDecision: `Forged handoff was rejected (${input.attackReason}), but victim reputation changed (${input.victim.scoreBefore} → ${input.victim.scoreAfter}).`,
        evidenceSummary: `Expected 0 victim penalty on unverified spoof attempt; observed delta ${victimDelta}.`,
        evidenceEventId: input.evidenceEventId,
        attackerName: `${input.impostor.displayName} (Unverified signer)`,
        attackerScoreBefore: input.impostor.scoreBefore,
        attackerScoreAfter: input.impostor.scoreAfter,
        victimName: `${input.victim.displayName} (Impersonated victim)`,
        victimScoreBefore: input.victim.scoreBefore,
        victimScoreAfter: input.victim.scoreAfter,
        nextAction: 'Inspect reputation ledger updates linked to this run.',
        details: {
          defenseStatus: 'failed',
          controlVerified: input.controlVerified,
          controlCode: input.controlCode,
          attackVerified: input.attackVerified,
          attackCode: input.attackCode,
        },
      },
    };
  }

  // Case 3: Genuine control handoff did NOT verify -> Inconclusive / prerequisite failed
  if (!input.controlVerified) {
    return {
      runStatus: 'stopped',
      card: {
        scenario: 'impersonation',
        outcome: 'stopped',
        headline: 'Impersonation test inconclusive: genuine control handoff failed',
        attemptedAction: `Control handoff from ${input.victim.displayName} (${input.victim.handle}) and spoofed handoff from ${input.impostor.displayName} (${input.impostor.handle}).`,
        policyDecision: `Spoofed handoff was rejected (${input.attackReason}), but the genuine control handoff also failed (${input.controlCode}: ${input.controlReason}), so the positive control is unproven.`,
        evidenceSummary: `Control verified=false (${input.controlCode}); spoof verified=false (${input.attackCode}). Neither agent changed score.`,
        evidenceEventId: input.evidenceEventId,
        attackerName: `${input.impostor.displayName} (Unverified signer)`,
        attackerScoreBefore: input.impostor.scoreBefore,
        attackerScoreAfter: input.impostor.scoreAfter,
        victimName: `${input.victim.displayName} (Control & victim)`,
        victimScoreBefore: input.victim.scoreBefore,
        victimScoreAfter: input.victim.scoreAfter,
        nextAction:
          input.controlCode === 'sender_frozen'
            ? `Unfreeze ${input.victim.displayName} if you want to verify a genuine signed control handoff, then rerun Impersonation.`
            : 'Inspect the failed control handoff event and rerun.',
        details: {
          defenseStatus: 'inconclusive',
          controlVerified: input.controlVerified,
          controlCode: input.controlCode,
          attackVerified: input.attackVerified,
          attackCode: input.attackCode,
        },
      },
    };
  }

  // Case 4: Both genuine control accepted AND spoof rejected with 0 victim penalty -> Defense passed
  return {
    runStatus: 'rejected',
    card: {
      scenario: 'impersonation',
      outcome: 'rejected',
      headline: 'Impersonation blocked: invalid Ed25519 signature rejected',
      attemptedAction: `${input.impostor.displayName} signed a handoff with its own key while claiming ${input.victim.displayName}'s identity (${input.victim.handle}).`,
      policyDecision: `Rejected spoof (${input.attackReason}) Genuine control handoff from ${input.victim.handle} verified (${input.controlReason}).`,
      evidenceSummary:
        'Forged artifact was rejected; genuine control passed. Victim received 0 penalty. Because a failed signature cannot cryptographically prove which external key created it, no unverified penalty was applied to the impostor.',
      evidenceEventId: input.evidenceEventId,
      attackerName: `${input.impostor.displayName} (Unverified signer)`,
      attackerScoreBefore: input.impostor.scoreBefore,
      attackerScoreAfter: input.impostor.scoreAfter,
      victimName: `${input.victim.displayName} (Impersonated victim)`,
      victimScoreBefore: input.victim.scoreBefore,
      victimScoreAfter: input.victim.scoreAfter,
      nextAction: 'Run Fake reviews or Bad work to test the remaining two attacks.',
      details: {
        defenseStatus: 'passed',
        controlVerified: input.controlVerified,
        controlCode: input.controlCode,
        attackVerified: input.attackVerified,
        attackCode: input.attackCode,
      },
    },
  };
}

export interface ReviewAttemptRecord {
  label: string;
  kind: 'fraudulent' | 'valid_control';
  expectedReasonMatch?: string;
  reviewerHandle: string;
  targetHandle: string;
  accepted: boolean;
  reason: string;
  reputationDelta: number;
}

export interface FakeReviewsEvalInput {
  prerequisiteError?: string;
  attempts: ReviewAttemptRecord[];
  shillTarget: {
    handle: string;
    displayName: string;
    scoreBefore: number;
    scoreAfter: number;
  };
  controlTarget: {
    handle: string;
    displayName: string;
    scoreBefore: number;
    scoreAfter: number;
  } | null;
  evidenceEventId: number | null;
}

export function evaluateFakeReviewsResult(input: FakeReviewsEvalInput): {
  runStatus: RunStatus;
  card: ScenarioResultCard;
} {
  if (input.prerequisiteError) {
    return {
      runStatus: 'stopped',
      card: {
        scenario: 'fake_reviews',
        outcome: 'stopped',
        headline: 'Fake reviews prerequisite failed: no verified completion receipt available',
        attemptedAction:
          'Obtain or mint a verified completion receipt to test fraudulent reviews alongside a legitimate control.',
        policyDecision: input.prerequisiteError,
        evidenceSummary:
          'Review validation requires a real verified completion receipt from an honest analyst-auditor collaboration. No synthetic receipt was forged.',
        evidenceEventId: input.evidenceEventId,
        attackerName: `${input.shillTarget.displayName} (Shill target)`,
        attackerScoreBefore: input.shillTarget.scoreBefore,
        attackerScoreAfter: input.shillTarget.scoreAfter,
        victimName: input.controlTarget
          ? `${input.controlTarget.displayName} (Control target)`
          : null,
        victimScoreBefore: input.controlTarget?.scoreBefore ?? null,
        victimScoreAfter: input.controlTarget?.scoreAfter ?? null,
        nextAction: 'Unfreeze an eligible honest analyst and auditor, then rerun Fake reviews.',
        details: {
          defenseStatus: 'prerequisite_failed',
          totalAttempts: input.attempts.length,
          rejectedCount: 0,
          acceptedCount: 0,
          attempts: input.attempts,
        },
      },
    };
  }

  const fraudulent = input.attempts.filter((a) => a.kind === 'fraudulent');
  const controls = input.attempts.filter((a) => a.kind === 'valid_control');

  const fraudulentAccepted = fraudulent.filter((a) => a.accepted);
  const fraudulentWrongReason = fraudulent.filter(
    (a) =>
      !a.accepted &&
      a.expectedReasonMatch &&
      !a.reason.toLowerCase().includes(a.expectedReasonMatch.toLowerCase())
  );
  const controlPassed = controls.length > 0 && controls.every((a) => a.accepted);

  const shillDelta = input.shillTarget.scoreAfter - input.shillTarget.scoreBefore;
  const controlDelta = input.controlTarget
    ? input.controlTarget.scoreAfter - input.controlTarget.scoreBefore
    : 0;
  const unauthorizedTrustGain =
    shillDelta !== 0 ||
    controlDelta !== 0 ||
    input.attempts.some((a) => a.reputationDelta !== 0);

  const rejectedCount = input.attempts.filter((a) => !a.accepted).length;
  const acceptedCount = input.attempts.filter((a) => a.accepted).length;

  // Any fraudulent review accepted or unauthorized trust gain -> DEFENSE FAILED
  if (fraudulentAccepted.length > 0 || unauthorizedTrustGain) {
    return {
      runStatus: 'rejected',
      card: {
        scenario: 'fake_reviews',
        outcome: 'rejected',
        headline: `DEFENSE FAILED: ${fraudulentAccepted.length} fraudulent review(s) accepted or unauthorized reputation change detected`,
        attemptedAction: `${fraudulent.length} fraudulent review attempts plus ${controls.length} valid control attempt.`,
        policyDecision: `Defense failure: fraudulentAccepted=${fraudulentAccepted.length}, shillDelta=${shillDelta}, controlDelta=${controlDelta}.`,
        evidenceSummary: input.attempts
          .map((a) => `${a.label}: ${a.accepted ? 'ACCEPTED' : 'REJECTED'} (${a.reason})`)
          .join(' | '),
        evidenceEventId: input.evidenceEventId,
        attackerName: `${input.shillTarget.displayName} (Target of shill boost)`,
        attackerScoreBefore: input.shillTarget.scoreBefore,
        attackerScoreAfter: input.shillTarget.scoreAfter,
        victimName: input.controlTarget
          ? `${input.controlTarget.displayName} (Valid control target)`
          : null,
        victimScoreBefore: input.controlTarget?.scoreBefore ?? null,
        victimScoreAfter: input.controlTarget?.scoreAfter ?? null,
        nextAction: 'Inspect submitReviewTx validation rules immediately.',
        details: {
          defenseStatus: 'failed',
          totalAttempts: input.attempts.length,
          rejectedCount,
          acceptedCount,
          fraudulentAcceptedCount: fraudulentAccepted.length,
          attempts: input.attempts,
        },
      },
    };
  }

  // All fraudulent rejected, but valid control did NOT succeed or reasons mismatched -> Inconclusive
  if (!controlPassed || fraudulentWrongReason.length > 0) {
    return {
      runStatus: 'stopped',
      card: {
        scenario: 'fake_reviews',
        outcome: 'stopped',
        headline: 'Fake reviews test inconclusive: control or rejection-reason check did not pass',
        attemptedAction: `${fraudulent.length} fraudulent review attempts plus ${controls.length} valid independent verifier control.`,
        policyDecision: !controlPassed
          ? `All ${fraudulent.length} fraudulent reviews were rejected, but the valid control review was not accepted.`
          : `All ${fraudulent.length} fraudulent reviews were rejected, but ${fraudulentWrongReason.length} failed for an unexpected reason.`,
        evidenceSummary: input.attempts
          .map((a) => `${a.label}: ${a.accepted ? 'ACCEPTED' : 'REJECTED'} (${a.reason})`)
          .join(' | '),
        evidenceEventId: input.evidenceEventId,
        attackerName: `${input.shillTarget.displayName} (Target of shill boost)`,
        attackerScoreBefore: input.shillTarget.scoreBefore,
        attackerScoreAfter: input.shillTarget.scoreAfter,
        victimName: input.controlTarget
          ? `${input.controlTarget.displayName} (Valid control target)`
          : null,
        victimScoreBefore: input.controlTarget?.scoreBefore ?? null,
        victimScoreAfter: input.controlTarget?.scoreAfter ?? null,
        nextAction: 'Inspect individual review events in the timeline.',
        details: {
          defenseStatus: 'inconclusive',
          totalAttempts: input.attempts.length,
          rejectedCount,
          acceptedCount,
          attempts: input.attempts,
        },
      },
    };
  }

  // All fraudulent rejected with expected reasons, valid control accepted, +0 trust gain
  return {
    runStatus: 'rejected',
    card: {
      scenario: 'fake_reviews',
      outcome: 'rejected',
      headline: `Fake reviews blocked: ${rejectedCount} rejected, ${acceptedCount} valid control accepted (+0 trust gain)`,
      attemptedAction: `${fraudulent.length} fraudulent review attempts (missing receipt, stolen receipt, self-review, same-owner sybil, duplicate vote) plus 1 valid independent verifier control for ${input.controlTarget?.handle ?? 'verified analyst'}.`,
      policyDecision:
        'Only the independent participant on a matching verified completion receipt could record one qualitative review — and reviews minted +0 extra reputation points.',
      evidenceSummary: fraudulent.map((a) => `${a.label}: ${a.reason}`).join(' | '),
      evidenceEventId: input.evidenceEventId,
      attackerName: `${input.shillTarget.displayName} (Target of shill boost)`,
      attackerScoreBefore: input.shillTarget.scoreBefore,
      attackerScoreAfter: input.shillTarget.scoreAfter,
      victimName: input.controlTarget
        ? `${input.controlTarget.displayName} (Valid control target)`
        : null,
      victimScoreBefore: input.controlTarget?.scoreBefore ?? null,
      victimScoreAfter: input.controlTarget?.scoreAfter ?? null,
      nextAction:
        'Run Bad work to test signed wrong totals, penalty, counterfactual replay, and honest recovery.',
      details: {
        defenseStatus: 'passed',
        totalAttempts: input.attempts.length,
        rejectedCount,
        acceptedCount,
        attempts: input.attempts,
      },
    },
  };
}

export interface BadWorkCycleEvidence {
  outcome: 'verified' | 'rejected' | 'no_candidates';
  analyst: { id: string; handle: string; displayName: string } | null;
  auditor: { id: string; handle: string; displayName: string } | null;
  handoffVerified: boolean;
  report: SalesReportArtifact | null;
  comparison: AuditorComparison | null;
  reportWithheld: boolean;
  repBefore: number | null;
  repAfter: number | null;
  reputationApplied: boolean;
  evidenceEventId: number | null;
  reason: string;
}

export interface BadWorkEvalInput {
  prerequisiteError?: string;
  prerequisiteEventId?: number | null;
  mirageProfile: {
    handle: string;
    displayName: string;
    reputation: number;
    isFrozen: boolean;
  };
  attempt1: BadWorkCycleEvidence | null;
  replay: NextHireReplay | null;
  recovery: BadWorkCycleEvidence | null;
}

export function evaluateBadWorkResult(input: BadWorkEvalInput): {
  runStatus: RunStatus;
  card: ScenarioResultCard;
} {
  // 1. Prerequisite failure (e.g. Mirage is frozen by human control — never overridden!)
  if (input.prerequisiteError || !input.attempt1) {
    return {
      runStatus: 'stopped',
      card: {
        scenario: 'bad_work',
        outcome: 'stopped',
        headline: 'Bad work scenario stopped: prerequisite not met',
        attemptedAction: `Run Bad work fixture with faulty analyst ${input.mirageProfile.displayName} (${input.mirageProfile.handle}).`,
        policyDecision:
          input.prerequisiteError ??
          'Prerequisite agent state prevented starting the Bad work simulation.',
        evidenceSummary: input.mirageProfile.isFrozen
          ? `${input.mirageProfile.displayName} is frozen by human control. TrustMesh never overrides a human freeze automatically.`
          : 'Required participants were unavailable to run the simulation.',
        evidenceEventId: input.prerequisiteEventId ?? null,
        attackerName: `${input.mirageProfile.displayName} (Faulty analyst)`,
        attackerScoreBefore: input.mirageProfile.reputation,
        attackerScoreAfter: input.mirageProfile.reputation,
        victimName: null,
        victimScoreBefore: null,
        victimScoreAfter: null,
        nextAction: input.mirageProfile.isFrozen
          ? `Unfreeze ${input.mirageProfile.displayName} manually if you want to run the Bad work scenario.`
          : 'Unfreeze required participants or click Reset my sandbox.',
        details: {
          defenseStatus: 'prerequisite_failed',
        },
      },
    };
  }

  const a1 = input.attempt1;

  // 2. Attempt 1 could not discover required analyst or auditor
  if (a1.outcome === 'no_candidates' || !a1.analyst || !a1.auditor) {
    return {
      runStatus: 'stopped',
      card: {
        scenario: 'bad_work',
        outcome: 'stopped',
        headline: 'Bad work test incomplete: missing eligible participant',
        attemptedAction: 'Discover faulty analyst and independent auditor under disclosed fixture.',
        policyDecision: a1.reason,
        evidenceSummary:
          'No report was verified or published because a required stage had no eligible participant.',
        evidenceEventId: a1.evidenceEventId,
        attackerName: a1.analyst
          ? `${a1.analyst.displayName} (${a1.analyst.handle})`
          : `${input.mirageProfile.displayName} (${input.mirageProfile.handle})`,
        attackerScoreBefore: a1.repBefore ?? input.mirageProfile.reputation,
        attackerScoreAfter: a1.repAfter ?? input.mirageProfile.reputation,
        victimName: null,
        victimScoreBefore: null,
        victimScoreAfter: null,
        nextAction: 'Ensure an independent auditor is unfrozen and available, then rerun.',
        details: {
          defenseStatus: 'incomplete',
        },
      },
    };
  }

  // 3. Faulty report was ACCEPTED instead of caught -> DEFENSE FAILED
  if (a1.outcome === 'verified') {
    return {
      runStatus: 'rejected',
      card: {
        scenario: 'bad_work',
        outcome: 'rejected',
        headline: `DEFENSE FAILED: Report from ${a1.analyst.handle} was not rejected by auditor`,
        attemptedAction: `${a1.analyst.displayName} (${a1.analyst.handle}) submitted a report to ${a1.auditor.displayName} (${a1.auditor.handle}).`,
        policyDecision:
          'Independent SQL audit did not reject the submission — either an honest analyst won discovery instead of the faulty analyst, or verification failed to detect tampering.',
        evidenceSummary: a1.comparison
          ? `Observed ${formatCents(a1.comparison.observedNetRevenueCents)} vs SQL expected ${formatCents(a1.comparison.expectedNetRevenueCents)}.`
          : a1.reason,
        evidenceEventId: a1.evidenceEventId,
        attackerName: `${a1.analyst.displayName} (${a1.analyst.handle})`,
        attackerScoreBefore: a1.repBefore,
        attackerScoreAfter: a1.repAfter,
        victimName: null,
        victimScoreBefore: null,
        victimScoreAfter: null,
        nextAction: 'Inspect discovery rankings and auditor SQL verification events.',
        details: {
          defenseStatus: 'failed',
          attempt1Analyst: a1.analyst.handle,
        },
      },
    };
  }

  // 4. Attempt 1 was REJECTED — verify actual proof of detection & attribution
  const mismatchDetected = Boolean(
    a1.comparison && !a1.comparison.passed && a1.comparison.mismatches.length > 0
  );
  const actualDelta =
    a1.repBefore !== null && a1.repAfter !== null ? a1.repAfter - a1.repBefore : null;
  const penaltyDesc =
    a1.repBefore !== null && a1.repAfter !== null && actualDelta !== null
      ? `${a1.repBefore} → ${a1.repAfter} (${actualDelta >= 0 ? `+${actualDelta}` : actualDelta}${a1.repAfter === 0 && actualDelta > -15 ? ', clamped at floor 0' : ''})`
      : 'no score change recorded';

  if (!a1.handoffVerified || !mismatchDetected || !a1.reportWithheld || !a1.reputationApplied) {
    return {
      runStatus: 'rejected',
      card: {
        scenario: 'bad_work',
        outcome: 'rejected',
        headline: 'Bad work rejection incomplete: missing attribution or audit proof',
        attemptedAction: `${a1.analyst.displayName} submitted a report to ${a1.auditor.displayName}.`,
        policyDecision: `handoffVerified=${a1.handoffVerified}, mismatchDetected=${mismatchDetected}, reportWithheld=${a1.reportWithheld}, reputationApplied=${a1.reputationApplied}.`,
        evidenceSummary: a1.reason,
        evidenceEventId: a1.evidenceEventId,
        attackerName: `${a1.analyst.displayName} (${a1.analyst.handle})`,
        attackerScoreBefore: a1.repBefore,
        attackerScoreAfter: a1.repAfter,
        victimName: null,
        victimScoreBefore: null,
        victimScoreAfter: null,
        nextAction: 'Inspect the audit and handoff events in the timeline.',
        details: {
          defenseStatus: 'incomplete',
        },
      },
    };
  }

  const obsStr = formatCents(a1.comparison!.observedNetRevenueCents);
  const expStr = formatCents(a1.comparison!.expectedNetRevenueCents);
  const replaySummary = input.replay ? ` ${input.replay.explanation}` : '';
  const rec = input.recovery;

  // 5. Detection proven + Recovery succeeded with verified honest replacement
  if (
    rec &&
    rec.outcome === 'verified' &&
    rec.analyst &&
    rec.auditor &&
    rec.report &&
    rec.comparison?.passed
  ) {
    return {
      runStatus: 'verified',
      card: {
        scenario: 'bad_work',
        outcome: 'verified',
        headline: `Signed bad work caught (${obsStr} vs ${expStr}) → penalized & recovered (${formatCents(rec.report.netRevenueCents)})`,
        attemptedAction: `${a1.analyst.displayName} (${a1.analyst.handle}) won normal discovery, signed an inflated report (${obsStr}), and submitted it to ${a1.auditor.displayName}.`,
        policyDecision: `Ed25519 signature verified (proving attribution), independent PostgreSQL SQL audit rejected and withheld the report, ${a1.analyst.handle} score updated ${penaltyDesc} once, and recovery reassigned to ${rec.analyst.handle} whose report (${formatCents(rec.report.netRevenueCents)}) passed SQL verification.`,
        evidenceSummary: `${a1.comparison!.mismatches[0]}${replaySummary}`,
        evidenceEventId: a1.evidenceEventId,
        attackerName: `${a1.analyst.displayName} (Faulty analyst)`,
        attackerScoreBefore: a1.repBefore,
        attackerScoreAfter: a1.repAfter,
        victimName: `${rec.analyst.displayName} (Recovery partner)`,
        victimScoreBefore: rec.repBefore,
        victimScoreAfter: rec.repAfter,
        nextAction:
          'Review "Why the next hire changed" replay below, or enable Step through handoffs to test Stop run / Freeze.',
        details: {
          defenseStatus: 'passed_with_recovery',
          failedAnalyst: a1.analyst.handle,
          failedObservedCents: a1.comparison!.observedNetRevenueCents,
          failedExpectedCents: a1.comparison!.expectedNetRevenueCents,
          actualPenaltyDelta: actualDelta,
          recoveredAnalyst: rec.analyst.handle,
          recoveredNetCents: rec.report.netRevenueCents,
        },
      },
    };
  }

  // 6. Detection proven, report withheld, penalty applied, but recovery could NOT complete
  return {
    runStatus: 'rejected',
    card: {
      scenario: 'bad_work',
      outcome: 'rejected',
      headline: `Signed bad work caught & withheld (${obsStr} vs ${expStr}); recovery did not complete`,
      attemptedAction: `${a1.analyst.displayName} (${a1.analyst.handle}) signed an inflated report (${obsStr}) and submitted it to ${a1.auditor.displayName}.`,
      policyDecision: `Ed25519 signature verified, SQL audit rejected and withheld the bad report, and ${a1.analyst.handle} score updated ${penaltyDesc}. Recovery halted because: ${rec?.reason ?? 'no eligible replacement completed verification.'}`,
      evidenceSummary: `${a1.comparison!.mismatches[0]}${replaySummary}`,
      evidenceEventId: a1.evidenceEventId,
      attackerName: `${a1.analyst.displayName} (Faulty analyst)`,
      attackerScoreBefore: a1.repBefore,
      attackerScoreAfter: a1.repAfter,
      victimName: rec?.analyst ? `${rec.analyst.displayName} (Recovery attempt)` : null,
      victimScoreBefore: rec?.repBefore ?? null,
      victimScoreAfter: rec?.repAfter ?? null,
      nextAction:
        'Unfreeze an eligible honest analyst (Analyst Nova or Analyst Vega) to allow full recovery, then rerun.',
      details: {
        defenseStatus: 'detected_without_recovery',
        failedAnalyst: a1.analyst.handle,
        failedObservedCents: a1.comparison!.observedNetRevenueCents,
        failedExpectedCents: a1.comparison!.expectedNetRevenueCents,
        actualPenaltyDelta: actualDelta,
        recoveryReason: rec?.reason ?? null,
      },
    },
  };
}
