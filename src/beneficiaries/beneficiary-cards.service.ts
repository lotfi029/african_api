import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { MarkdownService } from '../common/markdown/markdown.service.js';
import { BeneficiaryPost } from '../database/entities/beneficiary-post.entity.js';
import { BeneficiaryPostAttachment } from '../database/entities/beneficiary-post-attachment.entity.js';
import { toPublicAsset } from '../media/public-media-asset.js';
import { toPublicBeneficiaryCard, type PublicBeneficiaryCard } from './public-beneficiary.js';

/** docs/41 §3.7: card text derived from the body when the editor left the excerpt empty. */
const EXCERPT_LENGTH = 220;

/**
 * Turns a page of posts into public cards — shared by `GET /beneficiaries`
 * and `GET /home` (the home teaser), so both resolve covers, counts and
 * excerpts identically.
 *
 * The per-post extras cost ONE query for the whole page, never one per card:
 * all the page's attachments (with their assets) in a single `post_id IN
 * (…)`, from which both the first-image cover fallback and the per-kind
 * counts are worked out in memory. A page holds at most 48 posts × 20
 * attachments.
 */
@Injectable()
export class BeneficiaryCardsService {
  constructor(
    @InjectRepository(BeneficiaryPostAttachment) private readonly attachmentRepo: Repository<BeneficiaryPostAttachment>,
    private readonly markdown: MarkdownService,
  ) {}

  /**
   * `posts` must be loaded with `relations: { coverAsset: true }`.
   * `preloaded`: the posts' attachments (asset joined, in display order) when
   * the caller already has them — the detail route does — to skip the query.
   */
  async cards(posts: BeneficiaryPost[], preloaded?: BeneficiaryPostAttachment[]): Promise<PublicBeneficiaryCard[]> {
    if (posts.length === 0) return [];

    const attachments = preloaded ?? (await this.attachmentsFor(posts.map((p) => p.id)));
    const byPost = new Map<string, BeneficiaryPostAttachment[]>();
    for (const a of attachments) {
      const list = byPost.get(a.postId);
      if (list) list.push(a);
      else byPost.set(a.postId, [a]);
    }

    return posts.map((post) => {
      const own = byPost.get(post.id) ?? [];
      const firstImage = own.find((a) => a.asset?.kind === 'image')?.asset;
      return toPublicBeneficiaryCard(post, {
        excerptAr: this.excerpt(post.excerptAr, post.bodyAr),
        excerptEn: this.excerpt(post.excerptEn, post.bodyEn),
        coverAsset: toPublicAsset(post.coverAsset ?? firstImage),
        attachmentCounts: {
          image: own.filter((a) => a.asset?.kind === 'image').length,
          pdf: own.filter((a) => a.asset?.kind === 'pdf').length,
        },
      });
    });
  }

  /** Attachments of the given posts, asset joined, in display order. */
  attachmentsFor(postIds: string[]): Promise<BeneficiaryPostAttachment[]> {
    return this.attachmentRepo.find({
      where: { postId: In(postIds) },
      relations: { asset: true },
      order: { postId: 'ASC', sortOrder: 'ASC', id: 'ASC' },
    });
  }

  private excerpt(stored: string | null, body: string | null): string | null {
    if (stored && stored.trim()) return stored;
    return this.markdown.toPlainText(body, EXCERPT_LENGTH) || null;
  }
}
