import { Body, Controller, Delete, Get, Param, Patch, Req } from '@nestjs/common';
import { ApiCookieAuth } from '@nestjs/swagger';
import { UsersService } from './users.service.js';
import { UpdateUserDto } from './dto/update-user.dto.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import type { RequestContext } from '../common/request-context.js';
import { auditUser } from './audit-user.js';

/**
 * Account creation, admin-set password and resend-invite live in
 * `auth/admin-users.controller.ts` (same `admin/users` prefix): they need
 * AuthService, and AuthModule already imports this module. RolesGuard is
 * registered globally (AuthModule); `@Roles('admin')` here just supplies the
 * metadata it reads.
 */
@Controller('admin/users')
@Roles('admin')
@ApiCookieAuth()
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get()
  findAll() {
    return this.usersService.findAll();
  }

  @Get(':id')
  findOne(@Param('id') id: string) {
    return this.usersService.findOneForAdmin(id);
  }

  @Patch(':id')
  async update(@Param('id') id: string, @Body() dto: UpdateUserDto, @Req() req: RequestContext) {
    const { before, after } = await this.usersService.update(req.user!.id, id, dto);
    req.auditContext = {
      action: 'update',
      entityType: 'users',
      entityId: id,
      entityLabel: after.name,
      before: auditUser(before),
      after: auditUser(after),
    };
    return after;
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req: RequestContext) {
    const snapshot = await this.usersService.remove(req.user!.id, id);
    req.auditContext = {
      action: 'delete',
      entityType: 'users',
      entityId: id,
      entityLabel: snapshot.name,
      before: auditUser(snapshot),
    };
    return { deleted: true };
  }
}
