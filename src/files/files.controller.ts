import { Controller, Get, Inject, Logger, Param, Query, Req, Res } from '@nestjs/common';
import { ApiQuery } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Response } from 'express';
import { pipeline } from 'node:stream';
import { open, type FileHandle } from 'node:fs/promises';
import path from 'node:path';
import { MediaService } from '../media/media.service.js';
import { Public } from '../auth/decorators/public.decorator.js';
import { LazySession } from '../auth/decorators/lazy-session.decorator.js';
import type { RequestContext } from '../common/request-context.js';
import { readString } from '../common/query/list-params.js';
import { ENV } from '../config/env.tokens.js';
import type { Env } from '../config/env.js';
import { fileNotFound, type FileNotFoundDetails } from './file-not-found.js';

/**
 * Nothing is ever served from a public bucket URL (D-07): these two routes
 * stream from disk so content-type, caching and download counting stay
 * under our control. Public ids are UUIDs, not sequential — not
 * enumerable. That is not, by itself, an authorisation control (see H5
 * below) — it only means the URL can't be guessed, not that possessing it
 * should grant permanent access regardless of the owning row's publish
 * state.
 *
 * B1-1: the global 100/min throttle used to apply here too. A single
 * 24-cover library page is 24+ of these requests; two or three page views
 * in a minute started returning 429 for images. These are read-only asset
 * fetches with no per-caller cost worth rate-limiting the way login/contact
 * are.
 *
 * 26-backend-code-review.md H5: an asset attached only to unpublished rows
 * (or referenced by no row at all) is now served only to a signed-in
 * caller, with `Cache-Control: private, no-store` instead of the
 * year-long immutable header — anyone else gets 404, indistinguishable
 * from a genuinely missing asset. `SessionGuard`'s optional resolution on
 * `@Public()` routes (see its own comment) is what makes `req.user` still
 * available here without requiring a session for the common case (a
 * published asset, fetched anonymously).
 *
 * AFRICA-PERF-2.1: @LazySession() — the session is looked up only when the
 * answer matters (an asset that is not publicly readable, or a PDF download
 * that must not be counted for an editor), and the asset/variant rows come
 * from MediaService's memo. A 20-thumbnail media grid went from 60-80 queries
 * on the pool to a handful, so the admin's real API calls stop waiting behind it.
 */
const EXTENSION_BY_MIME: Record<string, string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
};

@Controller('files')
@SkipThrottle()
@LazySession()
export class FilesController {
  private readonly logger = new Logger(FilesController.name);

  constructor(
    private readonly mediaService: MediaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @ApiQuery({
    name: 'inline',
    required: false,
    type: String,
    description: 'Pass 1 to open a PDF in the browser instead of downloading it. Ignored for images.',
  })
  @ApiQuery({ name: 'download', required: false, type: String, description: 'Pass 1 to download the file, whatever its kind. Wins over inline.' })
  @ApiQuery({
    name: 'name',
    required: false,
    type: String,
    description: 'Download file name (letters, digits and "-" kept, max 80). Only used when the file is sent as a download.',
  })
  @Public()
  @Get(':publicId')
  async streamOriginal(
    @Param('publicId') publicId: string,
    @Query() query: Record<string, unknown>,
    @Req() req: RequestContext,
    @Res() res: Response,
  ): Promise<void> {
    const asset = await this.mediaService.findForServing(publicId);
    if (!asset) throw this.notFound(req, publicId, 'original', 'asset-missing');

    const isPrivate = await this.gatePublication(asset.id, req);
    if (isPrivate === 'deny') throw this.notFound(req, publicId, 'original', 'publication-denied');

    // B1-3: only PDFs (`documents` rows) have a download_count to bump —
    // this used to run, awaited, on every image request too: a blocking
    // write matching nothing, on the hottest read route in the API. Now
    // scoped to the kind that can actually match, and fired without
    // awaiting it so a slow write never delays the response.
    // Doc 48: only an anonymous read is a public download. A signed-in
    // (editor/admin) read is not: the admin's "Create missing previews"
    // fetches every PDF through here to render page 1, and an editor
    // previewing a document is not a visitor either.
    if (asset.kind === 'pdf') {
      await req.resolveSession?.();
      if (!req.user) void this.mediaService.incrementDownloadCount(publicId);
    }

    // docs/41 §3.6: a PDF downloads by default; `?inline=1` (the post page's
    // "View" button, opened in a new tab) shows it in the browser instead.
    // Doc 45 §E2: `?download=1` forces a download for any kind (a licence can
    // be an image), and wins over `inline`. Without either, an image has no
    // disposition — it is shown inline anyway.
    const download = readString(query, 'download') === '1';
    const disposition = download ? 'attachment' : asset.kind !== 'pdf' ? null : readString(query, 'inline') === '1' ? 'inline' : 'attachment';
    await this.sendFile(
      res,
      asset.storageKey,
      asset.mimeType,
      disposition,
      isPrivate === 'allow-private',
      this.filename(asset.publicId, asset.mimeType, readString(query, 'name')),
      false,
      { requestId: req.id, publicId, variant: 'original' },
    );
  }

  /**
   * Doc 45 §E2: `?name=` lets a download carry the licence's title instead of
   * the public id. Only letters (any script), digits and `-` survive, capped
   * at 80 characters, and only in the header — never a path. The plain
   * `filename=` stays ASCII (the public id when the name has no ASCII to
   * keep); `filename*=` carries the full UTF-8 name for Arabic titles
   * (RFC 6266 / 5987). `original_name` is still never used (B0-0).
   */
  private filename(publicId: string, mimeType: string, name: string | undefined): { ascii: string; utf8?: string } {
    const ext = EXTENSION_BY_MIME[mimeType] ?? 'bin';
    const slug = (name ?? '')
      .normalize('NFC')
      .replace(/[^\p{L}\p{N}-]+/gu, '-')
      .replace(/-{2,}/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 80)
      .replace(/-$/, '');
    if (!slug) return { ascii: `${publicId}.${ext}` };
    const ascii = slug.replace(/[^A-Za-z0-9-]+/g, '').replace(/^-+|-+$/g, '');
    return { ascii: `${ascii || publicId}.${ext}`, utf8: `${slug}.${ext}` };
  }

  @Public()
  @Get(':publicId/:variant')
  async streamVariant(
    @Param('publicId') publicId: string,
    @Param('variant') variant: string,
    @Req() req: RequestContext,
    @Res() res: Response,
  ): Promise<void> {
    const asset = await this.mediaService.findForServing(publicId);
    if (!asset) throw this.notFound(req, publicId, variant, 'asset-missing');

    const isPrivate = await this.gatePublication(asset.id, req);
    if (isPrivate === 'deny') throw this.notFound(req, publicId, variant, 'publication-denied');

    const found = await this.mediaService.findVariantForServing(asset.id, variant);
    if (!found) throw this.notFound(req, publicId, variant, 'variant-row-missing');

    // Doc 45 §B1: a PDF's variants are its preview, which an editor can
    // replace under the same URL — an hour's cache, not a year's immutable one.
    await this.sendFile(res, found.storageKey, 'image/webp', null, isPrivate === 'allow-private', undefined, asset.kind === 'pdf', {
      requestId: req.id,
      publicId,
      variant,
    });
  }

  /** AFRICA-FIX H1: one log line per 404, naming the reason; the response is unchanged. */
  private notFound(req: RequestContext, publicId: string, variant: string, reason: FileNotFoundDetails['reason']) {
    return fileNotFound(this.logger, this.env.NODE_ENV, { requestId: req.id, publicId, variant, reason });
  }

  /**
   * `'allow-public'` — the asset is publicly readable, serve with the
   * normal immutable cache header. `'allow-private'` — not publicly
   * readable, but the caller is signed in, so serve it anyway with
   * `no-store` (an editor previewing an unpublished attachment, or an
   * admin who has the link from the dashboard). `'deny'` — not publicly
   * readable and no session: 404, indistinguishable from a missing asset.
   */
  private async gatePublication(assetId: string, req: RequestContext): Promise<'allow-public' | 'allow-private' | 'deny'> {
    if (await this.mediaService.isPubliclyReadable(assetId)) return 'allow-public';
    await req.resolveSession?.();
    if (req.user) return 'allow-private';
    return 'deny';
  }

  private async sendFile(
    res: Response,
    storageKey: string,
    mimeType: string,
    disposition: 'attachment' | 'inline' | null,
    isPrivate: boolean,
    filename?: { ascii: string; utf8?: string },
    replaceable = false,
    where?: Pick<FileNotFoundDetails, 'requestId' | 'publicId' | 'variant'>,
  ): Promise<void> {
    // Doc 45 review: checked before any header is set. A missing file used to
    // get the year-long immutable header and then a 404 from the stream error
    // below, which a browser or Hostinger's cache could keep for a year. Thrown
    // instead, it goes through the global filter, which sends no-store.
    const fullPath = path.join(this.env.STORAGE_ROOT, storageKey);
    const missing = () => ({ ...(where ?? { requestId: undefined, publicId: '', variant: '' }), reason: 'file-missing' as const, storageKey });
    // AFRICA-PERF-2.2: opened here, not just stat'ed, so the stream below
    // reads from a handle that already exists — a file removed after this
    // point can no longer fail mid-response.
    let handle: FileHandle | undefined;
    try {
      handle = await open(fullPath, 'r');
      if (!(await handle.stat()).isFile()) throw new Error('not a file');
    } catch {
      await handle?.close().catch(() => undefined);
      throw fileNotFound(this.logger, this.env.NODE_ENV, missing());
    }

    res.setHeader('Content-Type', mimeType);
    res.setHeader(
      'Cache-Control',
      isPrivate ? 'private, no-store' : replaceable ? 'public, max-age=3600' : 'public, max-age=31536000, immutable',
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (disposition) {
      // The filename is the asset's public id or the caller's sanitised
      // `?name=`, never `original_name`, which is deliberately not public (B0-0).
      let header: string = disposition;
      if (filename) header += `; filename="${filename.ascii}"`;
      if (filename?.utf8) header += `; filename*=UTF-8''${encodeURIComponent(filename.utf8)}`;
      res.setHeader('Content-Disposition', header);
    }
    if (disposition === 'inline') {
      // main.ts's helmet CSP (`object-src 'none'`, `default-src 'self'`) is meant
      // for API responses and blocks browsers' built-in PDF viewers. A PDF
      // response is never rendered as HTML (nosniff above), so drop the policy
      // for this response only.
      res.removeHeader('Content-Security-Policy');
    }
    // AFRICA-PERF-2.2: pipeline(), not .pipe(): when the browser cancels (fast
    // scrolling, a closed tab) .pipe() left the read stream and its file
    // handle open; enough of those and the process hits EMFILE. pipeline()
    // destroys both sides on either error, and the stream closes the handle.
    pipeline(handle.createReadStream(), res, (err) => {
      if (!err) return;
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ERR_STREAM_PREMATURE_CLOSE') return; // the client went away: normal
      this.logger.warn(`file stream failed: ${code ?? err.message}`);
    });
  }
}
