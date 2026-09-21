import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ContactMessage } from '../database/entities/contact-message.entity.js';
import { Donation } from '../database/entities/donation.entity.js';
import { SubmissionsController } from './submissions.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([ContactMessage, Donation])],
  controllers: [SubmissionsController],
})
export class SubmissionsModule {}
