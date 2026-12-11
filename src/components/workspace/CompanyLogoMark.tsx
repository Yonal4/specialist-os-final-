import { useEffect, useState } from 'react';

interface CompanyLogoMarkProps {
  name: string;
  logoUrl?: string;
  brandColor?: string;
  brandSecondaryColor?: string;
  size?: number;
  radius?: number;
}

function getCompanyInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'CO';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function CompanyLogoMark({
  name,
  logoUrl,
  brandColor = '#7047F5',
  brandSecondaryColor = '#438BFF',
  size = 44,
  radius = 14,
}: CompanyLogoMarkProps) {
  const [imageError, setImageError] = useState(false);

  useEffect(() => {
    setImageError(false);
  }, [logoUrl]);

  const safeHttpsLogo =
    logoUrl && logoUrl.startsWith('https://') && !imageError ? logoUrl : '';

  if (safeHttpsLogo) {
    return (
      <div
        style={{
          width: size,
          height: size,
          borderRadius: radius,
          overflow: 'hidden',
          background: 'rgba(255, 255, 255, 0.9)',
          border: '1px solid var(--bd)',
          boxShadow: '0 4px 12px rgba(112, 71, 245, 0.12)',
          display: 'grid',
          placeItems: 'center',
          flexShrink: 0,
        }}
      >
        <img
          src={safeHttpsLogo}
          alt={`${name} logo`}
          loading="lazy"
          decoding="async"
          onError={() => setImageError(true)}
          style={{
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            display: 'block',
          }}
        />
      </div>
    );
  }

  return (
    <div
      aria-hidden="true"
      style={{
        width: size,
        height: size,
        borderRadius: radius,
        background: `linear-gradient(135deg, ${brandColor}, ${brandSecondaryColor})`,
        color: '#fff',
        display: 'grid',
        placeItems: 'center',
        fontWeight: 800,
        fontSize: Math.max(11, Math.round(size * 0.36)),
        letterSpacing: '-0.02em',
        boxShadow: '0 6px 14px rgba(112, 71, 245, 0.22)',
        flexShrink: 0,
      }}
    >
      {getCompanyInitials(name)}
    </div>
  );
}
