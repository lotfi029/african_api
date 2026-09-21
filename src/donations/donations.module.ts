import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Donation } from '../database/entities/donation.entity.js';
import { ConfigModule } from '../config/config.module.js';
import { DonationsController, AdminDonationsController } from './donations.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([Donation]), ConfigModule],
  controllers: [DonationsController, AdminDonationsController],
})
export class DonationsModule {}
