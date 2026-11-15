import { ApiProperty, ApiSchema } from '@nestjs/swagger';
import type { LibraryDocument, LibraryDocumentType } from '../database/entities/library-document.entity.js';
import { toPublicAsset, PublicMediaAssetSchema, type PublicMediaAsset } from '../media/public-media-asset.js';

/**
 * A book or file as anonymous visitors see it. `url` is what the card opens:
 * the uploaded PDF's `/files/:publicId` path when there is one, otherwise the
 * editor's external link. `isExternal` tells the frontend to open it in a new
 * tab. The Ar/En pairs are collapsed by LocaleInterceptor like everywhere else.
 */
export interface PublicLibraryDocument {
  id: string;
  type: LibraryDocumentType;
  slug: string;
  titleAr: string;
  titleEn: string | null;
  descriptionAr: string | null;
  descriptionEn: string | null;
  authorAr: string | null;
  authorEn: string | null;
  languageCode: string | null;
  coverAsset: PublicMediaAsset | null;
  fileAsset: PublicMediaAsset | null;
  externalUrl: string | null;
  url: string | null;
  isExternal: boolean;
  sortOrder: number;
}

export function toPublicLibraryDocument(doc: LibraryDocument): PublicLibraryDocument {
  const fileAsset = toPublicAsset(doc.fileAsset);
  const url = fileAsset ? `/files/${fileAsset.publicId}` : doc.externalUrl;
  return {
    id: doc.id,
    type: doc.type,
    slug: doc.slug,
    titleAr: doc.titleAr,
    titleEn: doc.titleEn,
    descriptionAr: doc.descriptionAr,
    descriptionEn: doc.descriptionEn,
    authorAr: doc.authorAr,
    authorEn: doc.authorEn,
    languageCode: doc.languageCode,
    coverAsset: toPublicAsset(doc.coverAsset),
    fileAsset,
    externalUrl: doc.externalUrl,
    url,
    isExternal: !fileAsset && !!doc.externalUrl && /^https?:\/\//i.test(doc.externalUrl),
    sortOrder: doc.sortOrder,
  };
}

/** The OpenAPI shape of `PublicLibraryDocument` (before LocaleInterceptor collapses the pairs). */
@ApiSchema({ name: 'PublicLibraryDocument' })
export class PublicLibraryDocumentSchema implements PublicLibraryDocument {
  @ApiProperty()
  id: string;
  @ApiProperty({ enum: ['book', 'file'] })
  type: LibraryDocumentType;
  @ApiProperty()
  slug: string;
  @ApiProperty()
  titleAr: string;
  @ApiProperty({ type: String, nullable: true })
  titleEn: string | null;
  @ApiProperty({ type: String, nullable: true })
  descriptionAr: string | null;
  @ApiProperty({ type: String, nullable: true })
  descriptionEn: string | null;
  @ApiProperty({ type: String, nullable: true })
  authorAr: string | null;
  @ApiProperty({ type: String, nullable: true })
  authorEn: string | null;
  @ApiProperty({ type: String, nullable: true })
  languageCode: string | null;
  @ApiProperty({ type: PublicMediaAssetSchema, nullable: true })
  coverAsset: PublicMediaAsset | null;
  @ApiProperty({ type: PublicMediaAssetSchema, nullable: true })
  fileAsset: PublicMediaAsset | null;
  @ApiProperty({ type: String, nullable: true })
  externalUrl: string | null;
  @ApiProperty({ type: String, nullable: true, description: '/files/:publicId for an uploaded PDF, else the external link.' })
  url: string | null;
  @ApiProperty({ description: 'True when url points off-site (open in a new tab).' })
  isExternal: boolean;
  @ApiProperty()
  sortOrder: number;
}
