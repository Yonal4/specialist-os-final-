interface ProgressBarProps {
  percent: number;
}

export function ProgressBar({ percent }: ProgressBarProps) {
  return (
    <div className="bar" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
    </div>
  );
}

export interface StepItem {
  label: string;
  state: 'done' | 'active' | 'pending';
}

interface StepTrackerProps {
  steps: StepItem[];
}

export function StepTracker({ steps }: StepTrackerProps) {
  return (
    <div className="steps">
      {steps.map((step) => {
        const stateClass =
          step.state === 'done' ? 'd' : step.state === 'active' ? 'a' : '';
        return (
          <div key={step.label} className={`st ${stateClass}`.trim()}>
            <b />
            {step.label}
          </div>
        );
      })}
    </div>
  );
}
