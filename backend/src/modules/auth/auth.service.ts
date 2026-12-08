import crypto from 'crypto';
import { User, Role } from '@prisma/client';
import { prisma } from '../../config/database.js';
import { redis } from '../../config/redis.js';
import { logger } from '../../config/logger.js';
import { PasswordService } from '../../utils/password.js';
import { JwtService } from '../../utils/jwt.js';
import { emailService } from '../../utils/email.js';
import {
  BadRequestError,
  ConflictError,
  NotFoundError,
  UnauthorizedError,
  ForbiddenError,
} from '../../utils/AppError.js';
import type {
  RegisterInput,
  LoginInput,
  ResetPasswordInput,
  ChangePasswordInput,
} from './auth.schema.js';

const LOGIN_ATTEMPTS_KEY = (email: string): string => `login_attempts:${email}`;
const LOCKOUT_KEY = (email: string): string => `lockout:${email}`;
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_DURATION_SECONDS = 15 * 60; // 15 minutes
const LOGIN_ATTEMPTS_WINDOW = 15 * 60; // 15 minutes

// Static dummy hash used to neutralize timing attacks when user does not exist
const DUMMY_HASH = '$2a$12$e8hZgX8fJkR48rXqF/14zOCsM0b/rU3k9Wj2k7uXq7/lE2K2aF0K2';

export type UserSafe = Omit<User, 'password' | 'emailVerifyToken' | 'passwordResetToken'>;

interface AuthResult {
  user: UserSafe;
  accessToken: string;
  refreshToken: string;
}

export class AuthService {
  /**
   * Strips all internal secrets from user objects before returning
   */
  private static sanitizeUser(user: any): UserSafe {
    const { password, emailVerifyToken, passwordResetToken, ...safeUser } = user;
    return safeUser;
  }

  /**
   * Cryptographically hashes tokens using SHA-256 before database persistence
   */
  private static hashToken(token: string): string {
    return crypto.createHash('sha256').update(token).digest('hex');
  }

  /**
   * Register a new citizen user
   */
  static async register(
    data: RegisterInput,
    context: { ipAddress?: string; userAgent?: string },
  ): Promise<{ user: UserSafe; message: string }> {
    const normalizedEmail = data.email.toLowerCase().trim();

    const existingUser = await prisma.user.findUnique({
      where: { email: normalizedEmail },
    });

    if (existingUser) {
      throw new ConflictError('An account with this email already exists');
    }

    if (data.nationalId) {
      const existingId = await prisma.user.findUnique({
        where: { nationalId: data.nationalId.trim() },
      });
      if (existingId) {
        throw new ConflictError('A user with this national ID already exists');
      }
    }

    const hashedPassword = await PasswordService.hash(data.password);
    const rawVerifyToken = crypto.randomBytes(32).toString('hex');
    const hashedVerifyToken = this.hashToken(rawVerifyToken);
    const verifyTokenExpires = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

    const user = await prisma.$transaction(async (tx) => {
      const newUser = await tx.user.create({
        data: {
          name: data.name.trim(),
          email: normalizedEmail,
          password: hashedPassword,
          role: Role.CITIZEN,
          nationalId: data.nationalId ? data.nationalId.trim() : null,
          dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : undefined,
          phone: data.phone?.trim() || null,
          emailVerifyToken: hashedVerifyToken,
          emailVerifyExpires: verifyTokenExpires,
        },
      });

      await tx.auditLog.create({
        data: {
          action: 'USER_REGISTERED',
          entityType: 'User',
          entityId: newUser.id,
          userId: newUser.id,
          ipAddress: context.ipAddress,
          userAgent: context.userAgent,
        },
      });

      return newUser;
    });

    // Send raw verification token to user's email (non-blocking)
    emailService
      .sendVerificationEmail(user.email, user.name, rawVerifyToken)
      .catch((err) => logger.error('Failed to send verification email:', err));

    return {
      user: this.sanitizeUser(user),
      message: 'Registration successful! Please check your email to verify your account.',
    };
  }

  /**
   * Authenticate user with brute-force protection and timing-safe checks
   */
  static async login(
    data: LoginInput,
    context: { ipAddress?: string; userAgent?: string },
  ): Promise<AuthResult> {
    const normalizedEmail = data.email.toLowerCase().trim();

    // Check Redis Lockout status
    try {
      const isLocked = await redis.get(LOCKOUT_KEY(normalizedEmail));
      if (isLocked) {
        const ttl = await redis.ttl(LOCKOUT_KEY(normalizedEmail));
        throw new ForbiddenError(
          `Account is temporarily locked due to repeated failed logins. Please try again in ${Math.max(1, Math.ceil(ttl / 60))} minutes.`,
        );
      }
    } catch (err) {
      if (err instanceof ForbiddenError) throw err;
      logger.warn('Redis lockout check bypassed due to connection warning:', err);
    }

    const user = await prisma.user.findUnique({
      where: { email: normalizedEmail },
      include: {
        department: {
          select: { id: true, name: true, nameFa: true },
        },
      },
    });

    // Neutralize account enumeration timing attacks
    if (!user) {
      await PasswordService.compare(data.password, DUMMY_HASH).catch(() => {});
      await this.recordFailedAttempt(normalizedEmail);
      throw new UnauthorizedError('Invalid email or password');
    }

    if (!user.isActive) {
      throw new ForbiddenError('Your account has been deactivated. Please contact support.');
    }

    const isPasswordValid = await PasswordService.compare(data.password, user.password);

    if (!isPasswordValid) {
      await this.recordFailedAttempt(normalizedEmail);
      throw new UnauthorizedError('Invalid email or password');
    }

    // Clear failed attempts counter on success
    redis.del(LOGIN_ATTEMPTS_KEY(normalizedEmail)).catch((err) => {
      logger.warn('Failed to reset login attempts counter:', err);
    });

    const payload = {
      userId: user.id,
      email: user.email,
      role: user.role,
    };
    const { accessToken, refreshToken: rawRefreshToken } = JwtService.generateTokenPair(payload);
    const hashedRefreshToken = this.hashToken(rawRefreshToken);
    const refreshTokenExpiry = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      });

      await tx.refreshToken.create({
        data: {
          token: hashedRefreshToken,
          userId: user.id,
          expiresAt: refreshTokenExpiry,
          ipAddress: context.ipAddress,
          userAgent: context.userAgent,
        },
      });

      await tx.auditLog.create({
        data: {
          action: 'USER_LOGIN',
          entityType: 'User',
          entityId: user.id,
          userId: user.id,
          ipAddress: context.ipAddress,
          userAgent: context.userAgent,
        },
      });
    });

    return {
      user: this.sanitizeUser(user),
      accessToken,
      refreshToken: rawRefreshToken,
    };
  }

  /**
   * Refresh JWT access token with Automatic Token Rotation and Reuse Detection
   */
  static async refreshToken(
    oldRefreshToken: string,
    context: { ipAddress?: string; userAgent?: string },
  ): Promise<{ accessToken: string; refreshToken: string }> {
    if (!oldRefreshToken) {
      throw new UnauthorizedError('Refresh token is required');
    }

    JwtService.verifyRefreshToken(oldRefreshToken);

    const hashedOldToken = this.hashToken(oldRefreshToken);

    const storedToken = await prisma.refreshToken.findUnique({
      where: { token: hashedOldToken },
      include: { user: true },
    });

    if (!storedToken) {
      throw new UnauthorizedError('Invalid refresh token');
    }

    // Reuse detection: Invalidate all sessions if a revoked token is used
    if (storedToken.revokedAt) {
      logger.warn(
        `Security alert: Token reuse detected for user ${storedToken.userId}. Invalidating all sessions.`,
      );
      await prisma.refreshToken.updateMany({
        where: { userId: storedToken.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedError(
        'Compromised session detected. All active sessions have been terminated for security.',
      );
    }

    if (storedToken.expiresAt < new Date()) {
      await prisma.refreshToken.update({
        where: { id: storedToken.id },
        data: { revokedAt: new Date() },
      });
      throw new UnauthorizedError('Session expired. Please sign in again.');
    }

    if (!storedToken.user.isActive) {
      throw new ForbiddenError('Account is inactive.');
    }

    const newPayload = {
      userId: storedToken.user.id,
      email: storedToken.user.email,
      role: storedToken.user.role,
    };
    const { accessToken, refreshToken: newRawRefreshToken } =
      JwtService.generateTokenPair(newPayload);
    const newHashedToken = this.hashToken(newRawRefreshToken);

    await prisma.$transaction(async (tx) => {
      await tx.refreshToken.update({
        where: { id: storedToken.id },
        data: { revokedAt: new Date() },
      });

      await tx.refreshToken.create({
        data: {
          token: newHashedToken,
          userId: storedToken.userId,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          ipAddress: context.ipAddress,
          userAgent: context.userAgent,
        },
      });
    });

    return { accessToken, refreshToken: newRawRefreshToken };
  }

  /**
   * Revoke a single active refresh token
   */
  static async logout(refreshToken: string, userId: string): Promise<void> {
    if (!refreshToken) return;
    const hashedToken = this.hashToken(refreshToken);

    await prisma.$transaction(async (tx) => {
      await tx.refreshToken.updateMany({
        where: { token: hashedToken, userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      await tx.auditLog.create({
        data: {
          action: 'USER_LOGOUT',
          entityType: 'User',
          entityId: userId,
          userId,
        },
      });
    });
  }

  /**
   * Revoke all active sessions for a user across all devices
   */
  static async logoutAll(userId: string): Promise<void> {
    await prisma.$transaction(async (tx) => {
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      await tx.auditLog.create({
        data: {
          action: 'USER_LOGOUT_ALL',
          entityType: 'User',
          entityId: userId,
          userId,
        },
      });
    });
  }

  /**
   * Verify email address using SHA-256 hashed token lookup
   */
  static async verifyEmail(token: string): Promise<{ message: string }> {
    if (!token) throw new BadRequestError('Verification token is required');

    const hashedToken = this.hashToken(token);

    const user = await prisma.user.findFirst({
      where: {
        emailVerifyToken: hashedToken,
        emailVerifyExpires: { gt: new Date() },
      },
    });

    if (!user) {
      throw new BadRequestError('Invalid or expired verification token');
    }

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          isEmailVerified: true,
          emailVerifyToken: null,
          emailVerifyExpires: null,
        },
      });

      await tx.auditLog.create({
        data: {
          action: 'EMAIL_VERIFIED',
          entityType: 'User',
          entityId: user.id,
          userId: user.id,
        },
      });
    });

    emailService.sendWelcomeEmail(user.email, user.name).catch((err) => {
      logger.error('Failed to send welcome email:', err);
    });

    return { message: 'Email verified successfully! You can now log in.' };
  }

  /**
   * Resend email verification link
   */
  static async resendVerification(email: string): Promise<{ message: string }> {
    const normalizedEmail = email.toLowerCase().trim();
    const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    const genericResponse = { message: 'If the email exists, a verification link has been sent.' };

    if (!user || user.isEmailVerified) {
      return genericResponse;
    }

    const rawVerifyToken = crypto.randomBytes(32).toString('hex');
    const hashedVerifyToken = this.hashToken(rawVerifyToken);
    const verifyTokenExpires = new Date(Date.now() + 24 * 60 * 60 * 1000);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        emailVerifyToken: hashedVerifyToken,
        emailVerifyExpires: verifyTokenExpires,
      },
    });

    emailService.sendVerificationEmail(user.email, user.name, rawVerifyToken).catch((err) => {
      logger.error('Failed to send verification email:', err);
    });

    return genericResponse;
  }

  /**
   * Request password reset token
   */
  static async forgotPassword(email: string): Promise<{ message: string }> {
    const normalizedEmail = email.toLowerCase().trim();
    const user = await prisma.user.findUnique({ where: { email: normalizedEmail } });
    const genericResponse = {
      message: 'If the email exists, a password reset link has been sent.',
    };

    if (!user || !user.isActive) return genericResponse;

    const resetToken = crypto.randomBytes(32).toString('hex');
    const hashedToken = this.hashToken(resetToken);
    const resetExpires = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    await prisma.user.update({
      where: { id: user.id },
      data: {
        passwordResetToken: hashedToken,
        passwordResetExpires: resetExpires,
      },
    });

    emailService.sendPasswordResetEmail(user.email, user.name, resetToken).catch((err) => {
      logger.error('Failed to send password reset email:', err);
    });

    return genericResponse;
  }

  /**
   * Reset password with valid token and revoke all existing sessions
   */
  static async resetPassword(data: ResetPasswordInput): Promise<{ message: string }> {
    if (!data.token) throw new BadRequestError('Reset token is required');

    const hashedToken = this.hashToken(data.token);

    const user = await prisma.user.findFirst({
      where: {
        passwordResetToken: hashedToken,
        passwordResetExpires: { gt: new Date() },
      },
    });

    if (!user) {
      throw new BadRequestError('Invalid or expired reset token');
    }

    const hashedPassword = await PasswordService.hash(data.password);

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          password: hashedPassword,
          passwordResetToken: null,
          passwordResetExpires: null,
        },
      });

      await tx.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      await tx.auditLog.create({
        data: {
          action: 'PASSWORD_RESET',
          entityType: 'User',
          entityId: user.id,
          userId: user.id,
        },
      });
    });

    return { message: 'Password reset successfully! Please log in with your new password.' };
  }

  /**
   * Change password for authenticated user
   */
  static async changePassword(
    userId: string,
    data: ChangePasswordInput,
  ): Promise<{ message: string }> {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundError('User not found');

    const isCurrentValid = await PasswordService.compare(data.currentPassword, user.password);
    if (!isCurrentValid) {
      throw new UnauthorizedError('Current password is incorrect');
    }

    const hashedPassword = await PasswordService.hash(data.newPassword);

    await prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: userId },
        data: { password: hashedPassword },
      });

      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });

      await tx.auditLog.create({
        data: {
          action: 'PASSWORD_CHANGED',
          entityType: 'User',
          entityId: userId,
          userId,
        },
      });
    });

    return { message: 'Password changed successfully. Please log in again.' };
  }

  /**
   * Get user profile
   */
  static async getMe(userId: string): Promise<UserSafe> {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: {
        department: {
          select: { id: true, name: true, nameFa: true },
        },
      },
    });

    if (!user) throw new NotFoundError('User not found');

    return this.sanitizeUser(user);
  }

  /**
   * Get active sessions
   */
  static async getSessions(userId: string): Promise<
    Array<{
      id: string;
      ipAddress: string | null;
      userAgent: string | null;
      createdAt: Date;
      expiresAt: Date;
    }>
  > {
    return prisma.refreshToken.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: {
        id: true,
        ipAddress: true,
        userAgent: true,
        createdAt: true,
        expiresAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Revoke a single active session by ID
   */
  static async revokeSession(userId: string, sessionId: string): Promise<void> {
    const session = await prisma.refreshToken.findFirst({
      where: { id: sessionId, userId, revokedAt: null },
    });

    if (!session) throw new NotFoundError('Session not found or already revoked');

    await prisma.refreshToken.update({
      where: { id: sessionId },
      data: { revokedAt: new Date() },
    });
  }

  /**
   * Record failed login attempts in Redis and enforce lockout
   */
  private static async recordFailedAttempt(email: string): Promise<void> {
    try {
      const attempts = await redis.incr(LOGIN_ATTEMPTS_KEY(email));

      if (attempts === 1) {
        await redis.expire(LOGIN_ATTEMPTS_KEY(email), LOGIN_ATTEMPTS_WINDOW);
      }

      if (attempts >= MAX_LOGIN_ATTEMPTS) {
        await redis.setex(LOCKOUT_KEY(email), LOCKOUT_DURATION_SECONDS, '1');
        logger.warn(`Account locked due to repeated failed logins: ${email}`);
      }
    } catch (err) {
      logger.warn('Failed to record login attempt to Redis:', err);
    }
  }
}
