export interface TrackedErrorRecord {
  id: string;
  timestamp: string;
  requestId: string;
  code: string;
  statusCode: number;
  method?: string;
  path?: string;
  message: string;
}

interface RouteStat {
  requests: number;
  errors5xx: number;
  errors4xx: number;
  totalDurationMs: number;
}

class MonitoringService {
  private readonly startedAt = new Date().toISOString();
  private totalRequests = 0;
  private status2xx = 0;
  private status3xx = 0;
  private status4xx = 0;
  private status5xx = 0;
  private rateLimited429 = 0;
  private unhandledExceptions = 0;
  private latenciesMs: number[] = [];
  private routeModules = new Map<string, RouteStat>();
  private recentErrors: TrackedErrorRecord[] = [];
  private readonly maxLatencies = 500;
  private readonly maxRecentErrors = 100;

  private normalizeModule(path: string): string {
    const clean = path.split('?')[0] || '/';
    if (clean.startsWith('/api/v1/')) {
      const segment = clean.slice('/api/v1/'.length).split('/')[0] || 'root';
      return `/api/v1/${segment}`;
    }
    if (clean.startsWith('/api/')) {
      const segment = clean.slice('/api/'.length).split('/')[0] || 'root';
      return `/api/${segment}`;
    }
    return 'other';
  }

  recordHttpRequest(input: {
    path: string;
    statusCode: number;
    durationMs: number;
  }): void {
    this.totalRequests += 1;
    const { statusCode, durationMs } = input;

    if (statusCode >= 200 && statusCode < 300) this.status2xx += 1;
    else if (statusCode >= 300 && statusCode < 400) this.status3xx += 1;
    else if (statusCode >= 400 && statusCode < 500) this.status4xx += 1;
    else if (statusCode >= 500) this.status5xx += 1;

    if (statusCode === 429) {
      this.rateLimited429 += 1;
    }

    this.latenciesMs.push(durationMs);
    if (this.latenciesMs.length > this.maxLatencies) {
      this.latenciesMs.shift();
    }

    const mod = this.normalizeModule(input.path);
    const stat = this.routeModules.get(mod) || {
      requests: 0,
      errors5xx: 0,
      errors4xx: 0,
      totalDurationMs: 0,
    };
    stat.requests += 1;
    stat.totalDurationMs += durationMs;
    if (statusCode >= 500) stat.errors5xx += 1;
    else if (statusCode >= 400) stat.errors4xx += 1;
    this.routeModules.set(mod, stat);
  }

  recordError(input: {
    requestId: string;
    code: string;
    statusCode: number;
    method?: string;
    path?: string;
    message: string;
    isUnhandled?: boolean;
  }): void {
    if (input.isUnhandled) {
      this.unhandledExceptions += 1;
    }
    this.recentErrors.unshift({
      id: `err_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      timestamp: new Date().toISOString(),
      requestId: input.requestId,
      code: input.code,
      statusCode: input.statusCode,
      method: input.method,
      path: input.path,
      message: input.message.slice(0, 320),
    });
    if (this.recentErrors.length > this.maxRecentErrors) {
      this.recentErrors.length = this.maxRecentErrors;
    }
  }

  getSnapshot() {
    const sortedLatencies = [...this.latenciesMs].sort((a, b) => a - b);
    const avgLatencyMs =
      sortedLatencies.length > 0
        ? Number(
            (
              sortedLatencies.reduce((acc, v) => acc + v, 0) /
              sortedLatencies.length
            ).toFixed(2)
          )
        : 0;
    const p95Index =
      sortedLatencies.length > 0
        ? Math.min(
            sortedLatencies.length - 1,
            Math.floor(sortedLatencies.length * 0.95)
          )
        : 0;
    const p95LatencyMs =
      sortedLatencies.length > 0 ? sortedLatencies[p95Index] : 0;

    const mem = process.memoryUsage();

    return {
      startedAt: this.startedAt,
      uptimeSeconds: Math.round(process.uptime()),
      http: {
        totalRequests: this.totalRequests,
        status2xx: this.status2xx,
        status3xx: this.status3xx,
        status4xx: this.status4xx,
        status5xx: this.status5xx,
        rateLimited429: this.rateLimited429,
        avgLatencyMs,
        p95LatencyMs,
      },
      errors: {
        unhandledExceptions: this.unhandledExceptions,
        recentErrors: this.recentErrors.slice(0, 25),
      },
      memory: {
        rssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
        heapUsedMb: Number((mem.heapUsed / (1024 * 1024)).toFixed(1)),
        heapTotalMb: Number((mem.heapTotal / (1024 * 1024)).toFixed(1)),
      },
      modules: Array.from(this.routeModules.entries())
        .map(([module, stat]) => ({
          module,
          requests: stat.requests,
          errors4xx: stat.errors4xx,
          errors5xx: stat.errors5xx,
          avgDurationMs: Number((stat.totalDurationMs / stat.requests).toFixed(2)),
        }))
        .sort((a, b) => b.requests - a.requests),
    };
  }

  resetForTesting(): void {
    this.totalRequests = 0;
    this.status2xx = 0;
    this.status3xx = 0;
    this.status4xx = 0;
    this.status5xx = 0;
    this.rateLimited429 = 0;
    this.unhandledExceptions = 0;
    this.latenciesMs = [];
    this.routeModules.clear();
    this.recentErrors = [];
  }
}

export const monitoringService = new MonitoringService();
