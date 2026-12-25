import type { z } from 'zod';

/** Error codes shared with the apps (API Docs §02). The app shows its own Hindi/English text per code. */
export const ERROR_STATUS = {
  VALIDATION_FAILED: 400,
  TOKEN_EXPIRED: 401,
  TOKEN_INVALID: 401,
  OTP_INVALID: 401,
  OTP_EXPIRED: 401,
  PAYMENT_REQUIRED: 402,
  MEMBERSHIP_REQUIRED: 403,
  ROLE_FORBIDDEN: 403,
  USER_RESTRICTED: 403,
  MFA_REQUIRED: 403,
  NOT_FOUND: 404,
  IDEMPOTENCY_CONFLICT: 409,
  INVALID_STATE_TRANSITION: 409,
  CONTENT_BLOCKED: 422,
  UPGRADE_REQUIRED: 426,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  UPSTREAM_UNAVAILABLE: 502,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

const DEFAULT_MESSAGE: Record<ErrorCode, string> = {
  VALIDATION_FAILED: 'Some fields are invalid.',
  TOKEN_EXPIRED: 'Access token expired. Refresh and retry.',
  TOKEN_INVALID: 'Not signed in or the session has ended.',
  OTP_INVALID: 'The code is wrong.',
  OTP_EXPIRED: 'The code has expired. Request a new one.',
  PAYMENT_REQUIRED: 'A plan or payment is required.',
  MEMBERSHIP_REQUIRED: 'You are not a verified member of this colony.',
  ROLE_FORBIDDEN: 'You do not have permission for this action.',
  USER_RESTRICTED: 'This account is restricted.',
  MFA_REQUIRED: 'Enter the code from your authenticator app first.',
  NOT_FOUND: 'Not found.',
  IDEMPOTENCY_CONFLICT: 'This Idempotency-Key conflicts with another request.',
  INVALID_STATE_TRANSITION: 'This change is not allowed in the current state.',
  CONTENT_BLOCKED: 'This content was blocked by moderation.',
  UPGRADE_REQUIRED: 'Please update the app.',
  RATE_LIMITED: 'Too many requests. Try again later.',
  INTERNAL: 'Something went wrong.',
  UPSTREAM_UNAVAILABLE: 'A provider is unavailable. Try again.',
};

export class AppError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    message?: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message ?? DEFAULT_MESSAGE[code]);
    this.name = 'AppError';
    this.status = ERROR_STATUS[code];
  }
}

export interface ErrorBody {
  error: { code: ErrorCode; message: string; details: Record<string, unknown>; request_id: string };
}

export const errorBody = (
  code: ErrorCode,
  message: string,
  details: Record<string, unknown>,
  requestId: string,
): ErrorBody => ({ error: { code, message, details, request_id: requestId } });

/** Validate untrusted input. Throws VALIDATION_FAILED with field-level issues. */
export function parse<T>(schema: z.ZodType<T>, data: unknown): T {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new AppError('VALIDATION_FAILED', undefined, {
      issues: result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    });
  }
  return result.data;
}
