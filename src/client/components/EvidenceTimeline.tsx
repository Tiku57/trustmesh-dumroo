import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  CircleStop,
  Clock,
  Database,
  GitCompareArrows,
  LockKeyhole,
  Play,
  Radio,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
  Snowflake,
} from 'lucide-react';
import type { AgentProfile, EvidenceEvent } from '../../shared/types.js';
import {
  matchesAuditFilter,
  presentEvidenceEvent,
  type AuditFilter,
  type EventIconKey,
  type EventTone,
} from '../lib/eventPresentation.js';
import { StatusBadge } from './StatusBadge.js';

interface EvidenceTimelineProps {
  events: EvidenceEvent[];
  agents: AgentProfile[];
  highlightedEventId: number | null;
  streamStatus: 'connected' | 'reconnecting' | 'error';
  streamError: string | null;
}

const FILTERS: Array<{ id: AuditFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'handoffs', label: 'Handoffs' },
  { id: 'trust', label: 'Trust' },
  { id: 'security', label: 'Security' },
];

function toneColor(tone: EventTone): string {
  switch (tone) {
    case 'verified':
      return 'var(--verified)';
    case 'danger':
      return 'var(--danger)';
    case 'warning':
      return 'var(--warning)';
    default:
      return 'var(--text-muted)';
  }
}

function EventIcon({ iconKey, tone }: { iconKey: EventIconKey; tone: EventTone }) {
  const props = {
    size: 14,
    'aria-hidden': true as const,
    style: { color: toneColor(tone), flexShrink: 0 },
  };
  switch (iconKey) {
    case 'shield-check':
      return <ShieldCheck {...props} />;
    case 'shield-x':
      return <ShieldX {...props} />;
    case 'shield-alert':
      return <ShieldAlert {...props} />;
    case 'check':
      return <CheckCircle2 {...props} />;
    case 'trending-up':
      return <ArrowUpRight {...props} />;
    case 'trending-down':
      return <ArrowDownRight {...props} />;
    case 'snowflake':
      return <Snowflake {...props} />;
    case 'lock':
      return <LockKeyhole {...props} />;
    case 'play':
      return <Play {...props} />;
    case 'stop':
      return <CircleStop {...props} />;
    case 'pause':
      return <Clock {...props} />;
    case 'database':
      return <Database {...props} />;
    case 'git-compare':
      return <GitCompareArrows {...props} />;
    default:
      return <Activity {...props} />;
  }
}

export function EvidenceTimeline({
  events,
  agents,
  highlightedEventId,
  streamStatus,
  streamError,
}: EvidenceTimelineProps) {
  const [filter, setFilter] = useState<AuditFilter>('all');
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const [unseenCount, setUnseenCount] = useState(0);

  const listRef = useRef<HTMLOListElement | null>(null);
  const itemRefs = useRef<Map<number, HTMLLIElement>>(new Map());
  const prevLenRef = useRef(events.length);

  const agentsByHandle = useMemo(
    () => new Map(agents.map((a) => [a.handle, a])),
    [agents]
  );

  // When Jump to event is triggered, make sure filter includes it, expand it, and scroll into view
  useEffect(() => {
    if (highlightedEventId === null) return;
    setFilter('all');
    setExpandedIds((prev) => {
      const next = new Set(prev);
      next.add(highlightedEventId);
      return next;
    });
    const timer = window.setTimeout(() => {
      const node = itemRefs.current.get(highlightedEventId);
      if (node) {
        node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }, 30);
    return () => window.clearTimeout(timer);
  }, [highlightedEventId]);

  // Notice new events arriving while scrolled down without hijacking scroll position
  useEffect(() => {
    const added = events.length - prevLenRef.current;
    prevLenRef.current = events.length;
    if (added > 0 && listRef.current && listRef.current.scrollTop > 40) {
      setUnseenCount((c) => c + added);
    }
  }, [events.length]);

  const presented = useMemo(() => {
    return [...events]
      .reverse()
      .map((ev) => ({ raw: ev, view: presentEvidenceEvent(ev, agentsByHandle) }))
      .filter(({ view }) => matchesAuditFilter(view, filter));
  }, [events, agentsByHandle, filter]);

  const toggleExpand = (id: number) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleListScroll = () => {
    if (listRef.current && listRef.current.scrollTop <= 24 && unseenCount > 0) {
      setUnseenCount(0);
    }
  };

  return (
    <aside className="panel audit-panel" aria-labelledby="evidence-heading">
      <div className="panel-head" style={{ marginBlockEnd: 0 }}>
        <div className="panel-title-wrap">
          <Radio size={15} aria-hidden="true" style={{ color: 'var(--text-muted)' }} />
          <h2 id="evidence-heading">Audit feed</h2>
          <span className="tab-count">{events.length}</span>
        </div>

        <span className="stream-indicator">
          <span
            className={`status-dot ${
              streamStatus === 'connected'
                ? 'dot-verified'
                : streamStatus === 'reconnecting'
                  ? 'dot-warning'
                  : 'dot-danger'
            }`}
            aria-hidden="true"
          />
          <span>
            {streamStatus === 'connected'
              ? 'Live'
              : streamStatus === 'reconnecting'
                ? 'Reconnecting'
                : 'Disconnected'}
          </span>
        </span>
      </div>

      {streamError && (
        <div className="banner-error" role="alert">
          <span>{streamError}</span>
        </div>
      )}

      <div className="audit-filters" role="group" aria-label="Filter audit events">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            className="filter-btn"
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {unseenCount > 0 && (
        <button
          type="button"
          className="btn btn-xs btn-ghost"
          onClick={() => {
            listRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
            setUnseenCount(0);
          }}
        >
          {unseenCount} new event{unseenCount === 1 ? '' : 's'} — jump to top
        </button>
      )}

      <ol
        ref={listRef}
        className="audit-list"
        data-testid="evidence-timeline"
        onScroll={handleListScroll}
      >
        {presented.length === 0 ? (
          <li className="subtle-text" style={{ padding: '12px 4px' }}>
            No events match the selected filter.
          </li>
        ) : (
          presented.map(({ raw, view }) => {
            const isExpanded = expandedIds.has(raw.id);
            const isTargeted = highlightedEventId === raw.id;
            return (
              <li
                key={raw.id}
                ref={(el) => {
                  if (el) itemRefs.current.set(raw.id, el);
                  else itemRefs.current.delete(raw.id);
                }}
                id={`event-${raw.id}`}
                className={`audit-row${isTargeted ? ' is-targeted' : ''}${
                  view.tone === 'danger' ? ' tone-danger' : ''
                }`}
              >
                <button
                  type="button"
                  className="audit-row-trigger"
                  aria-expanded={isExpanded}
                  aria-label={`Toggle details for event #${raw.id}`}
                  onClick={() => toggleExpand(raw.id)}
                >
                  <div className="audit-row-top">
                    <span className="audit-title-wrap">
                      <EventIcon iconKey={view.iconKey} tone={view.tone} />
                      <span>{view.title}</span>
                    </span>
                    <time className="audit-time" dateTime={raw.createdAt}>
                      {view.timeLabel}
                    </time>
                  </div>

                  {view.actorLine && <div className="audit-actor">{view.actorLine}</div>}

                  <div className="audit-fact">
                    <span>{view.keyFact}</span>
                    {view.badgeText && <StatusBadge tone={view.tone} label={view.badgeText} />}
                  </div>
                </button>

                {isExpanded && (
                  <div className="audit-details">
                    <div>{raw.summary}</div>
                    <div className="subtle-text mono">
                      Event #{raw.id} · {raw.eventType}
                      {raw.runId ? ` · Run ${raw.runId.slice(0, 8)}` : ''}
                    </div>
                    {view.verifierReason && (
                      <div>
                        <strong>Verifier:</strong> {view.verifierReason}
                      </div>
                    )}
                    {view.digest && (
                      <div className="subtle-text mono" style={{ wordBreak: 'break-all' }}>
                        SHA-256: {view.digest}
                      </div>
                    )}
                    <details className="disclosure">
                      <summary>Raw JSON payload</summary>
                      <div className="disclosure-body">
                        <pre className="payload-pre">{JSON.stringify(raw.payload, null, 2)}</pre>
                      </div>
                    </details>
                  </div>
                )}
              </li>
            );
          })
        )}
      </ol>
    </aside>
  );
}
