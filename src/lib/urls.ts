export function safeExternalHttpUrl(
  rawUrl: string | null | undefined,
  options: { allowHttpLocalhost?: boolean } = {}
): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
    if (
      options.allowHttpLocalhost &&
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')
    ) {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function isTrustedOAuthPopupOrigin(
  eventOrigin: string | undefined,
  currentWindowOrigin: string,
  configuredApiBaseUrl?: string
): boolean {
  if (!eventOrigin || !currentWindowOrigin) return false;
  if (eventOrigin === currentWindowOrigin) return true;

  if (configuredApiBaseUrl) {
    try {
      const apiOrigin = new URL(configuredApiBaseUrl).origin;
      if (eventOrigin === apiOrigin) return true;
    } catch {
      // Ignore malformed API URL
    }
  }

  return false;
}
