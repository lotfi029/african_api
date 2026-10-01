import { SetMetadata } from '@nestjs/common';

export const ALLOW_DURING_PASSWORD_CHANGE_KEY = 'allowDuringPasswordChange';

/**
 * Doc 49 §5.3: a route a signed-in user whose account is flagged
 * must_change_password may still call — what the change-password screen
 * needs (me, which also carries the CSRF token; change-password; logout;
 * the session list). Every other authenticated route answers 403
 * PASSWORD_CHANGE_REQUIRED until the password is changed. Opt-in, so a new
 * route can never slip past the guard by accident.
 */
export const AllowDuringPasswordChange = () => SetMetadata(ALLOW_DURING_PASSWORD_CHANGE_KEY, true);
