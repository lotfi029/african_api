import { describe, expect, it, vi } from 'vitest';
import { SiteSettingsController } from './site-settings.controller.js';
import type { SiteSettings } from '../database/entities/site-settings.entity.js';
import type { RequestContext } from '../common/request-context.js';

const OLD = 'https://www.youtube.com/watch?v=AAAAAAAAAAA';
const NEW = 'https://www.youtube.com/watch?v=BBBBBBBBBBB';

function setup(
  row: Partial<SiteSettings>,
  downloaded: string | null = '99',
  assetKind = 'image',
) {
  const entity = {
    id: '1',
    heroTitleAr: 'عنوان',
    videoTitleAr: 'فيديو',
    introSourceUrl: OLD,
    introSourceType: 'youtube',
    introEmbedUrl: 'https://www.youtube-nocookie.com/embed/AAAAAAAAAAA',
    introCoverAssetId: '5',
    ...row,
  } as SiteSettings;
  const repo = {
    findOne: vi.fn(async () => entity),
    save: vi.fn(async (e: SiteSettings) => e),
    manager: { query: vi.fn(async () => []) },
  };
  const cache = { purgeTag: vi.fn() };
  const artwork = { downloadFirst: vi.fn(async () => downloaded) };
  const dataSource = {
    query: vi.fn(async () => [{ id: '7', kind: assetKind, alt_ar: 'بديل' }]),
  };
  const ctrl = new SiteSettingsController(
    repo as never,
    cache as never,
    artwork as never,
    dataSource as never,
  );
  const req = { user: { id: '1' } } as RequestContext;
  return { ctrl, repo, artwork, req };
}

describe('SiteSettingsController hero video thumbnail (016)', () => {
  it('fetches the new YouTube thumbnail when the link changes', async () => {
    const { ctrl, artwork, req } = setup({});
    const out = await ctrl.update(
      { introSourceUrl: NEW, introCoverAssetId: '5' },
      req,
    );
    expect(artwork.downloadFirst).toHaveBeenCalledWith(
      [
        'https://i.ytimg.com/vi/BBBBBBBBBBB/maxresdefault.jpg',
        'https://i.ytimg.com/vi/BBBBBBBBBBB/hqdefault.jpg',
      ],
      '1',
      'فيديو',
    );
    expect(out.introCoverAssetId).toBe('99');
  });

  it('keeps an image the editor picked in the same save', async () => {
    const { ctrl, artwork, req } = setup({});
    const out = await ctrl.update(
      { introSourceUrl: NEW, introCoverAssetId: '7' },
      req,
    );
    expect(artwork.downloadFirst).not.toHaveBeenCalled();
    expect(out.introCoverAssetId).toBe('7');
  });

  it('does not download again when the link is unchanged', async () => {
    const { ctrl, artwork, req } = setup({});
    await ctrl.update(
      { introSourceUrl: OLD, introCoverAssetId: '5', heroTitleAr: 'جديد' },
      req,
    );
    expect(artwork.downloadFirst).not.toHaveBeenCalled();
  });

  it('keeps the current thumbnail when the download fails', async () => {
    const { ctrl, req } = setup({}, null);
    const out = await ctrl.update(
      { introSourceUrl: NEW, introCoverAssetId: '5' },
      req,
    );
    expect(out.introCoverAssetId).toBe('5');
  });

  it('clears the thumbnail on null', async () => {
    const { ctrl, req } = setup({});
    const out = await ctrl.update(
      { introSourceUrl: OLD, introCoverAssetId: null },
      req,
    );
    expect(out.introCoverAssetId).toBeNull();
  });

  it('refuses a PDF as the thumbnail', async () => {
    const { ctrl, req } = setup({}, '99', 'pdf');
    await expect(
      ctrl.update({ introCoverAssetId: '7' }, req),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('refresh: 409 without a YouTube link, 502 when the download fails', async () => {
    const noLink = setup({ introSourceUrl: null, introSourceType: null });
    await expect(
      noLink.ctrl.refreshIntroCover(noLink.req),
    ).rejects.toMatchObject({ status: 409 });
    const failing = setup({}, null);
    await expect(
      failing.ctrl.refreshIntroCover(failing.req),
    ).rejects.toMatchObject({ status: 502 });
    const ok = setup({});
    expect((await ok.ctrl.refreshIntroCover(ok.req)).introCoverAssetId).toBe(
      '99',
    );
  });
});
