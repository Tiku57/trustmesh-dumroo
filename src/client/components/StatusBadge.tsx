import React from 'react';
import {
  Activity,
  CheckCircle2,
  Clock,
  LockKeyhole,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
} from 'lucide-react';

export type BadgeTone = 'verified' | 'warning' | 'danger' | 'neutral';

export interface StatusBadgeProps {
  tone: BadgeTone;
  label: string;
  icon?: 'verified' | 'check' | 'warning' | 'danger' | 'blocked' | 'frozen' | 'activity' | 'none';
  className?: string;
}

export function StatusBadge({ tone, label, icon = 'none', className }: StatusBadgeProps) {
  const renderIcon = () => {
    const props = { size: 12, 'aria-hidden': true as const };
    switch (icon) {
      case 'verified':
        return <ShieldCheck {...props} />;
      case 'check':
        return <CheckCircle2 {...props} />;
      case 'warning':
        return <Clock {...props} />;
      case 'danger':
        return <ShieldAlert {...props} />;
      case 'blocked':
        return <ShieldX {...props} />;
      case 'frozen':
        return <LockKeyhole {...props} />;
      case 'activity':
        return <Activity {...props} />;
      default:
        return null;
    }
  };

  return (
    <span className={`badge badge-${tone}${className ? ` ${className}` : ''}`}>
      {renderIcon()}
      <span>{label}</span>
    </span>
  );
}
