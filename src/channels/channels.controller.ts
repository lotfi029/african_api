import { Body, Controller, Param, Patch, Req } from '@nestjs/common';
import { CrudController } from '../common/crud/crud.factory.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import type { RequestContext } from '../common/request-context.js';
import { Channel } from '../database/entities/channel.entity.js';
import { channelRuleViolation, normaliseChannel } from './channel-icons.js';
import { PublishChannelDto, createChannelSchema, updateChannelSchema } from './dto/channel.dto.js';

/** Fields a change to which re-runs the doc 49 §4.3 rules. */
const RULE_FIELDS = ['type', 'value', 'url', 'icon'];

/** Doc 49 §4.3: 400 VALIDATION_FAILED naming the field, like a zod failure would. */
function assertChannelRules(c: Channel): void {
  const violation = channelRuleViolation(c);
  if (violation) {
    throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, violation.message, { field: violation.field });
  }
}

/** `?type=phone|whatsapp|email|address|hours|social` filters for free. */
@Controller('admin/channels')
export class ChannelsController extends CrudController<Channel>({
  path: 'admin/channels',
  entity: Channel,
  createDto: createChannelSchema,
  updateDto: updateChannelSchema,
  publishable: true,
  sortable: true,
  searchable: ['labelAr', 'labelEn', 'value'],
  extraPurgeTags: ['home'],
  label: (c) => c.labelAr,
  // Doc 49 §4.3: the type/value/url rules run on write only — on a create,
  // when one of those fields changes, or when the row is being published. A
  // row saved before the rules is never refused on read or on an unrelated
  // edit (relabel, reorder); the integrity report lists it instead.
  validate: (c, dto, ctx) => {
    if (!ctx.isCreate && !ctx.publishing && !RULE_FIELDS.some((f) => f in dto)) return;
    assertChannelRules(c);
    normaliseChannel(c);
  },
}) {
  @Patch(':id/publish')
  override async publish(@Param('id') id: string, @Body() dto: PublishChannelDto, @Req() req: RequestContext): Promise<Channel> {
    // Same default as the kernel: a missing `isPublished` means "publish".
    if (dto.isPublished ?? true) assertChannelRules(await this.findOrNotFound(id));
    return super.publish(id, dto, req);
  }
}
