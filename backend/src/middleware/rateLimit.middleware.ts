import rateLimit from 'express-rate-limit';
import { RedisStore } from 'rate-limit-redis';
import { redis } from '../config/redis.js';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

// Factory to create Redis-backed rate limit stores with graceful fallback
const createRedisStore = (prefix: string) => {
  try {
    return new RedisStore({
      sendCommand: async (...args: string[]) => {
        try {
          return await redis.call(...args);
        } catch (err) {
          logger.warn(`Redis rate limit error on prefix [${prefix}], falling back:`, err);
          return null;
        }
      },
      prefix: `rl:${prefix}:`,
    });
  } catch {
    logger.warn(`Failed to initialize Redis store for [${prefix}], using in-memory store`);
    return undefined;
  }
};

// General API rate limit
export const apiLimiter = rateLimit({
  windowMs: env.RATE_LIMIT_WINDOW_MS || 60 * 1000,
  max: env.RATE_LIMIT_MAX_REQUESTS || 120,
  standardHeaders: true,
  legacyHeaders: false,
  store: createRedisStore('api'),
  message: {
    success: false,
    message: 'Too many requests from this IP. Please try again later.',
  },
});

// Strict rate limit for auth endpoints (brute-force protection)
export const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: env.AUTH_RATE_LIMIT_MAX || 10,
  standardHeaders: true,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  store: createRedisStore('auth'),
  message: {
    success: false,
    message: 'Too many authentication attempts. Please try again in 15 minutes.',
  },
});

// Rate limit for password reset requests
export const passwordResetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3,
  standardHeaders: true,
  legacyHeaders: false,
  store: createRedisStore('pwd_reset'),
  message: {
    success: false,
    message: 'Too many password reset requests. Please try again in 1 hour.',
  },
});

// File upload rate limiter (prevents disk / bandwidth exhaustion)
export const uploadLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  store: createRedisStore('upload'),
  message: {
    success: false,
    message: 'Upload limit reached. Please wait before uploading more documents.',
  },
});
