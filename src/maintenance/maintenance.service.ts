import { stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import { LessThan, LessThanOrEqual, Repository } from 'typeorm';
import { Session } from '../database/entities/session.entity.js';
import { AuthToken } from '../database/entities/auth-token.entity.js';
import { MailLog } from '../database/entities/mail-log.entity.js';
import { ContactMessage } from '../database/entities/contact-message.entity.js';
import { LibraryItem } from '../database/entities/library-item.entity.js';
import { resolveProvider } from '../library/providers/provider-resolver.js';
import { CacheService } from '../cache/cache.service.js';
import { declarePurger } from '../cache/cache-tag-registry.js';
import { ENV } from '../config/env.tokens.js';
import type { Env } from '../config/env.js';

// AFRICA-PERF-3.2: boot-time catch-up for a missed nightly run.
const RUN_RECORD_FILE = '.maintenance-last-run';
const CATCH_UP_AFTER_MS = 24 * 60 * 60 * 1000;
const CATCH_UP_DELAY_MS = 2 * 60 * 1000;

const MAIL_LOG_RETENTION_DAYS = 90; // FR-E-11
const CONTACT_MESSAGE_RETENTION_MONTHS = 24; // NFR-09
// Between each outbound oEmbed call in the link check — a nightly job
// re-checking every published provider link should not look like a burst
// of automated traffic to YouTube/SoundCloud/Spotify, and this runs once a
// day with no user waiting on it, so there's no reason to rush it.
const LINK_CHECK_SPACING_MS = 1000;
const LINK_CHECK_TIMEOUT_MS = 5000;

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

function monthsAgo(months: number): Date {
  const d = new Date();
  d.setMonth(d.getMonth() - months);
  return d;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * B2 — group E, never built until now: the nightly retention sweep plus
 * FR-L-18's library link check. `19-work-list.md` §E asked for "one
 * scheduled task"; kept as several small private steps here instead, each
 * independently try/caught, so one failing step (a locked table, a
 * provider outage) never stops the others from running the same night.
 */
@Injectable()
export class MaintenanceService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MaintenanceService.name);
  private running = false;
  private catchUp: NodeJS.Timeout | undefined;

  constructor(
    @InjectRepository(Session) private readonly sessionRepo: Repository<Session>,
    @InjectRepository(AuthToken) private readonly authTokenRepo: Repository<AuthToken>,
    @InjectRepository(MailLog) private readonly mailLogRepo: Repository<MailLog>,
    @InjectRepository(ContactMessage) private readonly contactRepo: Repository<ContactMessage>,
    @InjectRepository(LibraryItem) private readonly libraryRepo: Repository<LibraryItem>,
    private readonly cache: CacheService,
    @Inject(ENV) private readonly env: Env,
  ) {
    declarePurger('library');
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async runNightlyJob(): Promise<void> {
    // Same overlap guard as mail.service.ts's sweepRetries — the link
    // check alone can run long (one provider call per published item,
    // spaced out), so a slow night must not overlap the next one.
    if (this.running) {
      this.logger.warn('Nightly job still running from a previous trigger — skipping this run');
      return;
    }
    this.running = true;
    const started = Date.now();
    this.logger.log('maintenance run started');
    try {
      await this.purgeExpiredSessions();
      await this.purgeSpentAuthTokens();
      await this.purgeOldMailLog();
      await this.purgeOldContactMessages();
      await this.checkLibraryLinks();
      await this.recordRun();
      this.logger.log(`maintenance run finished in ${Math.round((Date.now() - started) / 1000)} s`);
    } catch (err) {
      // AFRICA-PERF-3.2: the steps catch their own errors; this is the
      // backstop so a scheduler callback can never reject unhandled.
      this.logger.error(`maintenance run failed: ${err instanceof Error ? (err.stack ?? err.message) : String(err)}`);
    } finally {
      this.running = false;
    }
  }

  /**
   * AFRICA-PERF-3.2: the 3 AM run is skipped whenever the process isn't up at
   * 3 AM (a redeploy, a restart). On boot, if the last recorded run is older
   * than a day (or none is recorded), run once after two minutes, so the app
   * is warm and serving first.
   */
  onApplicationBootstrap(): void {
    void this.lastRun().then((at) => {
      if (at && Date.now() - at.getTime() < CATCH_UP_AFTER_MS) return;
      this.logger.log(`maintenance last ran ${at ? at.toISOString() : 'never (no record)'}; catching up in 2 min`);
      this.catchUp = setTimeout(() => void this.runNightlyJob(), CATCH_UP_DELAY_MS);
      this.catchUp.unref();
    });
  }

  onModuleDestroy(): void {
    clearTimeout(this.catchUp);
  }

  // A file, not a table: no migration for one timestamp. STORAGE_ROOT is the
  // one persistent, writable place the app already has (a volume on the VPS).
  private get runRecordPath(): string {
    return path.join(this.env.STORAGE_ROOT, RUN_RECORD_FILE);
  }

  private async lastRun(): Promise<Date | null> {
    try {
      return (await stat(this.runRecordPath)).mtime;
    } catch {
      return null;
    }
  }

  private async recordRun(): Promise<void> {
    try {
      await writeFile(this.runRecordPath, new Date().toISOString());
    } catch (err) {
      this.logger.warn(`could not record the maintenance run: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private async purgeExpiredSessions(): Promise<void> {
    try {
      // A session is safely purgeable once it can never validate again —
      // either past its absolute expiry, or explicitly revoked (a logout,
      // a password change, an admin lock) — regardless of which happened.
      const result = await this.sessionRepo
        .createQueryBuilder()
        .delete()
        .where('expires_at < :now', { now: new Date() })
        .orWhere('revoked_at IS NOT NULL')
        .execute();
      this.logger.log(`Purged ${result.affected ?? 0} dead session(s)`);
    } catch (err) {
      this.logger.error('Failed to purge expired sessions', err instanceof Error ? err.stack : String(err));
    }
  }

  private async purgeSpentAuthTokens(): Promise<void> {
    try {
      const result = await this.authTokenRepo
        .createQueryBuilder()
        .delete()
        .where('used_at IS NOT NULL')
        .orWhere('expires_at < :now', { now: new Date() })
        .execute();
      this.logger.log(`Purged ${result.affected ?? 0} spent/expired auth token(s)`);
    } catch (err) {
      this.logger.error('Failed to purge spent auth tokens', err instanceof Error ? err.stack : String(err));
    }
  }

  /** FR-E-11: mail_log is purged after 90 days. */
  private async purgeOldMailLog(): Promise<void> {
    try {
      const result = await this.mailLogRepo.delete({ createdAt: LessThan(daysAgo(MAIL_LOG_RETENTION_DAYS)) });
      this.logger.log(`Purged ${result.affected ?? 0} mail_log row(s) older than ${MAIL_LOG_RETENTION_DAYS} days`);
    } catch (err) {
      this.logger.error('Failed to purge old mail_log rows', err instanceof Error ? err.stack : String(err));
    }
  }

  /** NFR-09: submissions have a stated retention of 24 months (Saudi PDPL alignment). */
  private async purgeOldContactMessages(): Promise<void> {
    try {
      const result = await this.contactRepo.delete({ createdAt: LessThanOrEqual(monthsAgo(CONTACT_MESSAGE_RETENTION_MONTHS)) });
      this.logger.log(`Purged ${result.affected ?? 0} contact_messages row(s) older than ${CONTACT_MESSAGE_RETENTION_MONTHS} months`);
    } catch (err) {
      this.logger.error('Failed to purge old contact_messages rows', err instanceof Error ? err.stack : String(err));
    }
  }

  /**
   * FR-L-18: re-request each published, provider-backed item's oEmbed.
   * Nothing auto-unpublishes — a dead link only clears `isAvailable` (and
   * sets `checkedAt`) so `GET /admin/library/broken` can list it for an
   * editor to look at. `resolveProvider` never throws (provider-resolver.ts:
   * timeout + one retry, `oembed: null` on any failure), so a provider
   * outage this run is indistinguishable from a genuinely dead link until
   * the next run confirms it either way — acceptable for a SHOULD-priority
   * check that already isn't a hard unpublish.
   */
  private async checkLibraryLinks(): Promise<void> {
    try {
      const items = await this.libraryRepo
        .createQueryBuilder('i')
        .where('i.isPublished = true')
        .andWhere('i.sourceType IN (:...types)', { types: ['youtube', 'soundcloud', 'spotify'] })
        .andWhere('i.sourceUrl IS NOT NULL')
        .getMany();

      let brokenCount = 0;
      for (const item of items) {
        if (!item.sourceUrl) continue; // narrows for TS; already filtered in SQL
        const resolution = await resolveProvider(item.sourceUrl, { timeoutMs: LINK_CHECK_TIMEOUT_MS });
        const isAvailable = resolution !== null && resolution.oembed !== null;
        if (!isAvailable) brokenCount++;

        await this.libraryRepo.update(
          { id: item.id },
          { isAvailable, checkedAt: new Date() },
        );

        await sleep(LINK_CHECK_SPACING_MS);
      }

      // `isAvailable` is on the public library projection
      // (public-library-item.ts), so this sweep was the one write path in
      // the codebase that skipped the purge every other write performs —
      // a link that broke overnight kept reporting available on the public
      // site for a full TTL. Only purge when something could have changed.
      if (items.length > 0) this.cache.purgeTag('library');

      this.logger.log(`Library link check: ${items.length} item(s) checked, ${brokenCount} now flagged unavailable`);
    } catch (err) {
      this.logger.error('Failed to run the library link check', err instanceof Error ? err.stack : String(err));
    }
  }
}
