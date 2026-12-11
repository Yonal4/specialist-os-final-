import React from 'react';

interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string;
  leftIcon?: React.ReactNode;
  rightElement?: React.ReactNode;
}

export function Input({
  label,
  hint,
  error,
  leftIcon,
  rightElement,
  id,
  className = '',
  ...rest
}: InputProps) {
  const inputId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined);

  return (
    <div className={`sos-field ${className}`.trim()}>
      {label && (
        <label className="sos-label" htmlFor={inputId}>
          {label}
        </label>
      )}
      <div className="sos-input-wrap">
        {leftIcon && (
          <span style={{ color: 'var(--t2)', display: 'grid', placeItems: 'center' }}>
            {leftIcon}
          </span>
        )}
        <input id={inputId} {...rest} />
        {rightElement && (
          <span style={{ display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>
            {rightElement}
          </span>
        )}
      </div>
      {error ? (
        <span className="sos-field-error">{error}</span>
      ) : (
        hint && <span className="sos-field-hint">{hint}</span>
      )}
    </div>
  );
}
