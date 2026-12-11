import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);

const EPHEMERAL_FALLBACK_SIGNING_KEY = crypto.randomBytes(32).toString('hex');
let cachedPersistedDevSigningKey: string | null = null;

function getOrCreatePersistedDevSigningKey(): string {
  if (cachedPersistedDevSigningKey) {
    return cachedPersistedDevSigningKey;
  }
  if (process.env.NODE_ENV === 'test') {
    return EPHEMERAL_FALLBACK_SIGNING_KEY;
  }
  const secretPath = path.resolve(process.cwd(), '.data', '.session-secret');
  try {
    if (fs.existsSync(secretPath)) {
      const existing = fs.readFileSync(secretPath, 'utf8').trim();
      if (existing.length >= 32) {
        cachedPersistedDevSigningKey = existing;
        return existing;
      }
    }
    fs.mkdirSync(path.dirname(secretPath), { recursive: true });
    fs.writeFileSync(secretPath, EPHEMERAL_FALLBACK_SIGNING_KEY, {
      encoding: 'utf8',
      mode: 0o600,
    });
    cachedPersistedDevSigningKey = EPHEMERAL_FALLBACK_SIGNING_KEY;
    return EPHEMERAL_FALLBACK_SIGNING_KEY;
  } catch {
    return EPHEMERAL_FALLBACK_SIGNING_KEY;
  }
}

function getSessionSigningSecret(): string {
  const configured = process.env.SESSION_SECRET?.trim();
  return configured && configured.length >= 16
    ? configured
    : getOrCreatePersistedDevSigningKey();
}

export async function hashSecret(plainText: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(plainText, salt, 64)) as Buffer;
  return `${salt}:${derived.toString('hex')}`;
}

export async function verifySecret(plainText: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;

  const expected = Buffer.from(keyHex, 'hex');
  const derived = (await scryptAsync(plainText, salt, 64)) as Buffer;
  if (expected.length !== derived.length) return false;
  return crypto.timingSafeEqual(expected, derived);
}

export function generateSecureToken(byteLength = 32): string {
  return crypto.randomBytes(byteLength).toString('hex');
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function signSessionCookieValue(rawToken: string): string {
  const signature = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(rawToken)
    .digest('hex');
  return `${rawToken}.${signature}`;
}

export function verifySignedSessionCookieValue(cookieValue: string): string | null {
  const dotIdx = cookieValue.lastIndexOf('.');
  if (dotIdx <= 0) return null;

  const rawToken = cookieValue.slice(0, dotIdx);
  const providedSig = cookieValue.slice(dotIdx + 1);
  if (!rawToken || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(rawToken)
    .digest('hex');

  const providedBuf = Buffer.from(providedSig, 'hex');
  const expectedBuf = Buffer.from(expectedSig, 'hex');
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  return rawToken;
}

export function isStrongProductionSecret(secret?: string): boolean {
  if (!secret) return false;
  const trimmed = secret.trim();
  if (trimmed.length < 32) return false;
  const lowered = trimmed.toLowerCase();
  if (
    lowered.includes('changeme') ||
    lowered.includes('example') ||
    lowered.includes('my_gemini_api_key') ||
    lowered === 'secret' ||
    /^(.)\1+$/.test(trimmed)
  ) {
    return false;
  }
  return true;
}

function getIntegrationEncryptionKey(): Buffer {
  const configured =
    process.env.INTEGRATIONS_ENCRYPTION_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    getOrCreatePersistedDevSigningKey();
  return crypto.createHash('sha256').update(configured).digest();
}

export function encryptCredentialPayload(payload: unknown): string {
  const key = getIntegrationEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptCredentialPayload<T = Record<string, unknown>>(
  ciphertext: string
): T | null {
  if (!ciphertext) return null;
  const parts = ciphertext.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;

  const [, ivHex, tagHex, dataHex] = parts;
  if (!ivHex || !tagHex || !dataHex) return null;

  try {
    const key = getIntegrationEncryptionKey();
    const iv = Buffer.from(ivHex, 'hex');
    const authTag = Buffer.from(tagHex, 'hex');
    const encrypted = Buffer.from(dataHex, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return JSON.parse(decrypted.toString('utf8')) as T;
  } catch {
    return null;
  }
}

export function signJsonState<T extends object>(payload: T): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifySignedJsonState<T = Record<string, unknown>>(state: string): T | null {
  const dotIdx = state.lastIndexOf('.');
  if (dotIdx <= 0) return null;
  const encoded = state.slice(0, dotIdx);
  const providedSig = state.slice(dotIdx + 1);
  if (!encoded || !providedSig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSessionSigningSecret())
    .update(encoded)
    .digest('base64url');

  const providedBuf = Buffer.from(providedSig);
  const expectedBuf = Buffer.from(expectedSig);
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  try {
    const raw = Buffer.from(encoded, 'base64url').toString('utf8');
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

