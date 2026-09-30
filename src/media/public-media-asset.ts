import { ApiProperty, ApiSchema } from '@nestjs/swagger';
import type { MediaAsset } from '../database/entities/media-asset.entity.js';

/**
 * The subset of `MediaAsset` safe to serve to anonymous visitors. Drops
 * `storageKey` (an on-disk path), `checksumSha256`, `originalName` and
 * `uploadedBy` — none of which the public site needs and none of which
 * should be readable by anyone who isn't an editor (B0-0/B0-3). `altAr`/
 * `altEn` stay as a pair so `LocaleInterceptor` still collapses them into
 * `alt`.
 *
 * Shared by every public controller that joins a `MediaAsset` relation
 * (news, library, governance, home) — one projection, not one per caller.
 */
export interface PublicMediaAsset {
  id: string;
  publicId: string;
  kind: MediaAsset['kind'];
  mimeType: string;
  sizeBytes: number;
  widthPx: number | null;
  heightPx: number | null;
  /** Doc 45 §B1: whether /files/:publicId/thumb|card|full exist — always true for an image, true for a PDF once its preview is uploaded. */
  previewReady: boolean;
  altAr: string | null;
  altEn: string | null;
}

/**
 * Doc 48: the OpenAPI shape of `PublicMediaAsset`. openapi.json declares no
 * response bodies, so this asset shape, `previewReady` included, was
 * listed nowhere. `MediaController` registers it with `@ApiExtraModels`,
 * which adds it to `components.schemas` without claiming it as the
 * response of any endpoint (the admin routes return the fuller row). Keep
 * it in step with the interface above: `implements` fails the build if a
 * field is missing here.
 */
@ApiSchema({ name: 'PublicMediaAsset' })
export class PublicMediaAssetSchema implements PublicMediaAsset {
  @ApiProperty({ description: 'Numeric id, as a string (BIGINT).' })
  id: string;
  @ApiProperty({ description: 'UUID used in /files/:publicId URLs.' })
  publicId: string;
  @ApiProperty({ enum: ['image', 'pdf'] })
  kind: MediaAsset['kind'];
  @ApiProperty()
  mimeType: string;
  @ApiProperty()
  sizeBytes: number;
  @ApiProperty({ type: Number, nullable: true, description: 'Pixel width of the original; null for a PDF.' })
  widthPx: number | null;
  @ApiProperty({ type: Number, nullable: true, description: 'Pixel height of the original; null for a PDF.' })
  heightPx: number | null;
  @ApiProperty({ description: 'Whether /files/:publicId/thumb|card|full exist: always true for an image, true for a PDF once its page-1 preview is uploaded.' })
  previewReady: boolean;
  @ApiProperty({ type: String, nullable: true })
  altAr: string | null;
  @ApiProperty({ type: String, nullable: true })
  altEn: string | null;
}

export function toPublicAsset(asset: MediaAsset | null | undefined): PublicMediaAsset | null {
  if (!asset) return null;
  return {
    id: asset.id,
    publicId: asset.publicId,
    kind: asset.kind,
    mimeType: asset.mimeType,
    sizeBytes: asset.sizeBytes,
    widthPx: asset.widthPx,
    heightPx: asset.heightPx,
    previewReady: asset.previewReady,
    altAr: asset.altAr,
    altEn: asset.altEn,
  };
}
