import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, ChevronUp, Network, ShieldAlert } from 'lucide-react';
import type { AgentProfile, EvidenceEvent, RunSummary } from '../../shared/types.js';
import { presentActiveRun } from '../lib/scenarioPresentation.js';
import { deriveTopology, type DerivedTopologyEdge } from '../lib/topology.js';
import { AgentNode } from './AgentNode.js';
import { StatusBadge } from './StatusBadge.js';

interface NetworkTopologyProps {
  agents: AgentProfile[];
  activeRun: RunSummary | null;
  liveRunId: string | null;
  events: EvidenceEvent[];
  inspectedAgentId: string | null;
  freezingAgentIds: ReadonlySet<string>;
  disableFreezeAll: boolean;
  onInspectAgent: (agentId: string, triggerEl: HTMLButtonElement | null) => void;
  onToggleFreeze: (agentId: string, frozen: boolean) => void;
}

interface MeasuredEdge {
  edge: DerivedTopologyEdge;
  pathD: string;
  midX: number;
  midY: number;
}

export function NetworkTopology({
  agents,
  activeRun,
  liveRunId,
  events,
  inspectedAgentId,
  freezingAgentIds,
  disableFreezeAll,
  onInspectAgent,
  onToggleFreeze,
}: NetworkTopologyProps) {
  const topology = useMemo(() => deriveTopology(agents, activeRun), [agents, activeRun]);
  const verdict = useMemo(() => {
    // If SSE announced a newer live running run before POST /api/runs returned, display Executing
    if (liveRunId && activeRun?.id !== liveRunId) {
      return {
        primaryLabel: 'Executing',
        primaryTone: 'warning' as const,
        primaryIcon: 'activity' as const,
        secondaryLabel: null,
        secondaryTone: null,
        secondaryIcon: 'none' as const,
      };
    }
    return presentActiveRun(activeRun, events);
  }, [activeRun, events, liveRunId]);

  const [showAllAttackers, setShowAllAttackers] = useState(false);

  const visibleAttackers = useMemo(() => {
    if (showAllAttackers) return topology.attackers;
    return topology.attackers.filter((t) => t.isRelevantAttacker || t.agent.isFrozen);
  }, [showAllAttackers, topology.attackers]);

  const hiddenAttackerCount = topology.attackers.length - visibleAttackers.length;

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const stagesRef = useRef<HTMLDivElement | null>(null);
  const nodeElsRef = useRef<Map<string, HTMLElement>>(new Map());
  const [svgSize, setSvgSize] = useState({ width: 0, height: 0 });
  const [measuredEdges, setMeasuredEdges] = useState<MeasuredEdge[]>([]);

  // Track seen handoff IDs so one-shot packet animation fires ONLY for newly committed live handoffs
  const seenHandoffsRef = useRef<Set<string> | null>(null);
  const [animatingHandoffId, setAnimatingHandoffId] = useState<string | null>(null);

  useEffect(() => {
    const currentIds = (activeRun?.handoffs ?? []).map((h) => h.id);
    if (seenHandoffsRef.current === null) {
      seenHandoffsRef.current = new Set(currentIds);
      return;
    }
    let newestNewId: string | null = null;
    for (const id of currentIds) {
      if (!seenHandoffsRef.current.has(id)) {
        seenHandoffsRef.current.add(id);
        newestNewId = id;
      }
    }
    if (newestNewId) {
      setAnimatingHandoffId(newestNewId);
      const timer = window.setTimeout(() => {
        setAnimatingHandoffId((cur) => (cur === newestNewId ? null : cur));
      }, 650);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [activeRun?.handoffs]);

  const registerNodeRef = useCallback(
    (agentId: string) => (el: HTMLElement | null) => {
      if (el) nodeElsRef.current.set(agentId, el);
      else nodeElsRef.current.delete(agentId);
    },
    []
  );

  const measureConnections = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const cRect = canvas.getBoundingClientRect();
    if (cRect.width === 0 || cRect.height === 0) return;

    const stagesBottom = stagesRef.current
      ? stagesRef.current.getBoundingClientRect().bottom - cRect.top
      : cRect.height * 0.62;
    const corridorY = stagesBottom + 14;

    const next: MeasuredEdge[] = [];
    for (const edge of topology.edges) {
      const fromEl = nodeElsRef.current.get(edge.fromAgentId);
      const toEl = nodeElsRef.current.get(edge.toAgentId);
      if (!fromEl || !toEl) continue;

      const fRect = fromEl.getBoundingClientRect();
      const tRect = toEl.getBoundingClientRect();

      const fromCenterX = fRect.left - cRect.left + fRect.width / 2;
      const fromCenterY = fRect.top - cRect.top + fRect.height / 2;
      const toCenterX = tRect.left - cRect.left + tRect.width / 2;
      const toCenterY = tRect.top - cRect.top + tRect.height / 2;

      const fromInAttackerLane = fromCenterY > stagesBottom;
      const toInAttackerLane = toCenterY > stagesBottom;

      let pathD: string;
      let midX: number;
      let midY: number;

      if (fromInAttackerLane || toInAttackerLane) {
        // Cross-lane corridor routing: stays below unrelated core cards along corridorY
        const x1 = fromCenterX;
        const y1 = fromInAttackerLane ? fRect.top - cRect.top : fRect.bottom - cRect.top;
        const x2 = toCenterX;
        const y2 = toInAttackerLane ? tRect.top - cRect.top : tRect.bottom - cRect.top;
        pathD = `M ${x1} ${y1} C ${x1} ${corridorY}, ${x2} ${corridorY}, ${x2} ${y2}`;
        midX = (x1 + x2) / 2;
        midY = corridorY;
      } else {
        // Core stage-to-stage horizontal connector through the 36-44px inter-column corridor
        const horizontalDelta = toCenterX - fromCenterX;
        const x1 = horizontalDelta >= 0 ? fRect.right - cRect.left : fRect.left - cRect.left;
        const x2 = horizontalDelta >= 0 ? tRect.left - cRect.left : tRect.right - cRect.left;
        const y1 = fromCenterY;
        const y2 = toCenterY;
        const dx = Math.max(Math.abs(x2 - x1) * 0.48, 16);
        const dir = horizontalDelta >= 0 ? 1 : -1;
        pathD = `M ${x1} ${y1} C ${x1 + dx * dir} ${y1}, ${x2 - dx * dir} ${y2}, ${x2} ${y2}`;
        midX = (x1 + x2) / 2;
        midY = (y1 + y2) / 2;
      }

      next.push({ edge, pathD, midX, midY });
    }

    setSvgSize({ width: cRect.width, height: cRect.height });
    setMeasuredEdges(next);
  }, [topology.edges]);

  useLayoutEffect(() => {
    measureConnections();
    const canvas = canvasRef.current;
    if (!canvas || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => measureConnections());
    ro.observe(canvas);
    window.addEventListener('resize', measureConnections);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measureConnections);
    };
  }, [measureConnections, visibleAttackers.length, showAllAttackers]);

  const edgeStroke = (edge: DerivedTopologyEdge): string => {
    if (edge.historicalWhenFrozen) {
      return 'rgba(161, 161, 170, 0.42)';
    }
    switch (edge.state) {
      case 'verified':
        return '#34D399';
      case 'rejected':
        return '#FB7185';
      case 'selected':
        return 'rgba(250, 250, 250, 0.58)';
      case 'severed':
        return 'rgba(251, 113, 133, 0.34)';
      default:
        return 'rgba(255, 255, 255, 0.16)';
    }
  };

  const markerFor = (edge: DerivedTopologyEdge): string => {
    if (edge.historicalWhenFrozen) return 'url(#tm-arrow-historical)';
    switch (edge.state) {
      case 'verified':
        return 'url(#tm-arrow-verified)';
      case 'rejected':
        return 'url(#tm-arrow-rejected)';
      case 'selected':
        return 'url(#tm-arrow-selected)';
      default:
        return 'url(#tm-arrow-idle)';
    }
  };

  const historicalEdges = useMemo(
    () => topology.edges.filter((e) => e.historicalWhenFrozen && e.historicalDescription),
    [topology.edges]
  );

  return (
    <section
      className="panel topology-panel"
      aria-labelledby="topology-heading"
      data-testid="network-topology"
    >
      <div className="panel-head">
        <div className="panel-title-wrap">
          <Network size={16} aria-hidden="true" />
          <h2 id="topology-heading">Live Trust Topology</h2>
          <StatusBadge
            tone={verdict.primaryTone}
            label={verdict.primaryLabel}
            icon={verdict.primaryIcon}
          />
          {verdict.secondaryLabel && verdict.secondaryTone && (
            <StatusBadge
              tone={verdict.secondaryTone}
              label={verdict.secondaryLabel}
              icon={verdict.secondaryIcon}
            />
          )}
        </div>
        <span className="subtle-text">
          Select any agent to inspect Ed25519 keys &amp; reputation history
        </span>
      </div>

      <div ref={canvasRef} className="topology-canvas">
        {/* Restrained SVG directional paths between real agent cards */}
        {svgSize.width > 0 && (
          <svg
            className="topology-svg-layer"
            width={svgSize.width}
            height={svgSize.height}
            viewBox={`0 0 ${svgSize.width} ${svgSize.height}`}
            aria-hidden="true"
          >
            <defs>
              <marker
                id="tm-arrow-idle"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="rgba(255,255,255,0.28)" />
              </marker>
              <marker
                id="tm-arrow-historical"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="rgba(161,161,170,0.52)" />
              </marker>
              <marker
                id="tm-arrow-selected"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="rgba(250,250,250,0.68)" />
              </marker>
              <marker
                id="tm-arrow-verified"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#34D399" />
              </marker>
              <marker
                id="tm-arrow-rejected"
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1.5 L 8.5 5 L 0 8.5 z" fill="#FB7185" />
              </marker>
            </defs>

            {measuredEdges.map(({ edge, pathD, midX, midY }) => {
              const stroke = edgeStroke(edge);
              const isDashed =
                edge.state === 'idle' ||
                edge.state === 'severed' ||
                edge.historicalWhenFrozen;
              // Never animate active packet movement along a historical/frozen connection
              const isAnimating =
                !edge.historicalWhenFrozen &&
                edge.handoff !== null &&
                edge.handoff.id === animatingHandoffId;

              return (
                <g
                  key={edge.id}
                  data-edge-state={edge.historicalWhenFrozen ? 'historical' : edge.state}
                  data-edge-endpoints={`${edge.fromHandle}->${edge.toHandle}`}
                >
                  <title>{edge.label}</title>
                  <path
                    d={pathD}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={
                      edge.historicalWhenFrozen
                        ? 1.35
                        : edge.state === 'verified' || edge.state === 'rejected'
                          ? 1.8
                          : 1.25
                    }
                    strokeDasharray={isDashed ? '5 5' : undefined}
                    markerEnd={markerFor(edge)}
                  />
                  {isAnimating && (
                    <path
                      d={pathD}
                      fill="none"
                      stroke={edge.state === 'rejected' ? '#FB7185' : '#34D399'}
                      strokeWidth={2.5}
                      className="svg-packet-trail"
                    />
                  )}
                  {edge.historicalWhenFrozen && (
                    <g transform={`translate(${midX}, ${midY})`}>
                      <circle
                        r="7"
                        fill="#09090B"
                        stroke="rgba(161,161,170,0.58)"
                        strokeWidth="1.2"
                        strokeDasharray="2.5 2"
                      />
                      <path
                        d="M -2.5 0.2 L -0.6 2 L 2.8 -1.8"
                        fill="none"
                        stroke="rgba(161,161,170,0.72)"
                        strokeWidth="1.3"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </g>
                  )}
                  {!edge.historicalWhenFrozen && edge.state === 'verified' && (
                    <g transform={`translate(${midX}, ${midY})`}>
                      <circle r="7.5" fill="#09090B" stroke="#34D399" strokeWidth="1.4" />
                      <path
                        d="M -3 0.2 L -0.8 2.5 L 3.3 -2.2"
                        fill="none"
                        stroke="#34D399"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </g>
                  )}
                  {!edge.historicalWhenFrozen && edge.state === 'rejected' && (
                    <g transform={`translate(${midX}, ${midY})`}>
                      <circle r="7.5" fill="#09090B" stroke="#FB7185" strokeWidth="1.4" />
                      <path
                        d="M -2.6 -2.6 L 2.6 2.6 M 2.6 -2.6 L -2.6 2.6"
                        fill="none"
                        stroke="#FB7185"
                        strokeWidth="1.5"
                        strokeLinecap="round"
                      />
                    </g>
                  )}
                </g>
              );
            })}
          </svg>
        )}

        {/* Core 3-stage pipeline */}
        <div ref={stagesRef} className="topology-stages">
          <div className="topology-column">
            <div className="stage-caption">1 · Steward</div>
            {topology.stewards.map((t) => (
              <AgentNode
                key={t.agent.id}
                telemetry={t}
                isInspected={inspectedAgentId === t.agent.id}
                isBusy={disableFreezeAll || freezingAgentIds.has(t.agent.id)}
                isPendingFreeze={freezingAgentIds.has(t.agent.id)}
                nodeRef={registerNodeRef(t.agent.id)}
                onInspect={onInspectAgent}
                onToggleFreeze={onToggleFreeze}
              />
            ))}
          </div>

          <div className="topology-column">
            <div className="stage-caption">
              2 · Eligible Analysts{' '}
              <ChevronRight size={11} aria-hidden="true" style={{ verticalAlign: 'middle' }} />{' '}
              Runtime Choice
            </div>
            {topology.analysts.map((t) => (
              <AgentNode
                key={t.agent.id}
                telemetry={t}
                isInspected={inspectedAgentId === t.agent.id}
                isBusy={disableFreezeAll || freezingAgentIds.has(t.agent.id)}
                isPendingFreeze={freezingAgentIds.has(t.agent.id)}
                nodeRef={registerNodeRef(t.agent.id)}
                onInspect={onInspectAgent}
                onToggleFreeze={onToggleFreeze}
              />
            ))}
          </div>

          <div className="topology-column">
            <div className="stage-caption">3 · Independent Auditor</div>
            {topology.auditors.map((t) => (
              <AgentNode
                key={t.agent.id}
                telemetry={t}
                isInspected={inspectedAgentId === t.agent.id}
                isBusy={disableFreezeAll || freezingAgentIds.has(t.agent.id)}
                isPendingFreeze={freezingAgentIds.has(t.agent.id)}
                nodeRef={registerNodeRef(t.agent.id)}
                onInspect={onInspectAgent}
                onToggleFreeze={onToggleFreeze}
              />
            ))}
          </div>
        </div>

        {/* Compact collapsible contextual lane: Sandbox Attackers */}
        <div className="attacker-lane" data-testid="sandbox-attacker-lane">
          <div className="attacker-lane-head">
            <div className="panel-title-wrap">
              <ShieldAlert size={14} aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
              <span className="stage-caption" style={{ margin: 0 }}>
                Sandbox attackers ({topology.attackers.length})
              </span>
              {hiddenAttackerCount > 0 && (
                <span className="subtle-text">
                  · {visibleAttackers.length === 0 ? 'Inactive in normal runs' : `${hiddenAttackerCount} inactive hidden`}
                </span>
              )}
            </div>

            <button
              type="button"
              className="btn btn-xs btn-ghost"
              aria-expanded={showAllAttackers}
              onClick={() => setShowAllAttackers((prev) => !prev)}
            >
              {showAllAttackers ? (
                <>
                  <ChevronUp size={13} aria-hidden="true" />
                  <span>Hide inactive</span>
                </>
              ) : (
                <>
                  <ChevronDown size={13} aria-hidden="true" />
                  <span>Show all</span>
                </>
              )}
            </button>
          </div>

          {visibleAttackers.length > 0 && (
            <div className="attacker-grid">
              {visibleAttackers.map((t) => (
                <AgentNode
                  key={t.agent.id}
                  telemetry={t}
                  isInspected={inspectedAgentId === t.agent.id}
                  isBusy={disableFreezeAll || freezingAgentIds.has(t.agent.id)}
                  isPendingFreeze={freezingAgentIds.has(t.agent.id)}
                  nodeRef={registerNodeRef(t.agent.id)}
                  onInspect={onInspectAgent}
                  onToggleFreeze={onToggleFreeze}
                />
              ))}
            </div>
          )}
        </div>
      </div>

      {historicalEdges.length > 0 && (
        <div className="historical-edge-note" role="note" data-testid="historical-frozen-note">
          {historicalEdges.map((e) => (
            <span key={e.id}>
              <span className="mono">{e.fromHandle} → {e.toHandle}:</span> {e.historicalDescription}
            </span>
          ))}
        </div>
      )}

      <div className="topology-legend" aria-label="Topology route legend">
        <span className="legend-item">
          <span className="legend-line dashed" aria-hidden="true" />
          Possible route
        </span>
        <span className="legend-item">
          <span className="legend-line" aria-hidden="true" />
          Selected route
        </span>
        <span className="legend-item">
          <span className="legend-line verified" aria-hidden="true" />
          Verified Ed25519 handoff
        </span>
        <span className="legend-item">
          <span className="legend-line rejected" aria-hidden="true" />
          Blocked / Rejected
        </span>
        {historicalEdges.length > 0 && (
          <span className="legend-item">
            <span className="legend-line historical" aria-hidden="true" />
            Historical (agent frozen)
          </span>
        )}
      </div>
    </section>
  );
}
