import { Request, Response, NextFunction } from 'express';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { AppError } from '../utils/AppError.js';
import { logger } from '../config/logger.js';
import { isDevelopment } from '../config/env.js';

interface ErrorResponse {
  success: false;
  message: string;
  errors?: unknown;
  stack?: string;
  requestId?: string;
}

export const errorHandler = (
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction,
): void => {
  let statusCode = 500;
  let message = 'An unexpected server error occurred.';
  let errors: unknown = undefined;

  // Log error securely with automatic credential redaction
  logger.error({
    message: err.message,
    stack: err.stack,
    url: req.originalUrl,
    method: req.method,
    ip: req.ip,
    userId: req.user?.id,
    requestId: req.requestId,
  });

  // 1. Custom Application Error
  if (err instanceof AppError) {
    statusCode = err.statusCode;
    message = err.message;
    errors = err.errors;
  }
  // 2. Schema Validation Errors (Zod)
  else if (err instanceof ZodError) {
    statusCode = 422;
    message = 'Validation failed';
    errors = err.errors.map((e) => ({
      field: e.path.join('.'),
      message: e.message,
    }));
  }
  // 3. Database Constraints (Prisma)
  else if (err instanceof Prisma.PrismaClientKnownRequestError) {
    switch (err.code) {
      case 'P2002': {
        statusCode = 409;
        const field = (err.meta?.target as string[])?.[0] || 'field';
        message = `A record with this ${field} already exists.`;
        break;
      }
      case 'P2025':
        statusCode = 404;
        message = 'Requested record was not found.';
        break;
      case 'P2003':
        statusCode = 400;
        message = 'Referenced entity does not exist.';
        break;
      case 'P2014':
        statusCode = 400;
        message = 'Invalid relation reference provided.';
        break;
      default:
        statusCode = 500;
        message = isDevelopment ? `Database error: ${err.message}` : 'Database error occurred.';
    }
  }
  // 4. Prisma Validation Errors
  else if (err instanceof Prisma.PrismaClientValidationError) {
    statusCode = 400;
    message = 'Invalid query parameters provided.';
  }
  // 5. JWT Auth Errors
  else if (err.name === 'JsonWebTokenError') {
    statusCode = 401;
    message = 'Session token is invalid.';
  } else if (err.name === 'TokenExpiredError') {
    statusCode = 401;
    message = 'Session has expired. Please sign in again.';
  } else if (err.name === 'SyntaxError' && 'body' in err) {
    statusCode = 400;
    message = 'Malformed JSON payload.';
  }

  const response: ErrorResponse = {
    success: false,
    message,
  };

  if (errors) {
    response.errors = errors;
  }

  if (req.requestId) {
    response.requestId = req.requestId;
  }

  // Include stack traces ONLY in local development
  if (isDevelopment && err.stack) {
    response.stack = err.stack;
  }

  res.status(statusCode).json(response);
};
