import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfigModule } from '../config/config.module.js';
import { Post } from '../database/entities/post.entity.js';
import { LibraryItem } from '../database/entities/library-item.entity.js';
import { Meeting } from '../database/entities/meeting.entity.js';
import { BeneficiaryPost } from '../database/entities/beneficiary-post.entity.js';
import { BodyMember } from '../database/entities/body-member.entity.js';
import { Partner } from '../database/entities/partner.entity.js';
import { LibraryDocument } from '../database/entities/library-document.entity.js';
import { PreviewController } from './preview.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([Post, LibraryItem, Meeting, BeneficiaryPost, BodyMember, Partner, LibraryDocument]), ConfigModule],
  controllers: [PreviewController],
})
export class PreviewModule {}
