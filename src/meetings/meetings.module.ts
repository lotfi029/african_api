import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { Meeting } from '../database/entities/meeting.entity.js';
import { MeetingAttachment } from '../database/entities/meeting-attachment.entity.js';
import { MeetingsController } from './meetings.controller.js';
import { MeetingAttachmentsController } from './meeting-attachments.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([Meeting, MeetingAttachment]), CacheModule],
  controllers: [MeetingsController, MeetingAttachmentsController],
})
export class MeetingsModule {}
