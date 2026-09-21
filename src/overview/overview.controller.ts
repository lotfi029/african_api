import { Controller, Get } from '@nestjs/common';
import { ApiCookieAuth } from '@nestjs/swagger';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { AuditLog } from '../database/entities/audit-log.entity.js';

const RECENT_ACTIVITY_LIMIT = 20;

interface CollectionCount {
  collection: string;
  total: number;
  published: number;
}

/**
 * FR-M-08 (7.7, SHOULD): "editors see a dashboard overview with counts ...
 * and recent changes." No @Roles() — SessionGuard already requires a
 * session, and RolesGuard is opt-in (crud.factory.ts's remove() comment),
 * so any authenticated role, editor included, can read this by default,
 * matching FR-M-08's own wording.
 *
 * The recent-changes feed deliberately does not reuse audit.controller.ts's
 * shape or route: that controller is class-level admin-only (B0-4) because
 * it exposes actorId, ip_hash and full before/after diffs — several of
 * which carry PII (a contact message's email, a user's name/email in a
 * `users` diff). Handing that same shape to every editor here would undo
 * B0-4 through a side door. This projects each row down to entityType,
 * action, entityLabel and createdAt — enough for "X was published 2 hours
 * ago", nothing B0-4 was written to keep from an editor.
 */
@Controller('admin/overview')
@ApiCookieAuth()
export class OverviewController {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    @InjectRepository(AuditLog) private readonly auditRepo: Repository<AuditLog>,
  ) {}

  @Get()
  async get(): Promise<{ collections: CollectionCount[]; recentActivity: Partial<AuditLog>[] }> {
    const [collections, recentActivity] = await Promise.all([this.collectionCounts(), this.recentActivity()]);
    return { collections, recentActivity };
  }

  /**
   * Driven by TypeORM's own entity metadata rather than a hand-maintained
   * list of collections: every entity carrying an `isPublished` column is,
   * by construction, one of the CRUD kernel's publishable collections (13
   * of them today — cache-tag-registry.ts's comment counts 14 kernel
   * collections in total, and `redirects` is the one with no publish
   * concept). A newly added publishable collection shows up here the next
   * time the app boots; nothing here needs updating to match it.
   */
  private async collectionCounts(): Promise<CollectionCount[]> {
    const results: CollectionCount[] = [];
    for (const meta of this.dataSource.entityMetadatas) {
      const column = meta.columns.find((c) => c.propertyName === 'isPublished');
      if (!column) continue;

      // Table/column names come from TypeORM's own metadata, never from
      // request input, so interpolating them is safe — there is no
      // parameter placeholder for an identifier.
      const [row] = await this.dataSource.query<{ total: string; published: string | null }[]>(
        `SELECT COUNT(*) AS total, SUM(CASE WHEN \`${column.databaseName}\` = 1 THEN 1 ELSE 0 END) AS published FROM \`${meta.tableName}\``,
      );
      // I-5/7.6 precedent: dataSource.query returns COUNT/SUM as strings, not numbers.
      results.push({ collection: meta.tableName, total: Number(row.total), published: Number(row.published ?? 0) });
    }
    return results.sort((a, b) => a.collection.localeCompare(b.collection));
  }

  private async recentActivity(): Promise<Partial<AuditLog>[]> {
    return this.auditRepo.find({
      select: { id: true, entityType: true, action: true, entityLabel: true, createdAt: true },
      order: { createdAt: 'DESC' },
      take: RECENT_ACTIVITY_LIMIT,
    });
  }
}
