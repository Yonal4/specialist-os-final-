import React from 'react';

interface GlassCardProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
  variant?: 'default' | 'promo' | 'empty';
}

export function GlassCard({
  children,
  variant = 'default',
  className = '',
  ...rest
}: GlassCardProps) {
  const variantClass =
    variant === 'promo' ? 'promo' : variant === 'empty' ? 'empty' : '';

  return (
    <div
      className={`glass card ${variantClass} ${className}`.trim()}
      {...rest}
    >
      {children}
    </div>
  );
}
