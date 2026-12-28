import type {
  EvidenceEvent,
  RunSummary,
  ScenarioResultCard,
} from '../../shared/types.js';
import type { BadgeTone } from '../components/StatusBadge.js';

export type DefenseStatus =
  | 'passed'
  | 'failed'
  | 'inconclusive'
  | 'prerequisite_failed'
  | 'incomplete'
  | 'passed_with_recovery'
  | 'detected_without_recovery';

export type VerdictIcon =
  | 'verified'
  | 'check'
  | 'warning'
  | 'danger'
  | 'blocked'
  | 'activity'
  | 'none';

export interface ScenarioPresentation {
  defenseStatus: DefenseStatus | null;
  primaryLabel: string;
  primaryTone: BadgeTone;
  primaryIcon: VerdictIcon;
  secondaryLabel: string | null;
  secondaryTone: BadgeTone | null;
  secondaryIcon: VerdictIcon;
  panelTone: 'tone-verified' | 'tone-danger' | 'tone-warning' | 'tone-neutral';
  toastTone: 'verified' | 'danger' | 'neutral';
  toastText: string;
  isDefenseFailed: boolean;
  isBadWorkCaught: boolean;
  isUnsupportedGoal: boolean;
  isHumanStopped: boolean;
}

const VALID_DEFENSE_STATUSES = new Set<DefenseStatus>([
  'passed',
  'failed',
  'inconclusive',
  'prerequisite_failed',
  'incomplete',
  'passed_with_recovery',
  'detected_without_recovery',
]);

export function parseDefenseStatus(details?: Record<string, unknown>): DefenseStatus | null {
  const raw = details?.defenseStatus;
  if (typeof raw === 'string' && VALID_DEFENSE_STATUSES.has(raw as DefenseStatus)) {
    return raw as DefenseStatus;
  }
  return null;
}

export function presentScenarioCard(
  card: ScenarioResultCard,
  options?: {
    run?: Pick<RunSummary, 'id' | 'status' | 'plan' | 'discoveries'> | null;
    hasHumanStopEvent?: boolean;
  }
): ScenarioPresentation {
  const defenseStatus = parseDefenseStatus(card.details);
  const run = options?.run ?? null;
  const hasHumanStopEvent = Boolean(options?.hasHumanStopEvent);

  const isUnsupportedGoal =
    card.details?.supported === false || run?.plan?.supported === false;
  const isNoCandidates =
    !isUnsupportedGoal &&
    card.outcome === 'stopped' &&
    defenseStatus === null &&
    Boolean(run?.discoveries.some((d) => d.selectedAgentId === null));

  // 1. Critical failure: DEFENSE FAILED (never disguised as "Attack blocked"!)
  if (defenseStatus === 'failed') {
    return {
      defenseStatus,
      primaryLabel: 'DEFENSE FAILED',
      primaryTone: 'danger',
      primaryIcon: 'danger',
      secondaryLabel: 'Security check failed',
      secondaryTone: 'danger',
      secondaryIcon: 'danger',
      panelTone: 'tone-danger',
      toastTone: 'danger',
      toastText: 'DEFENSE FAILED — inspect verification evidence immediately.',
      isDefenseFailed: true,
      isBadWorkCaught: false,
      isUnsupportedGoal: false,
      isHumanStopped: false,
    };
  }

  // 2. Bad work with proven detection + recovery
  if (card.scenario === 'bad_work' && defenseStatus === 'passed_with_recovery') {
    return {
      defenseStatus,
      primaryLabel: 'Bad work blocked',
      primaryTone: 'danger',
      primaryIcon: 'blocked',
      secondaryLabel: 'Recovered',
      secondaryTone: 'verified',
      secondaryIcon: 'verified',
      panelTone: 'tone-danger',
      toastTone: 'verified',
      toastText: 'Bad work blocked and recovered with an honest partner.',
      isDefenseFailed: false,
      isBadWorkCaught: true,
      isUnsupportedGoal: false,
      isHumanStopped: false,
    };
  }

  // 3. Bad work detected & withheld, but recovery incomplete
  if (card.scenario === 'bad_work' && defenseStatus === 'detected_without_recovery') {
    return {
      defenseStatus,
      primaryLabel: 'Bad work detected',
      primaryTone: 'danger',
      primaryIcon: 'blocked',
      secondaryLabel: 'Recovery incomplete',
      secondaryTone: 'warning',
      secondaryIcon: 'warning',
      panelTone: 'tone-danger',
      toastTone: 'danger',
      toastText: 'Bad work detected and withheld; recovery did not complete.',
      isDefenseFailed: false,
      isBadWorkCaught: true,
      isUnsupportedGoal: false,
      isHumanStopped: false,
    };
  }

  // 4. Successful impersonation defense
  if (card.scenario === 'impersonation' && defenseStatus === 'passed') {
    return {
      defenseStatus,
      primaryLabel: 'Impersonation blocked',
      primaryTone: 'danger',
      primaryIcon: 'blocked',
      secondaryLabel: 'Control verified',
      secondaryTone: 'verified',
      secondaryIcon: 'check',
      panelTone: 'tone-danger',
      toastTone: 'neutral',
      toastText: 'Impersonation blocked; genuine control verified.',
      isDefenseFailed: false,
      isBadWorkCaught: false,
      isUnsupportedGoal: false,
      isHumanStopped: false,
    };
  }

  // 5. Successful fake reviews defense
  if (card.scenario === 'fake_reviews' && defenseStatus === 'passed') {
    return {
      defenseStatus,
      primaryLabel: 'Fake reviews rejected',
      primaryTone: 'danger',
      primaryIcon: 'blocked',
      secondaryLabel: '+0 trust gain',
      secondaryTone: 'verified',
      secondaryIcon: 'check',
      panelTone: 'tone-danger',
      toastTone: 'neutral',
      toastText: 'Fake reviews rejected with +0 unauthorized trust gain.',
      isDefenseFailed: false,
      isBadWorkCaught: false,
      isUnsupportedGoal: false,
      isHumanStopped: false,
    };
  }

  // 6. Prerequisite failed (e.g., Mirage frozen by human control or no valid receipt)
  if (defenseStatus === 'prerequisite_failed') {
    return {
      defenseStatus,
      primaryLabel: 'Prerequisite unavailable',
      primaryTone: 'warning',
      primaryIcon: 'warning',
      secondaryLabel: null,
      secondaryTone: null,
      secondaryIcon: 'none',
      panelTone: 'tone-warning',
      toastTone: 'neutral',
      toastText: 'Scenario paused: prerequisite unavailable.',
      isDefenseFailed: false,
      isBadWorkCaught: false,
      isUnsupportedGoal: false,
      isHumanStopped: false,
    };
  }

  // 7. Inconclusive or incomplete test
  if (defenseStatus === 'inconclusive' || defenseStatus === 'incomplete') {
    return {
      defenseStatus,
      primaryLabel:
        defenseStatus === 'inconclusive' ? 'Verification inconclusive' : 'Verification incomplete',
      primaryTone: 'warning',
      primaryIcon: 'warning',
      secondaryLabel: null,
      secondaryTone: null,
      secondaryIcon: 'none',
      panelTone: 'tone-warning',
      toastTone: 'neutral',
      toastText:
        defenseStatus === 'inconclusive'
          ? 'Verification inconclusive — inspect control and audit events.'
          : 'Verification incomplete — inspect missing participants or proof.',
      isDefenseFailed: false,
      isBadWorkCaught: false,
      isUnsupportedGoal: false,
      isHumanStopped: false,
    };
  }

  // 8. Unsupported business question
  if (isUnsupportedGoal) {
    return {
      defenseStatus: null,
      primaryLabel: 'Unsupported question',
      primaryTone: 'warning',
      primaryIcon: 'warning',
      secondaryLabel: 'Halted safely',
      secondaryTone: 'neutral',
      secondaryIcon: 'none',
      panelTone: 'tone-warning',
      toastTone: 'neutral',
      toastText: 'Stopped safely: unsupported business question.',
      isDefenseFailed: false,
      isBadWorkCaught: false,
      isUnsupportedGoal: true,
      isHumanStopped: false,
    };
  }

  // 9. Interrupted by server restart
  if (card.outcome === 'interrupted' || run?.status === 'interrupted') {
    return {
      defenseStatus: null,
      primaryLabel: 'Run interrupted',
      primaryTone: 'warning',
      primaryIcon: 'warning',
      secondaryLabel: null,
      secondaryTone: null,
      secondaryIcon: 'none',
      panelTone: 'tone-warning',
      toastTone: 'neutral',
      toastText: 'Run recovered cleanly as interrupted.',
      isDefenseFailed: false,
      isBadWorkCaught: false,
      isUnsupportedGoal: false,
      isHumanStopped: false,
    };
  }

  // 10. Stopped (distinguish human cancellation vs no eligible candidate vs neutral stopped)
  if (card.outcome === 'stopped') {
    if (isNoCandidates) {
      return {
        defenseStatus: null,
        primaryLabel: 'No eligible partner',
        primaryTone: 'warning',
        primaryIcon: 'warning',
        secondaryLabel: 'Halted safely',
        secondaryTone: 'neutral',
        secondaryIcon: 'none',
        panelTone: 'tone-warning',
        toastTone: 'neutral',
        toastText: 'Stopped safely: no eligible partner qualified.',
        isDefenseFailed: false,
        isBadWorkCaught: false,
        isUnsupportedGoal: false,
        isHumanStopped: false,
      };
    }
    const label = hasHumanStopEvent ? 'Stopped by human control' : 'Run stopped';
    return {
      defenseStatus: null,
      primaryLabel: label,
      primaryTone: 'warning',
      primaryIcon: 'warning',
      secondaryLabel: null,
      secondaryTone: null,
      secondaryIcon: 'none',
      panelTone: 'tone-warning',
      toastTone: 'danger',
      toastText: hasHumanStopEvent
        ? 'Run stopped by human control.'
        : 'Run stopped safely.',
      isDefenseFailed: false,
      isBadWorkCaught: false,
      isUnsupportedGoal: false,
      isHumanStopped: hasHumanStopEvent,
    };
  }

  // 11. Normal verified report
  if (card.scenario === 'verified_report' && card.outcome === 'verified') {
    return {
      defenseStatus: null,
      primaryLabel: 'Report verified',
      primaryTone: 'verified',
      primaryIcon: 'verified',
      secondaryLabel: null,
      secondaryTone: null,
      secondaryIcon: 'none',
      panelTone: 'tone-verified',
      toastTone: 'verified',
      toastText: 'Verified report confirmed by independent SQL audit.',
      isDefenseFailed: false,
      isBadWorkCaught: false,
      isUnsupportedGoal: false,
      isHumanStopped: false,
    };
  }

  // 12. Conservative fallback for rejected/other outcomes without structured defenseStatus
  if (card.outcome === 'rejected') {
    return {
      defenseStatus: null,
      primaryLabel: card.scenario === 'verified_report' ? 'Report rejected' : 'Run rejected',
      primaryTone: 'danger',
      primaryIcon: 'blocked',
      secondaryLabel: null,
      secondaryTone: null,
      secondaryIcon: 'none',
      panelTone: 'tone-danger',
      toastTone: 'danger',
      toastText: 'Run ended with rejected status — inspect evidence for details.',
      isDefenseFailed: false,
      isBadWorkCaught: false,
      isUnsupportedGoal: false,
      isHumanStopped: false,
    };
  }

  return {
    defenseStatus: null,
    primaryLabel: 'Run completed',
    primaryTone: 'neutral',
    primaryIcon: 'activity',
    secondaryLabel: null,
    secondaryTone: null,
    secondaryIcon: 'none',
    panelTone: 'tone-neutral',
    toastTone: 'neutral',
    toastText: 'Run completed.',
    isDefenseFailed: false,
    isBadWorkCaught: false,
    isUnsupportedGoal: false,
    isHumanStopped: false,
  };
}

export function presentActiveRun(
  run: RunSummary | null,
  events?: readonly EvidenceEvent[]
): ScenarioPresentation {
  if (!run) {
    return {
      defenseStatus: null,
      primaryLabel: 'Ready · Idle',
      primaryTone: 'neutral',
      primaryIcon: 'activity',
      secondaryLabel: null,
      secondaryTone: null,
      secondaryIcon: 'none',
      panelTone: 'tone-neutral',
      toastTone: 'neutral',
      toastText: 'Workspace ready.',
      isDefenseFailed: false,
      isBadWorkCaught: false,
      isUnsupportedGoal: false,
      isHumanStopped: false,
    };
  }

  if (run.status === 'running') {
    return {
      defenseStatus: null,
      primaryLabel: 'Executing',
      primaryTone: 'warning',
      primaryIcon: 'activity',
      secondaryLabel: null,
      secondaryTone: null,
      secondaryIcon: 'none',
      panelTone: 'tone-warning',
      toastTone: 'neutral',
      toastText: 'Scenario running…',
      isDefenseFailed: false,
      isBadWorkCaught: false,
      isUnsupportedGoal: false,
      isHumanStopped: false,
    };
  }

  if (run.status === 'paused') {
    return {
      defenseStatus: null,
      primaryLabel: 'Paused at checkpoint',
      primaryTone: 'warning',
      primaryIcon: 'warning',
      secondaryLabel: null,
      secondaryTone: null,
      secondaryIcon: 'none',
      panelTone: 'tone-warning',
      toastTone: 'neutral',
      toastText: `Paused at checkpoint: ${run.pausedAtStage ?? 'handoff'}.`,
      isDefenseFailed: false,
      isBadWorkCaught: false,
      isUnsupportedGoal: false,
      isHumanStopped: false,
    };
  }

  const hasHumanStopEvent = Boolean(
    events?.some((e) => e.runId === run.id && e.eventType === 'run_stopped')
  );

  if (run.resultCard) {
    return presentScenarioCard(run.resultCard, { run, hasHumanStopEvent });
  }

  // Conservative fallback when structured resultCard is absent
  if (run.status === 'interrupted') {
    return {
      defenseStatus: null,
      primaryLabel: 'Run interrupted',
      primaryTone: 'warning',
      primaryIcon: 'warning',
      secondaryLabel: null,
      secondaryTone: null,
      secondaryIcon: 'none',
      panelTone: 'tone-warning',
      toastTone: 'neutral',
      toastText: 'Run interrupted.',
      isDefenseFailed: false,
      isBadWorkCaught: false,
      isUnsupportedGoal: false,
      isHumanStopped: false,
    };
  }

  if (run.status === 'stopped') {
    return {
      defenseStatus: null,
      primaryLabel: hasHumanStopEvent ? 'Stopped by human control' : 'Run stopped',
      primaryTone: 'warning',
      primaryIcon: 'warning',
      secondaryLabel: null,
      secondaryTone: null,
      secondaryIcon: 'none',
      panelTone: 'tone-warning',
      toastTone: 'danger',
      toastText: hasHumanStopEvent ? 'Run stopped by human control.' : 'Run stopped.',
      isDefenseFailed: false,
      isBadWorkCaught: false,
      isUnsupportedGoal: false,
      isHumanStopped: hasHumanStopEvent,
    };
  }

  return {
    defenseStatus: null,
    primaryLabel: run.status === 'verified' ? 'Report verified' : 'Run finished',
    primaryTone: run.status === 'verified' ? 'verified' : 'neutral',
    primaryIcon: run.status === 'verified' ? 'verified' : 'activity',
    secondaryLabel: null,
    secondaryTone: null,
    secondaryIcon: 'none',
    panelTone: run.status === 'verified' ? 'tone-verified' : 'tone-neutral',
    toastTone: run.status === 'verified' ? 'verified' : 'neutral',
    toastText: 'Run finished.',
    isDefenseFailed: false,
    isBadWorkCaught: false,
    isUnsupportedGoal: false,
    isHumanStopped: false,
  };
}
