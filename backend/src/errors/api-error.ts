// Centralized error handling system
import type { FastifyReply, FastifyRequest } from 'fastify';

export const ErrorCode = {
  // Client Errors (4xx)
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  DUPLICATE_VALUE: 'DUPLICATE_VALUE',
  NOT_FOUND: 'NOT_FOUND',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  CONFLICT: 'CONFLICT',

  // Server Errors (5xx)
  INTERNAL_SERVER_ERROR: 'INTERNAL_SERVER_ERROR',
  DATABASE_ERROR: 'DATABASE_ERROR',
  EXTERNAL_SERVICE_ERROR: 'EXTERNAL_SERVICE_ERROR',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly details?: any;
  readonly cause?: Error;

  constructor(
    readonly statusCode: number,
    message: string,
    code?: ErrorCode,
    details?: any,
    cause?: Error,
  ) {
    super(message);
    this.name = 'ApiError';
    this.code = code || this.getDefaultErrorCode(statusCode);
    this.details = details;
    this.cause = cause;
  }

  private getDefaultErrorCode(statusCode: number): ErrorCode {
    switch (statusCode) {
      case 400:
        return ErrorCode.VALIDATION_ERROR;
      case 401:
        return ErrorCode.UNAUTHORIZED;
      case 403:
        return ErrorCode.FORBIDDEN;
      case 404:
        return ErrorCode.NOT_FOUND;
      case 409:
        return ErrorCode.CONFLICT;
      default:
        return ErrorCode.INTERNAL_SERVER_ERROR;
    }
  }

  static badRequest(message: string, details?: any): ApiError {
    return new ApiError(400, message, ErrorCode.VALIDATION_ERROR, details);
  }

  static notFound(resource: string, id?: string): ApiError {
    return new ApiError(
      404,
      `${resource}${id ? ` with id ${id}` : ''} not found`,
      ErrorCode.NOT_FOUND,
    );
  }

  static conflict(message: string, details?: any): ApiError {
    return new ApiError(409, message, ErrorCode.CONFLICT, details);
  }

  static duplicate(field: string, value: string): ApiError {
    return new ApiError(409, `${field} '${value}' already exists`, ErrorCode.DUPLICATE_VALUE);
  }

  static internal(message: string, cause?: Error): ApiError {
    return new ApiError(500, message, ErrorCode.INTERNAL_SERVER_ERROR, undefined, cause);
  }

  static database(operation: string, cause?: Error): ApiError {
    return new ApiError(
      500,
      `Database operation failed: ${operation}`,
      ErrorCode.DATABASE_ERROR,
      undefined,
      cause,
    );
  }
}

export function handleDatabaseError(error: any, operation: string): ApiError {
  // Unwrap Drizzle errors to get the actual PostgreSQL error
  const actualError = error?.cause || error;

  // Log the full error for debugging
  console.error('Database error details:', {
    code: actualError?.code,
    message: actualError?.message,
    detail: actualError?.detail,
    constraint: actualError?.constraint,
    table: actualError?.table,
    column: actualError?.column,
  });

  // PostgreSQL error codes
  const errorCode = actualError?.code || actualError?.errno;

  switch (errorCode) {
    case '23505': {
      // Unique constraint violation
      // Try multiple patterns to extract field and value
      let field = 'field';
      let value = 'value';

      // Pattern 1: Check detail field (most reliable)
      if (actualError.detail) {
        const match = actualError.detail.match(/Key \(([^)]+)\)=\(([^)]+)\)/);
        if (match) {
          field = match[1].replace(/_/g, ' '); // Convert snake_case to readable
          value = match[2];
          return ApiError.duplicate(field, value);
        }
      }

      // Pattern 2: Check error message
      const match1 = actualError.message?.match(/Key \(([^)]+)\)=\(([^)]+)\)/);
      if (match1) {
        field = match1[1].replace(/_/g, ' ');
        value = match1[2];
        return ApiError.duplicate(field, value);
      }

      // Pattern 3: Check constraint name
      if (actualError.constraint) {
        field = actualError.constraint.replace(/_unique$/, '').replace(/_/g, ' ');
      }

      return new ApiError(
        409,
        `Duplicate value: ${field} already exists`,
        ErrorCode.DUPLICATE_VALUE
      );
    }

    case '23503': // Foreign key violation
      return new ApiError(400, 'Referenced resource not found', ErrorCode.VALIDATION_ERROR);

    case '42703': // Undefined column
      return new ApiError(400, 'Invalid field in request', ErrorCode.VALIDATION_ERROR);

    default:
      console.error('Unhandled database error:', actualError);
      return ApiError.database(operation, actualError);
  }
}

export function createErrorHandler(): (
  error: any,
  request: FastifyRequest,
  reply: FastifyReply,
) => void {
  return (error: any, request: FastifyRequest, reply: FastifyReply) => {
    const correlationId = request.context?.correlationId || 'unknown';

    // Handle schema validation errors
    if (error.validation) {
      console.error('Schema validation error:', {
        validation: error.validation,
        statusCode: error.statusCode,
        validationContext: error.validationContext,
      });

      const response = {
        statusCode: 400,
        errorCode: 'VALIDATION_ERROR',
        message: 'Request validation failed',
        correlationId,
        details: error.validation,
      };

      return reply.code(400).send(response);
    }

    // Handle our custom ApiError
    if (error instanceof ApiError) {
      const response = {
        statusCode: error.statusCode,
        errorCode: error.code,
        message: error.message,
        correlationId,
        ...(error.details && { details: error.details }),
      };

      // Log error with context
      request.log.error(
        {
          correlationId,
          errorCode: error.code,
          statusCode: error.statusCode,
          operation: request.context?.operation,
          userId: request.context?.userId,
          cause: error.cause?.message,
        },
        error.message,
      );

      return reply.code(error.statusCode).send(response);
    }

    // Handle validation errors (already in place)
    if (error.validation) {
      // Convert to ApiError for consistency
      const apiError = ApiError.badRequest('Validation failed', error.validation);
      return createErrorHandler()(apiError, request, reply);
    }

    // Handle unexpected errors
    const apiError = ApiError.internal('An unexpected error occurred', error);
    return createErrorHandler()(apiError, request, reply);
  };
}
