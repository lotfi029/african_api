import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { SiteSettings } from '../database/entities/site-settings.entity.js';
import { Stat } from '../database/entities/stat.entity.js';
import { AboutItem } from '../database/entities/about-item.entity.js';
import { Post } from '../database/entities/post.entity.js';
import { Product } from '../database/entities/product.entity.js';
import { Partner } from '../database/entities/partner.entity.js';
import { Channel } from '../database/entities/channel.entity.js';
import { Language } from '../database/entities/language.entity.js';
import { LibraryItem } from '../database/entities/library-item.entity.js';
import { LibraryDocument } from '../database/entities/library-document.entity.js';
import { Document } from '../database/entities/document.entity.js';
import { Meeting } from '../database/entities/meeting.entity.js';
import { BodyMember } from '../database/entities/body-member.entity.js';
import { BeneficiaryPost } from '../database/entities/beneficiary-post.entity.js';
import { BeneficiariesModule } from '../beneficiaries/beneficiaries.module.js';
import { MarkdownModule } from '../common/markdown/markdown.module.js';
import { HomeService } from './home.service.js';
import { HomeController } from './home.controller.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      SiteSettings,
      Stat,
      AboutItem,
      Post,
      Product,
      Partner,
      Channel,
      Language,
      LibraryItem,
      LibraryDocument,
      Document,
      Meeting,
      BodyMember,
      BeneficiaryPost,
    ]),
    CacheModule,
    BeneficiariesModule,
    // Doc 45 §E5: the donate note is Markdown, rendered and sanitised on read.
    MarkdownModule,
  ],
  controllers: [HomeController],
  providers: [HomeService],
})
export class HomeModule {}
