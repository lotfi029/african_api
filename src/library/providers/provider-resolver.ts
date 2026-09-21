/**
 * Provider resolver (decision D-12, 13-backend-build-plan.md P8).
 *
 * Pure, framework-agnostic functions: recognise a pasted YouTube / SoundCloud
 * / Spotify link, extract a stable identifier, and — on request — call the
 * platform's oEmbed endpoint once for title/artwork. This module makes no
 * NestJS assumptions so it can be imported directly by the P3 seed generator
 * (which resolves its dev-fixture links at migration-generation time) and
 * wrapped by a thin NestJS service later without duplicating the logic.
 *
 * Resolve on write, never on read (trap 18): nothing here is safe to call
 * from a public GET handler.
 */

export type ProviderType = 'youtube' | 'soundcloud' | 'spotify';

export interface ResolvedProvider {
  sourceType: ProviderType;
  providerRef: string;
  embedUrl: string;
  /** URL with tracking parameters stripped, safe to store as source_url. */
  canonicalUrl: string;
}

export interface OEmbedResult {
  title: string | null;
  artworkUrl: string | null;
  /**
   * YouTube and Spotify oEmbed do not return duration; SoundCloud's oEmbed
   * response does not either. Always null here — left to the editor
   * (13-backend-build-plan.md P8).
   */
  durationSeconds: null;
}

export interface Resolution {
  provider: ResolvedProvider;
  oembed: OEmbedResult | null;
}

// Match first, then call the network — a bad URL never costs a request.
const YOUTUBE_RE =
  /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/;
const SPOTIFY_RE =
  /(?:open\.spotify\.com\/(?:intl-\w+\/)?|spotify:)(track|episode|show|album)[/:]([\w]+)/;
const SOUNDCLOUD_RE = /^https?:\/\/(?:www\.|m\.)?soundcloud\.com\/[\w-]+\/[\w-]+/;

/** SoundCloud's oEmbed <iframe> src carries the real numeric track id (trap 16). */
const SOUNDCLOUD_TRACK_ID_RE = /api\.soundcloud\.com(?:%2F|\/)tracks(?:%2F|\/)(\d+)/;

/**
 * Recognises the platform and extracts a stable identifier from whatever
 * form the editor pasted (trap 19: tracking parameters like `?si=`, `&list=`
 * are discarded, not stored). Returns null for an unrecognised link — the
 * caller maps that to UNSUPPORTED_PROVIDER.
 *
 * SoundCloud is the exception: the URL alone only confirms the shape
 * (owner/track-slug); the real provider_ref can only come from oEmbed
 * (the slug is not an identifier — the owner can rename a track), so
 * `providerRef` and `embedUrl` are left blank here and filled by
 * `resolveProvider`.
 */
export function matchProviderUrl(rawUrl: string): ResolvedProvider | null {
  const youtube = rawUrl.match(YOUTUBE_RE);
  if (youtube) {
    const ref = youtube[1];
    return {
      sourceType: 'youtube',
      providerRef: ref,
      embedUrl: `https://www.youtube-nocookie.com/embed/${ref}`,
      canonicalUrl: `https://www.youtube.com/watch?v=${ref}`,
    };
  }

  const spotify = rawUrl.match(SPOTIFY_RE);
  if (spotify) {
    const [, kind, id] = spotify;
    const ref = `${kind}/${id}`;
    return {
      sourceType: 'spotify',
      providerRef: ref,
      embedUrl: `https://open.spotify.com/embed/${ref}`,
      canonicalUrl: `https://open.spotify.com/${ref}`,
    };
  }

  if (SOUNDCLOUD_RE.test(rawUrl)) {
    return {
      sourceType: 'soundcloud',
      providerRef: '',
      embedUrl: '',
      canonicalUrl: rawUrl.split('?')[0],
    };
  }

  return null;
}

function oembedEndpoint(provider: ResolvedProvider): string {
  const url = encodeURIComponent(provider.canonicalUrl);
  switch (provider.sourceType) {
    case 'youtube':
      return `https://www.youtube.com/oembed?url=${url}&format=json`;
    case 'soundcloud':
      return `https://soundcloud.com/oembed?url=${url}&format=json`;
    case 'spotify':
      return `https://open.spotify.com/oembed?url=${url}`;
  }
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/** 3-second timeout, one retry; failure is not fatal — returns null, never throws. */
async function fetchOEmbed(provider: ResolvedProvider, timeoutMs: number): Promise<unknown | null> {
  const endpoint = oembedEndpoint(provider);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchWithTimeout(endpoint, timeoutMs);
      if (!res.ok) continue;
      return await res.json();
    } catch {
      // fall through to retry, then give up
    }
  }
  return null;
}

/**
 * Full resolution: match the URL, then call oEmbed once. Never throws —
 * an unrecognised link returns null (UNSUPPORTED_PROVIDER at the caller); a
 * failed oEmbed call returns a Resolution with `oembed: null` so the row can
 * still be saved as a draft (13-backend-build-plan.md P8).
 */
export async function resolveProvider(
  rawUrl: string,
  opts: { timeoutMs?: number } = {},
): Promise<Resolution | null> {
  const matched = matchProviderUrl(rawUrl);
  if (!matched) return null;

  const timeoutMs = opts.timeoutMs ?? 3000;
  const raw = await fetchOEmbed(matched, timeoutMs);
  if (!raw || typeof raw !== 'object') {
    return { provider: matched, oembed: null };
  }

  const body = raw as Record<string, unknown>;
  let provider = matched;

  if (matched.sourceType === 'soundcloud') {
    const html = typeof body.html === 'string' ? body.html : '';
    const idMatch = html.match(SOUNDCLOUD_TRACK_ID_RE);
    if (!idMatch) {
      // oEmbed responded but didn't carry a track id (e.g. a profile page,
      // not a track) — treat as unresolved rather than store a bad ref.
      return { provider: matched, oembed: null };
    }
    const ref = idMatch[1];
    provider = {
      ...matched,
      providerRef: ref,
      embedUrl: `https://w.soundcloud.com/player/?url=api.soundcloud.com/tracks/${ref}`,
    };
  }

  const title = typeof body.title === 'string' ? body.title : null;
  const artworkUrl = typeof body.thumbnail_url === 'string' ? body.thumbnail_url : null;

  return {
    provider,
    oembed: { title, artworkUrl, durationSeconds: null },
  };
}

/**
 * YouTube-specific artwork fallback (trap 17): `maxresdefault.jpg` 404s on
 * older videos. oEmbed already returns a working `thumbnail_url`
 * (`hqdefault.jpg`), so this is only needed if a caller wants to try for the
 * higher-resolution image first.
 */
export function youtubeMaxResUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
}

export function youtubeHqDefaultUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}
