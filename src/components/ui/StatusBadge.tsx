import { TagStatus } from '../../types';

interface StatusTagProps {
  status: TagStatus;
  label: string;
}

export function StatusTag({ status, label }: StatusTagProps) {
  return <span className={`tag ${status}`}>{label}</span>;
}

interface StatusPillProps {
  label: string;
}

export function StatusPill({ label }: StatusPillProps) {
  return <span className="pill">{label}</span>;
}
