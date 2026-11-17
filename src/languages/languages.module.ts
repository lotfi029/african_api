import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '../cache/cache.module.js';
import { Language } from '../database/entities/language.entity.js';
import { LibraryItem } from '../database/entities/library-item.entity.js';
import { LibraryDocument } from '../database/entities/library-document.entity.js';
import { LanguagesController } from './languages.controller.js';
import { LanguagesPublicController } from './languages-public.controller.js';

@Module({
  imports: [TypeOrmModule.forFeature([Language, LibraryItem, LibraryDocument]), CacheModule],
  controllers: [LanguagesController, LanguagesPublicController],
})
export class LanguagesModule {}
