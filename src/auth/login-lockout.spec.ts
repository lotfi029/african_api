import { describe, expect, it } from 'vitest';
import { FAILED_LOGIN_LIMIT, FAILED_LOGIN_WINDOW_MS, isLockedOut, liveFailedLogins } from './auth.service.js';

const NOW = Date.UTC(2026, 10, 28, 12, 0, 0);
const ago = (ms: number) => new Date(NOW - ms);

describe('failed sign-in lockout window (migration 025)', () => {
  it('counts nothing when there has never been a failure', () => {
    expect(liveFailedLogins({ failedLogins: 0, lastFailedLoginAt: null }, NOW)).toBe(0);
    // A count left over from before migration 025 (no timestamp) is not live.
    expect(liveFailedLogins({ failedLogins: 12, lastFailedLoginAt: null }, NOW)).toBe(0);
  });

  it('keeps counting while failures are inside the window', () => {
    expect(liveFailedLogins({ failedLogins: 4, lastFailedLoginAt: ago(60_000) }, NOW)).toBe(4);
  });

  it('forgets the count once the window since the last failure has passed', () => {
    expect(liveFailedLogins({ failedLogins: 9, lastFailedLoginAt: ago(FAILED_LOGIN_WINDOW_MS) }, NOW)).toBe(0);
  });

  it('locks out at the limit and lifts on its own after the window', () => {
    const user = { failedLogins: FAILED_LOGIN_LIMIT, lastFailedLoginAt: ago(5 * 60_000) };
    expect(isLockedOut(user, NOW)).toBe(true);
    expect(isLockedOut(user, NOW + FAILED_LOGIN_WINDOW_MS)).toBe(false);
  });

  it('does not lock out below the limit', () => {
    expect(isLockedOut({ failedLogins: FAILED_LOGIN_LIMIT - 1, lastFailedLoginAt: ago(1000) }, NOW)).toBe(false);
  });
});
