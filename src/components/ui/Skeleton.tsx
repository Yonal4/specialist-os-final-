import { GlassCard } from './GlassCard';

interface SkeletonCardProps {
  lines?: number;
}

export function SkeletonCard({ lines = 3 }: SkeletonCardProps) {
  const widths = ['100%', '72%', '86%', '64%'];

  return (
    <GlassCard>
      {Array.from({ length: lines }).map((_, idx) => (
        <div
          key={idx}
          className="sk"
          style={{ width: widths[idx % widths.length] }}
        />
      ))}
    </GlassCard>
  );
}
