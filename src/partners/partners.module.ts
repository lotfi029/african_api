import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { MarkdownModule } from '../common/markdown/markdown.module.js';
import { ConfigModule } from '../config/config.module.js';
import { Partner } from '../database/entities/partner.entity.js';
import { SiteSettings } from '../database/entities/site-settings.entity.js';
import { PartnersController } from './partners.controller.js';
import { PartnersPublicController } from './partners-public.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([Partner, SiteSettings]), CacheModule, MarkdownModule, ConfigModule],
  controllers: [PartnersController, PartnersPublicController],
})
export class PartnersModule {}
