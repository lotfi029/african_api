import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { MarkdownModule } from '../common/markdown/markdown.module.js';
import { ConfigModule } from '../config/config.module.js';
import { BeneficiaryPost } from '../database/entities/beneficiary-post.entity.js';
import { BeneficiaryPostAttachment } from '../database/entities/beneficiary-post-attachment.entity.js';
import { BeneficiariesAdminController } from './beneficiaries-admin.controller.js';
import { BeneficiaryAttachmentsController } from './beneficiary-attachments.controller.js';
import { BeneficiariesPublicController } from './beneficiaries-public.controller.js';
import { BeneficiaryCardsService } from './beneficiary-cards.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([BeneficiaryPost, BeneficiaryPostAttachment]), CacheModule, MarkdownModule, ConfigModule],
  controllers: [BeneficiariesAdminController, BeneficiaryAttachmentsController, BeneficiariesPublicController],
  providers: [BeneficiaryCardsService],
  // /home shows a teaser of the latest posts and builds its cards the same way.
  exports: [BeneficiaryCardsService],
})
export class BeneficiariesModule {}
