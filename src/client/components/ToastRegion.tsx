import React from 'react';
import { CheckCircle2, Info, ShieldAlert, X } from 'lucide-react';

export interface ToastMessage {
  id: string;
  tone: 'verified' | 'danger' | 'neutral';
  text: string;
}

interface ToastRegionProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export function ToastRegion({ toasts, onDismiss }: ToastRegionProps) {
  if (toasts.length === 0) return null;

  return (
    <div className="toast-stack" role="status" aria-live="polite" aria-atomic="false">
      {toasts.map((t) => (
        <div key={t.id} className={`toast-item tone-${t.tone}`}>
          <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minInlineSize: 0 }}>
            {t.tone === 'verified' ? (
              <CheckCircle2 size={15} aria-hidden="true" style={{ color: 'var(--verified)', flexShrink: 0 }} />
            ) : t.tone === 'danger' ? (
              <ShieldAlert size={15} aria-hidden="true" style={{ color: 'var(--danger)', flexShrink: 0 }} />
            ) : (
              <Info size={15} aria-hidden="true" style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
            )}
            <span>{t.text}</span>
          </div>
          <button
            type="button"
            className="btn btn-xs btn-ghost"
            aria-label="Dismiss notification"
            onClick={() => onDismiss(t.id)}
          >
            <X size={12} aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>
  );
}
