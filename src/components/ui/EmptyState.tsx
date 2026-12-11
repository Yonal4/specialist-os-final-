import React from 'react';
import { Button } from './Button';
import { GlassCard } from './GlassCard';

interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  headingAs?: 'h1' | 'h2';
}

export function EmptyState({
  icon,
  title,
  description,
  actionLabel,
  onAction,
  headingAs = 'h2',
}: EmptyStateProps) {
  const HeadingTag = headingAs;
  return (
    <GlassCard variant="empty">
      {icon && (
        <div
          style={{
            width: 44,
            height: 44,
            borderRadius: 14,
            background: 'rgba(112, 71, 245, 0.1)',
            color: 'var(--p)',
            display: 'grid',
            placeItems: 'center',
            margin: '0 auto 14px',
          }}
        >
          {icon}
        </div>
      )}
      <HeadingTag className="sos-h2" style={{ color: 'var(--t)' }}>
        {title}
      </HeadingTag>
      <p className="sub" style={{ margin: '6px auto 0', maxWidth: 380 }}>
        {description}
      </p>
      {actionLabel && onAction && (
        <div style={{ marginTop: 16 }}>
          <Button onClick={onAction}>{actionLabel}</Button>
        </div>
      )}
    </GlassCard>
  );
}
