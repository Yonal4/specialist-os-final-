interface AvatarProps {
  initials: string;
  label?: string;
}

export function Avatar({ initials, label }: AvatarProps) {
  return (
    <div className="av" aria-label={label || initials}>
      {initials}
    </div>
  );
}
