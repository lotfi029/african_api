import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MediaAsset } from '../database/entities/media-asset.entity.js';
import { repairMojibake } from './upload-name.js';

/**
 * One-time-in-effect repair of file names stored garbled before uploads were
 * decoded as UTF-8 (upload-name.ts). Runs on every boot but changes only names
 * that are unmistakably mojibake, so a second run finds nothing. A failure is
 * logged and never stops the API from starting.
 */
@Injectable()
export class MediaNameRepairService implements OnApplicationBootstrap {
  private readonly logger = new Logger(MediaNameRepairService.name);

  constructor(@InjectRepository(MediaAsset) private readonly assetRepo: Repository<MediaAsset>) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      const rows = await this.assetRepo.find({ select: { id: true, originalName: true } });
      let fixed = 0;
      for (const row of rows) {
        const repaired = repairMojibake(row.originalName);
        if (repaired !== row.originalName) {
          await this.assetRepo.update({ id: row.id }, { originalName: repaired });
          fixed++;
        }
      }
      if (fixed > 0) this.logger.log(`Repaired ${fixed} garbled file name(s) (UTF-8 read as Latin-1)`);
    } catch (err) {
      this.logger.error('File-name repair skipped', err instanceof Error ? err.stack : String(err));
    }
  }
}
