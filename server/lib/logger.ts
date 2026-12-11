import { env } from '../config/env.ts';

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const SENSITIVE_KEY_PATTERN =
  /(password|passwd|secret|token|apikey|api_key|authorization|cookie|signature|credential|private_?key|encryption_?key|session_?id|bearer)/i;
const TELEMETRY_TOKEN_COUNTER_KEY =
  /^(?:total|prompt|completion|input|output|cached|billing)?_?tokens?(?:_?count|_?used|_?limit)?$/i;

export function sanitizeLogString(input: string): string {
  return input
    .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, '$1[REDACTED]')
    .replace(
      /([?&](?:token|code|key|apikey|api_key|secret|access_token|refresh_token|id_token|signature|state)=)[^&\s#]+/gi,
      '$1[REDACTED]'
    );
}

export function sanitizeLogUrl(url: string): string {
  return sanitizeLogString(url);
}

export function redactSensitive(value: unknown): unknown {
  if (typeof value === 'string') {
    return sanitizeLogString(value);
  }
  if (Array.isArray(value)) {
    return value.map(redactSensitive);
  }
  if (value && typeof value === 'object') {
    const output: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (
        SENSITIVE_KEY_PATTERN.test(key) &&
        !TELEMETRY_TOKEN_COUNTER_KEY.test(key)
      ) {
        output[key] = '[REDACTED]';
      } else {
        output[key] = redactSensitive(val);
      }
    }
    return output;
  }
  return value;
}

function shouldLog(level: LogLevel): boolean {
  return LEVEL_PRIORITY[level] >= LEVEL_PRIORITY[env.LOG_LEVEL];
}

function emit(level: LogLevel, message: string, context?: Record<string, unknown>) {
  if (!shouldLog(level)) return;

  const entry = {
    timestamp: new Date().toISOString(),
    level,
    service: 'specialist-os-api',
    message,
    ...(context ? (redactSensitive(context) as Record<string, unknown>) : {}),
  };

  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export const logger = {
  debug: (message: string, context?: Record<string, unknown>) => emit('debug', message, context),
  info: (message: string, context?: Record<string, unknown>) => emit('info', message, context),
  warn: (message: string, context?: Record<string, unknown>) => emit('warn', message, context),
  error: (message: string, context?: Record<string, unknown>) => emit('error', message, context),
};
