import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, Network, ShieldAlert } from 'lucide-react';
import type { AgentProfile, RunSummary } from '../../shared/types.js';
import { deriveTopology, type DerivedTopologyEdge } from '../lib/topology.js';
import { AgentNode } from './AgentNode.js';
import { StatusBadge } from './StatusBadge.js';

interface NetworkTopologyProps {
  agents: AgentProfile[];
  activeRun: RunSummary | null;
  inspectedAgentId: string | null;
  busyAction: string | null;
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
  inspectedAgentId,
  busyAction,
  onInspectAgent,
  onToggleFreeze,
}: NetworkTopologyProps) {
  const topology = useMemo(() => deriveTopology(agents, activeRun), [agents, activeRun]);

  const canvasRef = useRef<HTMLDivElement | null>(null);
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

      let x1: number;
      let y1: number;
      let x2: number;
      let y2: number;
      let pathD: string;
      let midX: number;
      let midY: number;

      // Determine horizontal vs vertical anchor depending on relative layout
      const horizontalDelta = toCenterX - fromCenterX;
      if (Math.abs(horizontalDelta) > 60 && Math.abs(toCenterY - fromCenterY) < 160) {
        if (horizontalDelta >= 0) {
          x1 = fRect.right - cRect.left;
          x2 = tRect.left - cRect.left;
        } else {
          x1 = fRect.left - cRect.left;
          x2 = tRect.right - cRect.left;
        }
        y1 = fromCenterY;
        y2 = toCenterY;
        const dx = Math.max(Math.abs(x2 - x1) * 0.45, 24);
        const dir = horizontalDelta >= 0 ? 1 : -1;
        pathD = `M ${x1} ${y1} C ${x1 + dx * dir} ${y1}, ${x2 - dx * dir} ${y2}, ${x2} ${y2}`;
        midX = (x1 + x2) / 2;
        midY = (y1 + y2) / 2;
      } else {
        // Cross-lane connection (e.g., Sandbox attacker bottom lane -> core node above)
        const goingUp = toCenterY < fromCenterY;
        x1 = fromCenterX;
        y1 = goingUp ? fRect.top - cRect.top : fRect.bottom - cRect.top;
        x2 = toCenterX;
        y2 = goingUp ? tRect.bottom - cRect.top : tRect.top - cRect.top;
        const dy = Math.max(Math.abs(y2 - y1) * 0.45, 28);
        const dirY = goingUp ? -1 : 1;
        pathD = `M ${x1} ${y1} C ${x1} ${y1 + dy * dirY}, ${x2} ${y2 - dy * dirY}, ${x2} ${y2}`;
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
  }, [measureConnections]);

  const edgeStroke = (state: DerivedTopologyEdge['state']): string => {
    switch (state) {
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

  const markerFor = (state: DerivedTopologyEdge['state']): string => {
    switch (state) {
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

  const runStatusBadge = () => {
    if (!activeRun) return <StatusBadge tone="neutral" label="Ready · Idle" icon="activity" />;
    switch (activeRun.status) {
      case 'verified':
        return <StatusBadge tone="verified" label="Run verified" icon="verified" />;
      case 'rejected':
        return <StatusBadge tone="danger" label="Attack blocked" icon="blocked" />;
      case 'paused':
        return <StatusBadge tone="warning" label="Paused at checkpoint" icon="warning" />;
      case 'running':
        return <StatusBadge tone="warning" label="Executing" icon="activity" />;
      case 'stopped':
        return <StatusBadge tone="danger" label="Stopped" icon="blocked" />;
      case 'interrupted':
        return <StatusBadge tone="warning" label="Interrupted" icon="warning" />;
    }
  };

  const isBusy = busyAction !== null;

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
          {runStatusBadge()}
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
              const stroke = edgeStroke(edge.state);
              const isDashed =
                edge.state === 'idle' ||
                edge.state === 'severed' ||
                edge.historicalWhenFrozen;
              const isAnimating =
                edge.handoff !== null && edge.handoff.id === animatingHandoffId;

              return (
                <g key={edge.id}>
                  <path
                    d={pathD}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={edge.state === 'verified' || edge.state === 'rejected' ? 1.8 : 1.25}
                    strokeDasharray={isDashed ? '5 5' : undefined}
                    markerEnd={markerFor(edge.state)}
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
                  {edge.state === 'verified' && (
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
                  {edge.state === 'rejected' && (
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
        <div className="topology-stages">
          <div className="topology-column">
            <div className="stage-caption">1 · Steward</div>
            {topology.stewards.map((t) => (
              <AgentNode
                key={t.agent.id}
                telemetry={t}
                isInspected={inspectedAgentId === t.agent.id}
                isBusy={isBusy}
                isPendingFreeze={busyAction === `freeze-${t.agent.id}`}
                nodeRef={registerNodeRef(t.agent.id)}
                onInspect={onInspectAgent}
                onToggleFreeze={onToggleFreeze}
              />
            ))}
          </div>

          <div className="topology-column">
            <div className="stage-caption">
              2 · Eligible Analysts <ChevronRight size={11} aria-hidden="true" style={{ verticalAlign: 'middle' }} /> Runtime Choice
            </div>
            {topology.analysts.map((t) => (
              <AgentNode
                key={t.agent.id}
                telemetry={t}
                isInspected={inspectedAgentId === t.agent.id}
                isBusy={isBusy}
                isPendingFreeze={busyAction === `freeze-${t.agent.id}`}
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
                isBusy={isBusy}
                isPendingFreeze={busyAction === `freeze-${t.agent.id}`}
                nodeRef={registerNodeRef(t.agent.id)}
                onInspect={onInspectAgent}
                onToggleFreeze={onToggleFreeze}
              />
            ))}
          </div>
        </div>

        {/* Bottom contextual lane: Sandbox Attackers */}
        <div className="attacker-lane">
          <div className="attacker-lane-head">
            <div className="panel-title-wrap">
              <ShieldAlert size={14} aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
              <span className="stage-caption" style={{ margin: 0 }}>
                Sandbox Attack Identities ({topology.attackers.length})
              </span>
            </div>
            <span className="subtle-text">
              Isolated test accounts · Inactive in normal verified reports
            </span>
          </div>

          <div className="attacker-grid">
            {topology.attackers.map((t) => (
              <AgentNode
                key={t.agent.id}
                telemetry={t}
                isInspected={inspectedAgentId === t.agent.id}
                isBusy={isBusy}
                isPendingFreeze={busyAction === `freeze-${t.agent.id}`}
                nodeRef={registerNodeRef(t.agent.id)}
                onInspect={onInspectAgent}
                onToggleFreeze={onToggleFreeze}
              />
            ))}
          </div>
        </div>
      </div>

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
      </div>
    </section>
  );
}
