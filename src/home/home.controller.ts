import { Controller, Get, UseInterceptors } from '@nestjs/common';
import { SkipThrottle } from '@nestjs/throttler';
import { Public } from '../auth/decorators/public.decorator.js';
import { CacheInterceptor } from '../cache/cache.interceptor.js';
import { CacheTags } from '../cache/cache-tags.decorator.js';
import { CacheKeyParams } from '../cache/cache-key-params.decorator.js';
import { HomeService } from './home.service.js';

// B1-1: skips the global throttle, same reasoning as
// library-public.controller.ts — one cached, no-per-caller-cost read.
@Controller('home')
@SkipThrottle()
export class HomeController {
  constructor(private readonly homeService: HomeService) {}

  @Public()
  @Get()
  @UseInterceptors(CacheInterceptor)
  @CacheTags('home')
  // 30-backend-finishing-prompt.md §2.3: this route reads no query params
  // at all — declared explicitly so a stray query string can never widen
  // its cache key (see cache.interceptor.ts's history of exactly that).
  @CacheKeyParams()
  get() {
    return this.homeService.getHome();
  }
}
