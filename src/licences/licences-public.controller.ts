import { Controller, Get, UseInterceptors } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Public } from '../auth/decorators/public.decorator.js';
import { CacheInterceptor } from '../cache/cache.interceptor.js';
import { CacheTags } from '../cache/cache-tags.decorator.js';
import { CacheKeyParams } from '../cache/cache-key-params.decorator.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { Licence } from '../database/entities/licence.entity.js';
import { toPublicLicence, type PublicLicence } from './public-licence.js';

/**
 * The licensing page's data (doc 45 §E2): published licences only, in the
 * editor's order. A handful of rows at most, so no paging.
 */
@Controller('licences')
@SkipThrottle()
export class LicencesPublicController {
  constructor(@InjectRepository(Licence) private readonly repo: Repository<Licence>) {}

  @Public()
  @Get()
  @UseInterceptors(CacheInterceptor)
  @CacheTags('licensing')
  @CacheKeyParams()
  async list(): Promise<{ data: PublicLicence[] }> {
    const rows = await this.repo.find({
      where: { isPublished: true },
      relations: { asset: true },
      order: { sortOrder: 'ASC', id: 'ASC' },
    });
    return { data: rows.map(toPublicLicence) };
  }

  /** The published primary licence, or 404 when there is none yet. */
  @Public()
  @Get('primary')
  @UseInterceptors(CacheInterceptor)
  @CacheTags('licensing')
  @CacheKeyParams()
  async primary(): Promise<PublicLicence> {
    const row = await this.repo.findOne({ where: { isPublished: true, isPrimary: true }, relations: { asset: true } });
    if (!row) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'No published primary licence');
    return toPublicLicence(row);
  }
}
