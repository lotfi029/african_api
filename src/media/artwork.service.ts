import { Injectable, Logger } from '@nestjs/common';
import { MediaService, MAX_IMAGE_BYTES } from './media.service.js';

/** I-5: providers whose artwork URL `download` is allowed to fetch — anything else returns null. */
const ARTWORK_ALLOWED_HOSTS = new Set([
  'i.ytimg.com',
  'i.scdn.co',
  'sndcdn.com',
]);
const ARTWORK_ALLOWED_SUFFIX = '.sndcdn.com';
const ARTWORK_FETCH_TIMEOUT_MS = 5000;

export function isAllowedArtworkHost(hostname: string): boolean {
  return (
    ARTWORK_ALLOWED_HOSTS.has(hostname) ||
    hostname.endsWith(ARTWORK_ALLOWED_SUFFIX)
  );
}

/**
 * FR-L-14: provider artwork is copied into media_assets, never hot-linked.
 * Shared by library items (their cover) and site settings (the hero video's
 * thumbnail). Failure is never fatal: callers get null and keep what they had.
 *
 * I-5 hardening: host allow-list (a resolver-supplied URL, but still an
 * outbound fetch to an address this process doesn't control), no more
 * than one redirect hop (B1-6), a 5s timeout covering both fetches, and
 * a streamed size cap instead of buffering an unbounded response with
 * `arrayBuffer()`.
 */
@Injectable()
export class ArtworkService {
  private readonly logger = new Logger(ArtworkService.name);

  constructor(private readonly mediaService: MediaService) {}

  /** The first candidate that downloads, as a media asset id; null when none does. */
  async downloadFirst(
    urls: readonly string[],
    uploaderId: string,
    altAr: string,
  ): Promise<string | null> {
    for (const url of urls) {
      const id = await this.download(url, uploaderId, altAr);
      if (id) return id;
    }
    return null;
  }

  async download(
    url: string,
    uploaderId: string,
    altAr: string,
  ): Promise<string | null> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (!isAllowedArtworkHost(parsed.hostname)) return null;

    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      ARTWORK_FETCH_TIMEOUT_MS,
    );
    try {
      let res = await fetch(parsed, {
        redirect: 'manual',
        signal: controller.signal,
      });

      // B1-6: `redirect: 'manual'` means a 3xx comes back as a normal
      // response (Node's fetch, unlike a browser's, does not opaque-filter
      // it — status and headers are readable) rather than being followed,
      // so a provider that redirects its artwork (SoundCloud/Spotify, in
      // practice — YouTube serves i.ytimg.com directly and never hit this)
      // silently produced no cover on every item, with nothing logged to
      // say why. One hop only, and the target host is re-validated against
      // the same allow-list before it's fetched — an artwork URL redirecting
      // to an arbitrary host is not a hop worth following blindly.
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        const redirectTarget = location
          ? safeResolveRedirect(location, parsed)
          : null;
        if (!redirectTarget || !isAllowedArtworkHost(redirectTarget.hostname)) {
          this.logger.warn(
            `Artwork redirect skipped (disallowed or missing target): ${url} -> ${location ?? '(no Location header)'}`,
          );
          return null;
        }
        res = await fetch(redirectTarget, {
          redirect: 'manual',
          signal: controller.signal,
        });
      }

      if (!res.ok || !res.body) return null;

      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_IMAGE_BYTES) {
          await reader.cancel();
          return null;
        }
        chunks.push(value);
      }

      const buffer = Buffer.concat(chunks);
      const { asset } = await this.mediaService.upload(
        buffer,
        'cover.jpg',
        uploaderId,
        altAr,
      );
      return asset.id;
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }
}

function safeResolveRedirect(location: string, base: URL): URL | null {
  try {
    return new URL(location, base);
  } catch {
    return null;
  }
}
