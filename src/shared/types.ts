import type { ExcludedLedgerRow, RawLedgerRow, ValidLedgerRow } from './ledgerFixture.js';

export type AgentRoleType = 'steward' | 'analyst' | 'auditor' | 'attacker';
export type AgentAvailability = 'available' | 'busy' | 'unavailable';
export type ScenarioType = 'verified_report' | 'impersonation' | 'fake_reviews' | 'bad_work';
export type RunStatus = 'running' | 'paused' | 'verified' | 'rejected' | 'stopped' | 'interrupted';
export type PlanType = 'regional_net_revenue' | 'refund_impact_by_region';
export type GoalSelectionMode = 'auto' | PlanType;

export interface ReputationHistoryEntry {
  id: string;
  runId: string | null;
  assignmentId: string | null;
  delta: number;
  scoreBefore: number;
  scoreAfter: number;
  reason: string;
  evidenceEventId: number | null;
  createdAt: string;
}

export interface AgentProfile {
  id: string;
  handle: string;
  displayName: string;
  ownerAlias: string;
  roleType: AgentRoleType;
  isAttacker: boolean;
  capabilities: string[];
  permittedActions: string[];
  keyFingerprint: string;
  availability: AgentAvailability;
  isFrozen: boolean;
  reputation: number;
  completedJobs: number;
  recentHistory: ReputationHistoryEntry[];
}

export interface DiscoveryCandidateEvaluation {
  agentId: string;
  handle: string;
  displayName: string;
  ownerAlias: string;
  isAttacker: boolean;
  reputation: number;
  completedJobs: number;
  availability: AgentAvailability;
  isFrozen: boolean;
  eligible: boolean;
  rankScore: number | null;
  rankPosition: number | null;
  exclusionReasons: string[];
}

export interface DiscoveryDecision {
  stage: string;
  requiredCapabilities: string[];
  requiredAction: string;
  formula: string;
  selectedAgentId: string | null;
  selectedHandle: string | null;
  reason: string;
  candidates: DiscoveryCandidateEvaluation[];
}

export interface NextHireReplay {
  label: string;
  explanation: string;
  poolNote: string;
  winnerChanged: boolean;
  beforeWinnerHandle: string | null;
  afterWinnerHandle: string | null;
  rows: Array<{
    agentId: string;
    handle: string;
    displayName: string;
    availability: AgentAvailability;
    reputationBefore: number;
    reputationAfter: number;
    reputationDelta: number;
    rankBefore: number | null;
    rankAfter: number | null;
    eligible: boolean;
  }>;
}

export interface ReportPlan {
  supported: boolean;
  planType: PlanType | null;
  selectionSource: 'question_interpreted' | 'explicit_dropdown';
  requestedGoalSelection?: GoalSelectionMode;
  goalText: string;
  interpretedGoal: string;
  metricLabel: string;
  groupBy: 'region';
  mode: 'llm' | 'deterministic';
  provider: string;
  providerNote: string;
  unsupportedReason?: string;
}

export interface RegionBreakdown {
  region: string;
  orderCount: number;
  grossCents: number;
  refundCents: number;
  netCents: number;
  refundRatePct: number;
}

export interface SalesReportArtifact {
  planType: PlanType;
  validOrderIds: string[];
  excludedOrderIds: string[];
  validRowCount: number;
  excludedRowCount: number;
  grossRevenueCents: number;
  totalRefundsCents: number;
  netRevenueCents: number;
  topRegion: string;
  highestRefundRegion: string;
  byRegion: RegionBreakdown[];
  narrative: string;
  narrativeMode: 'deterministic';
  aiCommentary?: string | null;
  aiCommentaryMode?: 'none' | 'llm_qualitative' | 'rejected_fallback';
  aiCommentaryProvider?: string | null;
  aiCommentaryNote?: string | null;
}

export interface AuditorComparison {
  passed: boolean;
  method: string;
  observedNetRevenueCents: number;
  expectedNetRevenueCents: number;
  observedTopRegion: string;
  expectedTopRegion: string;
  mismatches: string[];
  expectedReport: Omit<
    SalesReportArtifact,
    | 'narrative'
    | 'narrativeMode'
    | 'aiCommentary'
    | 'aiCommentaryMode'
    | 'aiCommentaryProvider'
    | 'aiCommentaryNote'
  >;
}

export interface HandoffRecord {
  id: string;
  runId: string;
  assignmentId: string | null;
  stage: string;
  senderAgentId: string;
  senderHandle: string;
  claimedSenderId: string;
  claimedSenderHandle: string;
  recipientAgentId: string;
  recipientHandle: string;
  action: string;
  artifactKind: string;
  artifactDigest: string;
  nonce: string;
  timestampIso: string;
  verified: boolean;
  verifierReason: string;
  inputSummary: string;
  outputSummary: string;
  createdAt: string;
}

export interface ScenarioResultCard {
  scenario: ScenarioType;
  outcome: 'verified' | 'rejected' | 'stopped' | 'interrupted';
  headline: string;
  attemptedAction: string;
  policyDecision: string;
  evidenceSummary: string;
  evidenceEventId: number | null;
  attackerName: string | null;
  attackerScoreBefore: number | null;
  attackerScoreAfter: number | null;
  victimName: string | null;
  victimScoreBefore: number | null;
  victimScoreAfter: number | null;
  nextAction: string;
  details?: Record<string, unknown>;
}

export interface RunSummary {
  id: string;
  scenarioType: ScenarioType;
  status: RunStatus;
  stepMode: boolean;
  pausedAtStage: string | null;
  goalText: string;
  plan: ReportPlan | null;
  inputLedger: RawLedgerRow[];
  cleanedLedger: {
    validRows: ValidLedgerRow[];
    excludedRows: ExcludedLedgerRow[];
  } | null;
  finalReport: SalesReportArtifact | null;
  auditorComparison: AuditorComparison | null;
  resultCard: ScenarioResultCard | null;
  replay: NextHireReplay | null;
  discoveries: DiscoveryDecision[];
  handoffs: HandoffRecord[];
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export interface EvidenceEvent {
  id: number;
  runId: string | null;
  eventType: string;
  actorAgentId: string | null;
  actorHandle: string | null;
  summary: string;
  payload: Record<string, unknown>;
  createdAt: string;
}

export interface WorkspaceState {
  sandboxId: string;
  editableQuantity: number;
  selectedGoal: GoalSelectionMode;
  goalText: string;
  llmAvailable: boolean;
  llmModeLabel: string;
  inclusionRules: readonly string[];
  ledgerPreview: RawLedgerRow[];
  agents: AgentProfile[];
  activeRun: RunSummary | null;
  recentRuns: Array<{
    id: string;
    scenarioType: ScenarioType;
    status: RunStatus;
    createdAt: string;
    completedAt: string | null;
    headline: string;
  }>;
  events: EvidenceEvent[];
  lastEventId: number;
}
