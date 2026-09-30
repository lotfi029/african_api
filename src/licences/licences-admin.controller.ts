import { Body, Controller, Delete, Param, Patch, Post as HttpPost, Req } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { CrudController, assertAltTextReady } from '../common/crud/crud.factory.js';
import { CacheService } from '../cache/cache.service.js';
import { Licence } from '../database/entities/licence.entity.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import type { RequestContext } from '../common/request-context.js';
import {
  CreateLicenceDto,
  PublishLicenceDto,
  UpdateLicenceDto,
  createLicenceSchema,
  updateLicenceSchema,
} from './dto/licence.dto.js';

/** A licence is published with its document, never without (ta3lom-api's rule). */
function assertHasDocument(licence: Pick<Licence, 'assetId'>): void {
  if (!licence.assetId) {
    throw new ProblemException(409, ErrorCode.PUBLISH_BLOCKED, 'Attach the licence document before publishing', { field: 'assetId' });
  }
}

const BaseLicencesController = CrudController<Licence>({
  path: 'admin/licences',
  entity: Licence,
  createDto: createLicenceSchema,
  updateDto: updateLicenceSchema,
  publishable: true,
  sortable: true,
  searchable: ['titleAr', 'titleEn', 'number'],
  // `licensing`: the public routes' tag. `home` and `site_settings`: the
  // primary licence's number and issuer are written through to site_settings,
  // which /home serves.
  extraPurgeTags: ['licensing', 'home', 'site_settings'],
  label: (l) => l.titleAr,
  publishRules: assertHasDocument,
});

/**
 * Admin CRUD for the association's licences (doc 45 §E2), ported from
 * ta3lom-api's licenses.service.ts:
 *
 * 1. publishing needs the document (`PUBLISH_BLOCKED`, `field: 'assetId'`) —
 *    on create too, which the kernel's publishRules alone would skip;
 * 2. at most one primary: becoming primary clears every other row's flag;
 * 3. the primary stays primary until another replaces it — un-marking or
 *    deleting it is `PRIMARY_REQUIRED`;
 * 4. the primary's number and issuer are written through to site_settings,
 *    so the footer, the contact page and /home keep reading one place.
 *
 * Every write that touches primacy runs in one transaction that first locks
 * the site_settings row: that row always exists and the write-through changes
 * it anyway, so two concurrent "make primary" requests are serialised even
 * when the licences table is empty (a lock on licences rows would not be).
 */
@Controller('admin/licences')
export class LicencesAdminController extends BaseLicencesController {
  constructor(
    @InjectRepository(Licence) repo: Repository<Licence>,
    cache: CacheService,
    @InjectDataSource() dataSource: DataSource,
  ) {
    super(repo, cache, dataSource);
  }

  @HttpPost()
  override async create(@Body() dto: CreateLicenceDto, @Req() req: RequestContext): Promise<Licence> {
    await this.validateAsset(dto.assetId);
    await assertAltTextReady(this.dataSource, dto as unknown as Record<string, unknown>);
    const draft = this.repo.create(dto as Partial<Licence>);
    if (draft.isPublished) assertHasDocument(draft);

    const saved = await this.dataSource.transaction(async (manager) => {
      await lockSettings(manager);
      if (dto.sortOrder === undefined) {
        const [{ maxOrder }] = await manager.query<{ maxOrder: number | string | null }[]>('SELECT MAX(sort_order) AS maxOrder FROM licences');
        draft.sortOrder = Number(maxOrder ?? 0) + 1;
      }
      if (draft.isPrimary) await clearPrimary(manager);
      const saved = await manager.save(Licence, draft);
      if (saved.isPrimary) await writeThrough(manager, saved);
      return saved;
    });

    this.purge();
    req.auditContext = { action: 'create', entityType: this.entityType, entityId: saved.id, entityLabel: saved.titleAr, after: saved };
    return saved;
  }

  @Patch(':id')
  override async update(@Param('id') id: string, @Body() dto: UpdateLicenceDto, @Req() req: RequestContext): Promise<Licence> {
    await this.validateAsset(dto.assetId);
    await assertAltTextReady(this.dataSource, dto as unknown as Record<string, unknown>);

    const { saved, before } = await this.dataSource.transaction(async (manager) => {
      await lockSettings(manager);
      const current = await this.findLocked(manager, id);
      const before = { ...current };
      if (current.isPrimary && dto.isPrimary === false) throw primaryRequired('Make another licence primary instead of un-marking this one');

      Object.assign(current, dto);
      if (current.isPublished) assertHasDocument(current);

      const becomesPrimary = current.isPrimary && !before.isPrimary;
      if (becomesPrimary) await clearPrimary(manager);
      const saved = await manager.save(Licence, current);
      const shownFieldsChanged =
        saved.number !== before.number || saved.issuerAr !== before.issuerAr || saved.issuerEn !== before.issuerEn;
      if (saved.isPrimary && (becomesPrimary || shownFieldsChanged)) await writeThrough(manager, saved);
      return { saved, before };
    });

    this.purge();
    req.auditContext = { action: 'update', entityType: this.entityType, entityId: id, entityLabel: saved.titleAr, before, after: saved };
    return saved;
  }

  @Patch(':id/publish')
  override async publish(@Param('id') id: string, @Body() dto: PublishLicenceDto, @Req() req: RequestContext): Promise<Licence> {
    if (dto.isPublished ?? true) {
      // An image document needs Arabic alt text, the same rule as covers.
      const current = await this.findOrNotFound(id);
      await assertAltTextReady(this.dataSource, { assetId: current.assetId });
    }
    return super.publish(id, dto, req);
  }

  /** Makes this licence the primary one and writes its number and issuer through to site_settings. */
  @Patch(':id/primary')
  async makePrimary(@Param('id') id: string, @Req() req: RequestContext): Promise<Licence> {
    const saved = await this.dataSource.transaction(async (manager) => {
      await lockSettings(manager);
      const current = await this.findLocked(manager, id);
      await clearPrimary(manager);
      current.isPrimary = true;
      const saved = await manager.save(Licence, current);
      await writeThrough(manager, saved);
      return saved;
    });

    this.purge();
    req.auditContext = {
      action: 'update',
      entityType: this.entityType,
      entityId: id,
      entityLabel: saved.titleAr,
      after: { isPrimary: true, number: saved.number },
    };
    return saved;
  }

  // Overriding `remove` drops the kernel's decorators — both re-applied here
  // (crud.factory.ts, B0-4).
  @Roles('admin')
  @Delete(':id')
  override async remove(@Param('id') id: string, @Req() req: RequestContext): Promise<{ deleted: true }> {
    const snapshot = await this.dataSource.transaction(async (manager) => {
      await lockSettings(manager);
      const current = await this.findLocked(manager, id);
      if (current.isPrimary) throw primaryRequired('Make another licence primary before deleting this one');
      const snapshot = { ...current };
      await manager.remove(Licence, current);
      return snapshot;
    });

    this.purge();
    req.auditContext = { action: 'delete', entityType: this.entityType, entityId: id, entityLabel: snapshot.titleAr, before: snapshot };
    return { deleted: true };
  }

  private async findLocked(manager: EntityManager, id: string): Promise<Licence> {
    const licence = await manager.findOne(Licence, { where: { id }, lock: { mode: 'pessimistic_write' } });
    if (!licence) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Not found');
    return licence;
  }

  /** A bad document reference is a 4xx naming the field, not a foreign-key 500. */
  private async validateAsset(assetId: string | null | undefined): Promise<void> {
    if (!assetId) return;
    const rows: { kind: string }[] = await this.dataSource.query('SELECT kind FROM media_assets WHERE id = ? LIMIT 1', [assetId]);
    if (rows.length === 0) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Document file not found', { field: 'assetId' });
    if (rows[0].kind !== 'pdf' && rows[0].kind !== 'image') {
      throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, 'The document must be a PDF or an image', { field: 'assetId' });
    }
  }
}

function primaryRequired(title: string): ProblemException {
  return new ProblemException(409, ErrorCode.PRIMARY_REQUIRED, title, { field: 'isPrimary' });
}

async function lockSettings(manager: EntityManager): Promise<void> {
  await manager.query('SELECT id FROM site_settings WHERE id = 1 FOR UPDATE');
}

async function clearPrimary(manager: EntityManager): Promise<void> {
  await manager.query('UPDATE licences SET is_primary = 0 WHERE is_primary = 1');
}

/**
 * The primary licence is the single source of truth for the number and
 * issuer the rest of the site shows: an empty issuer clears the authority
 * too, rather than leaving an older one next to a new number.
 */
async function writeThrough(manager: EntityManager, licence: Licence): Promise<void> {
  await manager.query('UPDATE site_settings SET licence_no = ?, authority_ar = ?, authority_en = ? WHERE id = 1', [
    licence.number,
    licence.issuerAr || null,
    licence.issuerEn || null,
  ]);
}
