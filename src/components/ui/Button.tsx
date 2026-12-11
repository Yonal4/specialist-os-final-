import React from 'react';
import { Loader2 } from 'lucide-react';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'outline';
  size?: 'md' | 'sm';
  loading?: boolean;
  children: React.ReactNode;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  className = '',
  children,
  type = 'button',
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`btn ${variant === 'outline' ? 'o' : ''} ${size === 'sm' ? 'sm' : ''} ${className}`.trim()}
      {...rest}
    >
      {loading && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

interface IconButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean;
  hasBadge?: boolean;
  children: React.ReactNode;
}

export function IconButton({
  active = false,
  hasBadge = false,
  children,
  className = '',
  type = 'button',
  ...rest
}: IconButtonProps) {
  return (
    <button
      type={type}
      className={`ic ${active ? 'active' : ''} ${className}`.trim()}
      {...rest}
    >
      {children}
      {hasBadge && <span className="ic-badge" aria-hidden="true" />}
    </button>
  );
}
