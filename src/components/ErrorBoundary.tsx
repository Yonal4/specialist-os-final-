import React from 'react';
import { Button, GlassCard } from './ui';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || 'An unexpected error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: '100vh',
            display: 'grid',
            placeItems: 'center',
            padding: 24,
            width: '100%',
          }}
        >
          <GlassCard variant="empty" style={{ maxWidth: 460, width: '100%' }}>
            <h2 className="sos-h2" style={{ color: 'var(--t)' }}>
              Something went wrong
            </h2>
            <p className="sub" style={{ margin: '8px 0 16px' }}>
              {this.state.message}
            </p>
            <Button onClick={() => window.location.reload()}>
              Reload application
            </Button>
          </GlassCard>
        </div>
      );
    }

    return this.props.children;
  }
}
