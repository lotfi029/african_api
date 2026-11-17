import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { ApiCookieAuth, ApiExtraModels, ApiQuery } from '@nestjs/swagger';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import type { Response } from 'express';
import { ASSET_PUBLIC_MEMO_TAGS, MAX_IMAGE_BYTES, MAX_PDF_BYTES, MediaService } from './media.service.js';
import { MediaIntegrityService, type IntegrityReport } from './media-integrity.service.js';
import { SetAltTextDto } from './dto/set-alt-text.dto.js';
import { PublicMediaAssetSchema } from './public-media-asset.js';
import { CacheService } from '../cache/cache.service.js';
import { declarePurger } from '../cache/cache-tag-registry.js';
import { readPageLimit } from '../common/query/list-params.js';
import type { RequestContext } from '../common/request-context.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';

// Outer guard (P7 step 1); MediaService enforces the real per-kind caps
// (images 5 MB, PDFs 10 MB) after magic-byte detection. AFRICA-PERF-2.7: was
// 20 MB, so up to twice the largest allowed file sat in memory before being
// refused. Multer's 413 already reads «… PDF up to 10 MB» in the admin.
const MULTIPART_BODY_LIMIT = MAX_PDF_BYTES;
const DEFAULT_LIMIT = 20;
const logoFixSchema = z.object({ trim: z.boolean().optional(), removeBackground: z.boolean().optional() }).strict();
const MAX_LIMIT = 100;

@Controller('admin/media')
@ApiCookieAuth()
@ApiExtraModels(PublicMediaAssetSchema)
export class MediaController {
  constructor(
    private readonly mediaService: MediaService,
    private readonly integrityService: MediaIntegrityService,
    private readonly cache: CacheService,
  ) {
    // Alt text can appear on any public surface that renders this asset —
    // image bytes are immutable by publicId (no purge needed there), but an
    // alt-text correction is an accessibility fix (NFR-04) and was stale for
    // a full TTL on every one of these before this edit. Doc 45: a PDF
    // preview changes `previewReady` on the same surfaces.
    declarePurger(...ASSET_PUBLIC_MEMO_TAGS);
  }

  @ApiQuery({ name: 'page', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: String })
  @Get()
  async list(@Query() query: Record<string, unknown>) {
    const { page, limit, offset, beyondMaxOffset } = readPageLimit(query, { defaultLimit: DEFAULT_LIMIT, maxLimit: MAX_LIMIT });
    // 30-backend-finishing-prompt.md §2.5 (task 5): report the real total
    // rather than 0 — see audit.controller.ts's identical comment. The
    // file library is explicitly "the collection that grows without
    // bound" (this method's own doc comment below), making it one of the
    // more likely places for a client to actually run past the last page.
    if (beyondMaxOffset) {
      const total = await this.mediaService.count();
      return { data: [], total, page, limit };
    }
    const { data, total } = await this.mediaService.list(offset, limit);
    return { data, total, page, limit };
  }

  @Post()
  // defParamCharset: multer reads the filename as Latin-1 by default, which
  // turned every Arabic name into «Ø§Ù……» (upload-name.ts).
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MULTIPART_BODY_LIMIT }, defParamCharset: 'utf8' }))
  async upload(
    @UploadedFile() file: Express.Multer.File,
    @Req() req: RequestContext,
    @Res({ passthrough: true }) res: Response,
  ) {
    // B1-10: `file` is undefined when the multipart body has no `file`
    // part (or a different field name) — `file.buffer` used to throw a raw
    // TypeError there, which the global filter maps to an opaque 500 for
    // what is really a 400. `?.length` also catches a zero-byte upload,
    // which would otherwise reach fileTypeFromBuffer and fail with the
    // less accurate "Unsupported file type".
    if (!file?.buffer?.length) {
      throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, 'A file is required — send it as the multipart field "file"');
    }
    const { asset, wasExisting } = await this.mediaService.upload(file.buffer, file.originalname, req.user!.id);
    if (wasExisting) {
      // A checksum collision returns the existing asset, not an error
      // (trap 4) — 200, not the default 201, since nothing was created.
      res.status(200);
    } else {
      req.auditContext = {
        action: 'upload',
        entityType: 'media_assets',
        entityId: asset.id,
        entityLabel: asset.originalName,
        after: { kind: asset.kind, sizeBytes: asset.sizeBytes },
      };
    }
    return asset;
  }

  /** Partner logo checks for one image asset (library & partners redesign). */
  @Get(':id/logo-check')
  logoCheck(@Param('id') id: string) {
    return this.mediaService.logoReport(id);
  }

  /**
   * Makes a fixed copy of a logo — `{ trim?: boolean, removeBackground?: boolean }`
   * — as a new asset, and returns it with its own logo report.
   */
  @Post(':id/logo-fix')
  async logoFix(@Param('id') id: string, @Body() body: unknown, @Req() req: RequestContext) {
    const parsed = logoFixSchema.safeParse(body ?? {});
    if (!parsed.success || (!parsed.data.trim && !parsed.data.removeBackground)) {
      throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, 'Choose at least one fix: trim or removeBackground');
    }
    const asset = await this.mediaService.fixLogoAsset(id, { trim: !!parsed.data.trim, removeBackground: !!parsed.data.removeBackground }, req.user!.id);
    req.auditContext = { action: 'create', entityType: 'media_assets', entityId: asset.id, entityLabel: asset.originalName, after: { fixedFrom: id, ...parsed.data } };
    return { asset, report: await this.mediaService.logoReport(asset.id) };
  }

  @Patch(':id')
  async setAltText(@Param('id') id: string, @Body() dto: SetAltTextDto, @Req() req: RequestContext) {
    const asset = await this.mediaService.setAltText(id, dto.altAr, dto.altEn ?? null);
    for (const tag of ASSET_PUBLIC_MEMO_TAGS) this.cache.purgeTag(tag);
    req.auditContext = {
      action: 'update',
      entityType: 'media_assets',
      entityId: id,
      entityLabel: asset.originalName,
      after: { altAr: asset.altAr, altEn: asset.altEn },
    };
    return asset;
  }

  /**
   * Doc 45 §B1: the admin's browser renders page 1 of a PDF with pdf.js and
   * uploads it here; it becomes the PDF's own thumb/card/full variants.
   * Public list payloads carry `previewReady`, hence the same purge as an
   * alt-text edit.
   */
  @Put(':id/preview')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_IMAGE_BYTES }, defParamCharset: 'utf8' }))
  async setPreview(@Param('id') id: string, @UploadedFile() file: Express.Multer.File, @Req() req: RequestContext) {
    if (!file?.buffer?.length) {
      throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, 'A file is required — send it as the multipart field "file"');
    }
    const asset = await this.mediaService.setPdfPreview(id, file.buffer);
    for (const tag of ASSET_PUBLIC_MEMO_TAGS) this.cache.purgeTag(tag);
    req.auditContext = {
      action: 'update',
      entityType: 'media_assets',
      entityId: id,
      entityLabel: asset.originalName,
      after: { previewReady: true },
    };
    return asset;
  }

  /**
   * Doc 45 §B3: which assets and variants have no file on disk, and what uses
   * them — the list to work through before deleting dead fixture rows.
   * Read-only; cached for ten minutes, purged by any media write.
   */
  @Roles('admin')
  @Get('integrity')
  integrity(): Promise<IntegrityReport> {
    return this.integrityService.report();
  }

  // B0-4: admin-only, not class-level — editors must keep list/upload/
  // setAltText or they cannot attach images at all (the alt-text gate in
  // crud.factory.ts requires them to upload and set alt text first).
  @Roles('admin')
  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req: RequestContext) {
    const asset = await this.mediaService.remove(id);
    req.auditContext = {
      action: 'delete',
      entityType: 'media_assets',
      entityId: id,
      entityLabel: asset.originalName,
      before: { kind: asset.kind, originalName: asset.originalName },
    };
    return { deleted: true };
  }
}
