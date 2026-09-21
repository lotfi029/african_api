import { Controller } from '@nestjs/common';
import { CrudController } from '../common/crud/crud.factory.js';
import { Channel } from '../database/entities/channel.entity.js';
import { createChannelSchema, updateChannelSchema } from './dto/channel.dto.js';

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
}) {}
