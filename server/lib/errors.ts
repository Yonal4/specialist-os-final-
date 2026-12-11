export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;
  public readonly isOperational: boolean;

  constructor(
    message: string,
    statusCode = 500,
    code = 'INTERNAL_ERROR',
    details?: unknown,
    isOperational = true
  ) {
    super(message);
    this.name = this.constructor.name;
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = isOperational;
  }
}

export class ValidationError extends AppError {
  constructor(message = 'Request validation failed', details?: unknown) {
    super(message, 400, 'VALIDATION_ERROR', details);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = 'Authentication is required') {
    super(message, 401, 'UNAUTHORIZED');
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'You do not have permission to perform this action') {
    super(message, 403, 'FORBIDDEN');
  }
}

export class TenantIsolationError extends AppError {
  constructor(message = 'Cross-organization access is forbidden') {
    super(message, 403, 'TENANT_ISOLATION_VIOLATION');
  }
}

export class NotFoundError extends AppError {
  constructor(message = 'Requested resource was not found') {
    super(message, 404, 'NOT_FOUND');
  }
}

export class ConflictError extends AppError {
  constructor(message = 'Resource conflict') {
    super(message, 409, 'CONFLICT');
  }
}

export class QuotaExceededError extends AppError {
  constructor(
    message = 'Organization monthly usage limit exceeded',
    details?: unknown
  ) {
    super(message, 402, 'USAGE_LIMIT_EXCEEDED', details);
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(
    message = 'Payment provider is not configured on the server',
    code = 'PROVIDER_NOT_CONFIGURED',
    details?: unknown
  ) {
    super(message, 503, code, details);
  }
}
