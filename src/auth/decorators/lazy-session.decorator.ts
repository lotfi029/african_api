import { SetMetadata } from '@nestjs/common';

export const LAZY_SESSION_KEY = 'lazySession';

/**
 * AFRICA-PERF-2.1: on a @Public() route, SessionGuard does not look the
 * session up; it leaves `req.resolveSession()` for the handler to call only
 * when the answer matters. `/files` serves mostly published assets, and a
 * media grid of 20 thumbnails was 20 session queries for nothing.
 */
export const LazySession = () => SetMetadata(LAZY_SESSION_KEY, true);
