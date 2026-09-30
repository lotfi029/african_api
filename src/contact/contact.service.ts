import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ContactMessage, type ContactMessageType } from '../database/entities/contact-message.entity.js';
import { MailSettings } from '../database/entities/mail-settings.entity.js';
import { MAIL_SERVICE, type MailServiceInterface } from '../mail/mail.service.interface.js';
import { ENV } from '../config/env.tokens.js';
import type { Env } from '../config/env.js';
import type { Locale } from '../common/request-context.js';
import type { ContactDto } from './dto/contact.dto.js';

const MIN_FORM_SECONDS = 3;

const MESSAGE_TYPE_LABELS_AR: Record<ContactMessageType, string> = {
  enquiry: 'استفسار',
  complaint: 'شكوى',
  suggestion: 'اقتراح',
};

@Injectable()
export class ContactService {
  constructor(
    @InjectRepository(ContactMessage) private readonly repo: Repository<ContactMessage>,
    @InjectRepository(MailSettings) private readonly settingsRepo: Repository<MailSettings>,
    @Inject(MAIL_SERVICE) private readonly mailService: MailServiceInterface,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /**
   * FR-E-04: the submission is stored **before** mail is enqueued, so a
   * broken mailbox never loses a message. A honeypot hit or a too-fast
   * submission is treated as spam — reported as success (never persisted,
   * never mailed) so a bot gets no signal that it was caught.
   */
  async submit(dto: ContactDto, ipHash: string | null, userAgent: string | null, locale: Locale): Promise<{ ok: true }> {
    if (dto.website) {
      return { ok: true };
    }
    // B1-8: a negative elapsed value (formRenderedAt in the future — a
    // device clock a few seconds fast is enough) used to satisfy
    // `elapsed < MIN_FORM_SECONDS * 1000` too, so a legitimate visitor with
    // a fast clock had their submission silently discarded and told it was
    // sent. Only a plausible fast-submit window (0 <= elapsed < threshold)
    // is the actual signal; a future timestamp is treated as legitimate.
    // formRenderedAt is unsigned client input (contact.dto.ts) — this
    // remains an advisory check, not a hard guarantee, either way.
    const elapsedMs = Date.now() - dto.formRenderedAt;
    if (elapsedMs >= 0 && elapsedMs < MIN_FORM_SECONDS * 1000) {
      return { ok: true };
    }

    const saved = await this.repo.save(
      this.repo.create({
        fullName: dto.fullName,
        email: dto.email,
        phone: dto.phone ?? null,
        messageType: dto.messageType,
        message: dto.message,
        ipHash,
        userAgent: userAgent?.slice(0, 255) ?? null,
      }),
    );

    const entity = { type: 'contact_messages', id: saved.id };

    await this.mailService.send({
      key: 'contact_ack',
      to: dto.email,
      vars: { name: dto.fullName },
      locale,
      entity,
    });

    const settings = await this.settingsRepo.findOne({ where: { id: '1' } });
    // 30-backend-finishing-prompt.md §2.4 (task 4): this used to skip the
    // send entirely when `notifyEmail` was unset — which meant no
    // `mail_log` row at all, so `notifyStatus` (submissions.controller.ts)
    // read `null`, indistinguishable from a message that predates mail
    // logging. Always call `send()` now; an empty `to` is mail.service.ts's
    // own signal to write a `skipped` row instead of silently writing
    // nothing, which is exactly the "un-notified" case FR-E-04 asks to
    // surface.
    await this.mailService.send({
      key: 'contact_notify',
      to: settings?.notifyEmail ?? '',
      vars: {
        name: dto.fullName,
        email: dto.email,
        phone: dto.phone ?? '',
        message: dto.message,
        link: `${this.env.PUBLIC_BASE_URL}/admin/submissions`,
        // Doc 45 §E3: the seeded subject is "[{{messageType}}] …", so a
        // complaint stands out in the inbox. Sent in Arabic, like the rest
        // of this mail.
        messageType: MESSAGE_TYPE_LABELS_AR[dto.messageType],
      },
      locale: 'ar',
      entity,
    });

    return { ok: true };
  }
}
