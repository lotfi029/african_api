import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { Licence } from '../database/entities/licence.entity.js';
import { LicencesAdminController } from './licences-admin.controller.js';
import { LicencesPublicController } from './licences-public.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([Licence]), CacheModule],
  controllers: [LicencesAdminController, LicencesPublicController],
})
export class LicencesModule {}
