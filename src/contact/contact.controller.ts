import { Body, Controller, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../auth/decorators/public.decorator.js';
import type { RequestContext } from '../common/request-context.js';
import { ContactService } from './contact.service.js';
import { ContactDto } from './dto/contact.dto.js';

@Controller('contact')
export class ContactController {
  constructor(private readonly contactService: ContactService) {}

  @Public()
  @Throttle({ default: { limit: 3, ttl: 3_600_000 } }) // 3/hour/IP
  @Post()
  submit(@Body() dto: ContactDto, @Req() req: RequestContext) {
    const userAgent = req.headers['user-agent'];
    return this.contactService.submit(dto, req.ipHash ?? null, typeof userAgent === 'string' ? userAgent : null, req.locale);
  }
}
