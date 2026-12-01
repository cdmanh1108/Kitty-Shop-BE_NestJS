export const WEB_ACCOUNT_SECURITY_REPOSITORY = Symbol('WEB_ACCOUNT_SECURITY_REPOSITORY');

export interface PasswordResetChallenge {
  id: string;
  otpHash: string;
  expiresAt: Date;
  resendAvailableAt: Date;
}

export interface WebSessionDetails {
  id: string;
  userAgent: string | null;
  createdAt: Date;
  refreshedAt: Date;
  expiresAt: Date;
}

export interface WebAccountSecurityRepository {
  issuePasswordReset(email: string, challenge: PasswordResetChallenge, now: Date): Promise<boolean>;
  markPasswordResetSent(id: string, now: Date): Promise<void>;
  findPasswordReset(email: string): Promise<{ id: string; accountId: string } | null>;
  completePasswordReset(input: {
    id: string;
    accountId: string;
    otpHash: string;
    passwordHash: string;
    maxAttempts: number;
    now: Date;
  }): Promise<boolean>;
  changePassword(input: {
    accountId: string;
    sessionId: string;
    previousHash: string;
    passwordHash: string;
    now: Date;
  }): Promise<boolean>;
  listSessions(accountId: string, now: Date): Promise<WebSessionDetails[]>;
  revokeSessions(
    accountId: string,
    currentSessionId: string,
    now: Date,
    targetSessionId?: string,
  ): Promise<boolean>;
}
