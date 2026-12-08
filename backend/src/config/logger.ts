import winston from 'winston';
import DailyRotateFile from 'winston-daily-rotate-file';
import path from 'path';
import { env, isDevelopment } from './env.js';

const { combine, timestamp, printf, colorize, errors, json, splat } = winston.format;

// Keys that must NEVER appear in plain text in logs or terminal streams
const SENSITIVE_KEYS = new Set([
  'password',
  'passwordhash',
  'currentpassword',
  'newpassword',
  'confirmpassword',
  'token',
  'refreshtoken',
  'accesstoken',
  'authorization',
  'cookie',
  'secret',
  'apikey',
  'nationalid',
  'creditcard',
  'cardnumber',
  'cvv',
]);

/**
 * Recursively redacts sensitive keys from objects, arrays, and JSON strings
 */
function redactData(data: any): any {
  if (data === null || data === undefined) return data;

  if (typeof data === 'string') {
    try {
      if (data.startsWith('{') || data.startsWith('[')) {
        const parsed = JSON.parse(data);
        return JSON.stringify(redactData(parsed));
      }
    } catch {
      return data;
    }
    return data;
  }

  if (Array.isArray(data)) {
    return data.map((item) => redactData(item));
  }

  if (typeof data === 'object' && !(data instanceof Error) && !(data instanceof Date)) {
    const sanitized: Record<string, any> = {};
    for (const [key, value] of Object.entries(data)) {
      const normalizedKey = key.toLowerCase().replace(/[^a-z]/g, '');
      if (SENSITIVE_KEYS.has(normalizedKey)) {
        sanitized[key] = '[REDACTED]';
      } else if (typeof value === 'object') {
        sanitized[key] = redactData(value);
      } else {
        sanitized[key] = value;
      }
    }
    return sanitized;
  }

  return data;
}

// Custom format wrapper that applies the deep redaction filter
const redactFormat = winston.format((info) => {
  return redactData(info);
});

// Custom log format for console
const consoleFormat = printf(({ level, message, timestamp, stack, ...meta }) => {
  const metaStr = Object.keys(meta).length ? `\n${JSON.stringify(meta, null, 2)}` : '';
  const stackStr = stack ? `\n${stack}` : '';
  const msg = typeof message === 'object' ? JSON.stringify(message, null, 2) : message;
  return `${timestamp} [${level}]: ${msg}${metaStr}${stackStr}`;
});

// Custom log levels with colors
const levels = {
  error: 0,
  warn: 1,
  info: 2,
  http: 3,
  verbose: 4,
  debug: 5,
  silly: 6,
};

const colors = {
  error: 'red',
  warn: 'yellow',
  info: 'green',
  http: 'magenta',
  verbose: 'cyan',
  debug: 'blue',
  silly: 'gray',
};

winston.addColors(colors);

// Create the logger
export const logger = winston.createLogger({
  level: env.LOG_LEVEL || (isDevelopment ? 'debug' : 'info'),
  levels,
  format: combine(
    redactFormat(),
    errors({ stack: true }),
    timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    splat(),
    json(),
  ),
  defaultMeta: { service: 'egov-api' },
  transports: [
    // Console transport
    new winston.transports.Console({
      format: combine(
        redactFormat(),
        colorize({ all: true }),
        timestamp({ format: 'HH:mm:ss' }),
        errors({ stack: true }),
        consoleFormat,
      ),
    }),
  ],
  exitOnError: false,
});

// Add file transports in production with automatic redaction
if (!isDevelopment) {
  const logDir = path.resolve(env.LOG_DIR || 'logs');

  logger.add(
    new DailyRotateFile({
      filename: path.join(logDir, 'error-%DATE%.log'),
      datePattern: 'YYYY-MM-DD',
      level: 'error',
      maxSize: '20m',
      maxFiles: '30d',
      zippedArchive: true,
      format: combine(redactFormat(), json()),
    }),
  );

  logger.add(
    new DailyRotateFile({
      filename: path.join(logDir, 'combined-%DATE%.log'),
      datePattern: 'YYYY-MM-DD',
      maxSize: '20m',
      maxFiles: '14d',
      zippedArchive: true,
      format: combine(redactFormat(), json()),
    }),
  );
}

// Stream for Morgan request logging
export const stream = {
  write: (message: string) => {
    logger.http(message.trim());
  },
};
