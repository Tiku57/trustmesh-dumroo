import React, { useEffect, useRef } from 'react';
import type { EvidenceEvent } from '../../shared/types.js';

interface EvidenceTimelineProps {
  events: EvidenceEvent[];
  highlightedEventId: number | null;
  streamStatus: 'connected' | 'reconnecting' | 'error';
  streamError: string | null;
}

function eventStatusClass(eventType: string): string {
  if (
    eventType.includes('rejected') ||
    eventType.includes('error') ||
    eventType.includes('blocked')
  ) {
    return 'status-rejected';
  }
  if (eventType.includes('verified') || eventType.includes('accepted')) {
    return 'status-verified';
  }
  if (
    eventType.includes('stopped') ||
    eventType.includes('frozen') ||
    eventType.includes('paused') ||
    eventType.includes('interrupted')
  ) {
    return 'status-stopped';
  }
  return 'status-neutral';
}

export function EvidenceTimeline({
  events,
  highlightedEventId,
  streamStatus,
  streamError,
}: EvidenceTimelineProps) {
  const itemRefs = useRef<Map<number, HTMLLIElement>>(new Map());

  useEffect(() => {
    if (highlightedEventId === null) return;
    const node = itemRefs.current.get(highlightedEventId);
    if (node) {
      node.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [highlightedEventId]);

  const reversed = [...events].reverse();

  return (
    <aside className="panel evidence-panel" aria-labelledby="evidence-heading">
      <div className="panel-header">
        <h2 id="evidence-heading">Chronological evidence log</h2>
        <span
          className={`status-pill ${streamStatus === 'connected' ? 'status-verified' : streamStatus === 'reconnecting' ? 'status-stopped' : 'status-rejected'}`}
        >
          {streamStatus === 'connected'
            ? 'Live SSE'
            : streamStatus === 'reconnecting'
              ? 'Reconnecting'
              : 'Disconnected'}
        </span>
      </div>

      {streamError && (
        <div className="banner-error" role="alert" style={{ marginBlockEnd: '0.6rem' }}>
          {streamError}
        </div>
      )}

      <p className="control-hint" style={{ marginBlockStart: 0 }}>
        Showing {events.length} persisted event(s) (newest first, ordered by database ID).
      </p>

      <ol className="evidence-list" data-testid="evidence-timeline">
        {reversed.map((ev) => (
          <li
            key={ev.id}
            ref={(el) => {
              if (el) itemRefs.current.set(ev.id, el);
              else itemRefs.current.delete(ev.id);
            }}
            id={`event-${ev.id}`}
            className={`evidence-item${highlightedEventId === ev.id ? ' is-targeted' : ''}`}
          >
            <div className="evidence-item-head">
              <span className={`status-pill ${eventStatusClass(ev.eventType)}`}>
                #{ev.id} {ev.eventType}
              </span>
              <time dateTime={ev.createdAt}>
                {new Date(ev.createdAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                })}
              </time>
            </div>
            <div>{ev.summary}</div>
            {ev.actorHandle && (
              <div className="control-hint mono" style={{ marginBlockStart: '0.2rem' }}>
                Actor: {ev.actorHandle}
              </div>
            )}
          </li>
        ))}
      </ol>
    </aside>
  );
}
