import React, { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';

interface WorkspaceSkeletonProps {
  error: string | null;
  onRetry: () => void;
}

export function WorkspaceSkeleton({ error, onRetry }: WorkspaceSkeletonProps) {
  const [slowWake, setSlowWake] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setSlowWake(true), 4000);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div aria-busy={!error} aria-live="polite">
      <header className="global-header">
        <div className="global-header-inner">
          <div className="header-brand">
            <span className="brand-wordmark">TrustMesh</span>
            <span className="header-slash" aria-hidden="true">/</span>
            <span className="header-context">Network</span>
          </div>
          <div className="skeleton-block" style={{ inlineSize: '180px', blockSize: '22px' }} />
        </div>
      </header>

      <div className="workspace-title-bar">
        <div className="title-stack">
          <span className="eyebrow-label">Agent Network</span>
          <h1>Can three agents produce a report you can trust?</h1>
        </div>
      </div>

      <div className="action-bar-sticky">
        <div className="action-bar-inner">
          <div className="action-group">
            <div className="skeleton-block" style={{ inlineSize: '165px', blockSize: '36px' }} />
            <div className="skeleton-block" style={{ inlineSize: '130px', blockSize: '36px' }} />
            <div className="skeleton-block" style={{ inlineSize: '120px', blockSize: '36px' }} />
            <div className="skeleton-block" style={{ inlineSize: '100px', blockSize: '36px' }} />
          </div>
        </div>
      </div>

      <main className="mission-grid">
        <div className="mission-main">
          <section className="panel">
            <div className="panel-head">
              <h2>Connecting to your isolated workspace…</h2>
            </div>
            {error ? (
              <div className="banner-error" role="alert">
                <span>{error}</span>
                <button type="button" className="btn btn-sm" onClick={onRetry}>
                  <RotateCcw size={13} aria-hidden="true" />
                  <span>Retry</span>
                </button>
              </div>
            ) : (
              <>
                <p className="subtle-text" style={{ marginBlockStart: 0 }}>
                  {slowWake
                    ? 'The demo server may be waking up. Free-tier cold starts typically take 30–50 seconds.'
                    : 'Provisioning isolated PostgreSQL sandbox and per-agent Ed25519 keys…'}
                </p>
                <div className="topology-stages" style={{ marginBlockStart: '12px' }}>
                  <div className="skeleton-block" style={{ blockSize: '112px' }} />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div className="skeleton-block" style={{ blockSize: '104px' }} />
                    <div className="skeleton-block" style={{ blockSize: '104px' }} />
                  </div>
                  <div className="skeleton-block" style={{ blockSize: '112px' }} />
                </div>
              </>
            )}
          </section>
        </div>

        <aside className="mission-rail">
          <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            <div className="skeleton-block" style={{ inlineSize: '120px', blockSize: '20px' }} />
            <div className="skeleton-block" style={{ blockSize: '58px' }} />
            <div className="skeleton-block" style={{ blockSize: '58px' }} />
            <div className="skeleton-block" style={{ blockSize: '58px' }} />
          </div>
        </aside>
      </main>
    </div>
  );
}
