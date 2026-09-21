import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { MarkdownModule } from '../common/markdown/markdown.module.js';
import { ConfigModule } from '../config/config.module.js';
import { GovernanceBody } from '../database/entities/governance-body.entity.js';
import { BodyMember } from '../database/entities/body-member.entity.js';
import { Meeting } from '../database/entities/meeting.entity.js';
import { MeetingAttachment } from '../database/entities/meeting-attachment.entity.js';
import { DocCategory } from '../database/entities/doc-category.entity.js';
import { Document } from '../database/entities/document.entity.js';
import { GovernanceController } from './governance.controller.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([GovernanceBody, BodyMember, Meeting, MeetingAttachment, DocCategory, Document]),
    CacheModule,
    MarkdownModule,
    ConfigModule,
  ],
  controllers: [GovernanceController],
})
export class GovernanceModule {}
