import { Controller, Delete, Get, Param, Patch, Query, Req } from '@nestjs/common';
import { ApiCookieAuth, ApiQuery } from '@nestjs/swagger';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { ContactMessage, type ContactMessageType } from '../database/entities/contact-message.entity.js';
import { CONTACT_MESSAGE_TYPES } from '../contact/dto/contact.dto.js';
import { MailLog } from '../database/entities/mail-log.entity.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { readPageLimit, readString } from '../common/query/list-params.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { RequestContext } from '../common/request-context.js';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

interface SubmissionRow {
  kind: 'message' | 'donation';
  id: string;
  name: string | null;
  email: string | null;
  amountSar: string | null;
  status: string;
  /** Doc 45 §E3: enquiry / complaint / suggestion; null for a donation. */
  messageType: ContactMessageType | null;
  createdAt: string;
  /**
   * FR-E-04 (7.4): the latest `contact_notify` mail_log status for this
   * message, or `null` for a 'donation' row (out of this requirement's
   * scope) or a 'message' row that predates mail logging. With mail
   * disabled, contact.service.ts still stores the message before any mail
   * attempt, and mail.service.ts writes a `mail_log` row with
   * `status:'skipped'` — but until now that flag lived only in `mail_log`,
   * so an admin had to cross-reference it by hand to find which messages
   * nobody was told about. Never `contact_ack` (the submitter's
   * acknowledgement) — a submission this endpoint cares about "un-notified"
   * for is one staff never saw, which is specifically what `contact_notify`
   * represents; `contact.service.ts` logs both templates under the same
   * entity_id, so picking "the latest row" without this filter would risk
   * surfacing the ack's status instead.
   *
   * 30-backend-finishing-prompt.md §2.4 (task 4): `contact.service.ts` used
   * to skip the `contact_notify` send entirely (no `mail_log` row at all)
   * when `mail_settings.notify_email` was unset — the most likely way to
   * actually be un-notified, and the one case this flag could not show,
   * since `null` was the exact same value a pre-mail-logging row read. That
   * send is now unconditional (mail.service.ts writes a `skipped` row with
   * an `error` naming the missing recipient when `to` is empty), so `null`
   * here means only a 'donation' row or a message that genuinely predates
   * mail logging.
   */
  notifyStatus: string | null;
}

/**
 * 11-architecture.md §3's merged inbox: `contact_messages` and `donations`
 * unioned, newest first, with a `kind` field — two tables, one screen.
 * `handle` only ever applies to `contact_messages`: `donations` has its own
 * payment-status lifecycle (pending/paid/failed/refunded), not an editorial
 * "handled" flag, and donations are deferred behind `FEATURE_DONATIONS`
 * regardless — this is a read-only view over whatever rows already exist.
 */
@Controller('admin/submissions')
@ApiCookieAuth()
export class SubmissionsController {
  constructor(
    @InjectRepository(ContactMessage) private readonly messageRepo: Repository<ContactMessage>,
    @InjectDataSource() private readonly dataSource: DataSource,
  ) {}

  @ApiQuery({ name: 'page', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: String })
  @ApiQuery({
    name: 'type',
    required: false,
    enum: CONTACT_MESSAGE_TYPES,
    description: 'Only contact messages of this type (doc 45 §E3); donations are left out.',
  })
  @Get()
  async list(@Query() query: Record<string, unknown>) {
    // H1: clamp the computed offset, not just the page number — see
    // list-params.ts. `LIMIT ? OFFSET <huge>` in raw SQL is exactly the
    // shape H1 warns about, just written by hand instead of via TypeORM's
    // `.skip()`.
    const { page, limit, offset, beyondMaxOffset } = readPageLimit(query, { defaultLimit: DEFAULT_LIMIT, maxLimit: MAX_LIMIT });

    // Doc 45 §E3: `?type=complaint` narrows the inbox to contact messages of
    // that type — a donation has no message type, so it drops out.
    const type = readString(query, 'type');
    if (type !== undefined && !(CONTACT_MESSAGE_TYPES as readonly string[]).includes(type)) {
      throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, `type must be one of ${CONTACT_MESSAGE_TYPES.join(', ')}`, { field: 'type' });
    }
    const countSql = type
      ? 'SELECT COUNT(*) AS total FROM contact_messages WHERE message_type = ?'
      : 'SELECT (SELECT COUNT(*) FROM contact_messages) + (SELECT COUNT(*) FROM donations) AS total';
    const countParams = type ? [type] : [];

    // 30-backend-finishing-prompt.md §2.5 (task 5): `beyondMaxOffset` skips
    // the `LIMIT ? OFFSET <huge>` query (H1's point) but must not report
    // `total: 0` — the cheap COUNT-only query below still runs, so a
    // caller past the last real page is told the real total rather than
    // that the collection is empty.
    if (beyondMaxOffset) {
      const [{ total }] = await this.dataSource.query<{ total: number }[]>(countSql, countParams);
      return { data: [], total: Number(total), page, limit };
    }

    const messages = `SELECT 'message' AS kind, cm.id, cm.full_name AS name, cm.email, NULL AS amountSar, cm.status, cm.message_type AS messageType, cm.created_at AS createdAt,
              (SELECT ml.status FROM mail_log ml
                WHERE ml.entity_type = 'contact_messages' AND ml.entity_id = cm.id AND ml.template_key = 'contact_notify'
                ORDER BY ml.created_at DESC LIMIT 1) AS notifyStatus
         FROM contact_messages cm`;
    const data = type
      ? await this.dataSource.query<SubmissionRow[]>(`${messages} WHERE cm.message_type = ? ORDER BY createdAt DESC LIMIT ? OFFSET ?`, [
          type,
          limit,
          offset,
        ])
      : await this.dataSource.query<SubmissionRow[]>(
          `${messages}
       UNION ALL
       SELECT 'donation' AS kind, d.id, d.donor_name AS name, d.donor_email AS email, d.amount_sar AS amountSar, d.status, NULL AS messageType, d.created_at AS createdAt,
              NULL AS notifyStatus
         FROM donations d
       ORDER BY createdAt DESC
       LIMIT ? OFFSET ?`,
          [limit, offset],
        );

    const [{ total }] = await this.dataSource.query<{ total: number }[]>(countSql, countParams);

    return { data, total: Number(total), page, limit };
  }

  /**
   * PDPL: `audit_log` is append-only with no DELETE grant
   * (scripts/create-app-db-user.sql) — the same reasoning that gates
   * `remove()` below applies to every write to this collection, not just
   * the rare deletion. This is the routine editorial click, so it is the
   * one that actually determines how much of a submitter's data ends up
   * permanently in `audit_log` in practice: `entityLabel` never carries a
   * name, and the diff snapshot never carries email/phone/message body/
   * ipHash/user-agent, on this write either.
   */
  @Patch(':id/handle')
  async handle(@Param('id') id: string, @Req() req: RequestContext): Promise<ContactMessage> {
    const message = await this.messageRepo.findOne({ where: { id } });
    if (!message) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Not found');

    const before = { id: message.id, status: message.status };
    message.status = 'handled';
    message.handledBy = req.user!.id;
    message.handledAt = new Date();
    const saved = await this.messageRepo.save(message);

    req.auditContext = {
      action: 'update',
      entityType: 'contact_messages',
      entityId: id,
      entityLabel: `contact message #${id}`,
      before,
      after: { id: saved.id, status: saved.status, handledBy: saved.handledBy, handledAt: saved.handledAt },
    };
    return saved;
  }

  /**
   * NFR-09 (7.5): PDPL deletion-on-request for a contact submission. The
   * 24-month retention sweep (maintenance.service.ts) already exists;
   * there was no on-demand path, so a deletion request currently required
   * direct SQL. Admin-only — this is a data-subject-rights action, not a
   * routine editorial one, unlike `handle` above.
   *
   * The audit snapshot deliberately does *not* include `email`/`phone`/the
   * submitter's name: `audit_log` is append-only with no DELETE grant
   * (scripts/create-app-db-user.sql), so recording any of that here would
   * defeat the deletion it's supposed to be evidence of — the audit trail
   * should prove *that* a deletion happened and *which* row, not preserve
   * what was in it. `entityId` already identifies the row, so `entityLabel`
   * is a fixed, content-free string rather than `message.fullName`.
   *
   * Cascades in the same transaction: `contact_ack` (contact.service.ts)
   * mails the submitter's own address, so `mail_log.to_email` — and, while
   * the row is still queued, `mail_log.payload`'s rendered name/email/
   * phone/message — would otherwise hold their details for up to 90 more
   * days (MAIL_LOG_RETENTION_DAYS). `mail_log` carries a DELETE grant
   * (create-app-db-user.sql) precisely because it is not the append-only
   * evidence trail `audit_log` is.
   */
  @Roles('admin')
  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req: RequestContext): Promise<{ deleted: true }> {
    const message = await this.messageRepo.findOne({ where: { id } });
    if (!message) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Not found');

    await this.dataSource.transaction(async (manager) => {
      await manager.delete(MailLog, { entityType: 'contact_messages', entityId: id });
      await manager.remove(message);
    });

    req.auditContext = {
      action: 'delete',
      entityType: 'contact_messages',
      entityId: id,
      entityLabel: `contact message #${id}`,
      before: { id: message.id, status: message.status, createdAt: message.createdAt },
    };
    return { deleted: true };
  }
}
