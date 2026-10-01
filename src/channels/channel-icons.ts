import { z } from 'zod';
import type { ChannelType } from '../database/entities/channel.entity.js';

/**
 * Doc 49 §4.1: the channel icon keys — the single source of truth. The web
 * keeps an identical list (african_web, doc 50 §5) with one SVG per key, and
 * its check-contract script compares the two through the `icon` enum in
 * openapi.json. Adding a network = a key here, the same key and an SVG on
 * the web. No migration: `channels.icon` is a VARCHAR, not an ENUM.
 */
export const CHANNEL_ICONS = [
  // messaging
  'whatsapp',
  'telegram',
  'signal',
  'messenger',
  // social
  'facebook',
  'instagram',
  'x',
  'threads',
  'tiktok',
  'snapchat',
  'linkedin',
  'pinterest',
  'reddit',
  'discord',
  'tumblr',
  // video / audio
  'youtube',
  'vimeo',
  'soundcloud',
  'spotify',
  'apple-podcasts',
  'anghami',
  // generic
  'website',
  'phone',
  'email',
  'address',
  'map',
  'hours',
] as const;
export type ChannelIcon = (typeof CHANNEL_ICONS)[number];

const DEFAULT_ICONS: Record<ChannelType, ChannelIcon> = {
  phone: 'phone',
  whatsapp: 'whatsapp',
  email: 'email',
  address: 'address',
  hours: 'hours',
  social: 'website',
};

/** The icon shown when a channel has none stored. */
export function defaultIconFor(type: ChannelType): ChannelIcon {
  return DEFAULT_ICONS[type];
}

/** A stored key that is still on the list, else the type's default — a key removed from the list later never reaches the web. */
export function publicIconFor(type: ChannelType, icon: string | null | undefined): ChannelIcon {
  return icon && (CHANNEL_ICONS as readonly string[]).includes(icon) ? (icon as ChannelIcon) : defaultIconFor(type);
}

/** Phone/WhatsApp: digits and spaces, with an optional leading `+` (`00` also counts as international), plus `( ) -` separators. */
const PHONE_RE = /^\+?[0-9 ()-]{6,30}$/;
/** WhatsApp links need the international form: `+` or `00`, then the country code. */
const INTERNATIONAL_RE = /^(\+|00)[1-9]/;
const emailCheck = z.email();
const MAX_URL = 255;

const digitsOf = (value: string): string => value.replace(/\D/g, '');
const isInternational = (value: string): boolean => INTERNATIONAL_RE.test(value.replace(/[\s()-]/g, ''));
/** `+9665…` and `009665…` → `9665…` (the country code, no prefix). */
const internationalDigits = (value: string): string => digitsOf(value).replace(/^00/, '');

/** `http://` is upgraded; any other scheme is not a link we serve. Returns null when the URL can't be served. */
function httpsUrl(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  const upgraded = /^http:\/\//i.test(trimmed) ? `https://${trimmed.slice(7)}` : trimmed;
  try {
    const url = new URL(upgraded);
    return url.protocol === 'https:' && url.hostname && upgraded.length <= MAX_URL ? upgraded : null;
  } catch {
    return null;
  }
}

interface ChannelFields {
  type: ChannelType;
  value: string | null;
  url: string | null;
}

/**
 * Doc 49 §4.3: the public link, built server-side so the web never guesses.
 * Built from what is stored, whatever it holds — a row saved before the
 * rules existed gets the best link it can, or none.
 */
export function buildChannelHref(c: ChannelFields): string | null {
  const value = c.value?.trim() ?? '';
  switch (c.type) {
    case 'phone':
      return digitsOf(value) ? `tel:${isInternational(value) ? '+' : ''}${internationalDigits(value)}` : null;
    case 'whatsapp':
      if (value && isInternational(value)) return `https://wa.me/${internationalDigits(value)}`;
      // A row from before the rules, with a local number and a hand-made link.
      return /^https:\/\/wa\.me\/\d+$/.test(c.url ?? '') ? c.url : null;
    case 'email':
      return emailCheck.safeParse(value.toLowerCase()).success ? `mailto:${value.toLowerCase()}` : null;
    case 'social':
      return httpsUrl(c.url);
    case 'address':
    case 'hours':
      return null;
  }
}

export interface ChannelRuleViolation {
  field: 'value' | 'url';
  message: string;
}

/** Doc 49 §4.3: the write-time rules, checked against the merged row. Returns the first one broken, or null. */
export function channelRuleViolation(c: ChannelFields): ChannelRuleViolation | null {
  const value = c.value?.trim() ?? '';
  const url = c.url?.trim() ?? '';
  switch (c.type) {
    case 'phone':
      return PHONE_RE.test(value) ? null : { field: 'value', message: 'A phone number: digits, spaces and an optional leading +' };
    case 'whatsapp':
      if (!PHONE_RE.test(value) || !isInternational(value)) {
        return { field: 'value', message: 'A WhatsApp number in international form, starting with + and the country code' };
      }
      return null;
    case 'email':
      return emailCheck.safeParse(value).success ? null : { field: 'value', message: 'A valid email address' };
    case 'social':
      if (!url) return { field: 'url', message: 'A social channel needs its https:// link' };
      return httpsUrl(url) ? null : { field: 'url', message: 'Only https:// links are allowed' };
    case 'address':
    case 'hours':
      return url ? { field: 'url', message: 'This channel type takes no link (the map lives in the site settings location)' } : null;
  }
}

/**
 * Doc 49 §4.3: for the integrity report — whether a stored row is one a save
 * today would refuse or change: a broken rule, or a leftover link on a
 * phone/WhatsApp/email row (a save drops it; the link is built from the
 * value). Such rows are still served; an edit fixes them.
 */
export function storedChannelFailsRules(c: ChannelFields): boolean {
  if (channelRuleViolation(c)) return true;
  const leftoverUrl = (c.type === 'phone' || c.type === 'whatsapp' || c.type === 'email') && !!c.url?.trim();
  const httpSocial = c.type === 'social' && /^http:\/\//i.test(c.url?.trim() ?? '');
  return leftoverUrl || httpSocial;
}

/**
 * Doc 49 §4.3: what is stored once the rules pass — the link of a phone,
 * WhatsApp or email channel is built from its value, so a stored `url` is
 * dropped; an email is lowercased; a social link is upgraded to https.
 */
export function normaliseChannel<C extends ChannelFields>(c: C): void {
  if (c.value != null) c.value = c.value.trim() || null;
  switch (c.type) {
    case 'phone':
    case 'whatsapp':
      c.url = null;
      break;
    case 'email':
      c.url = null;
      c.value = c.value?.toLowerCase() ?? null;
      break;
    case 'social':
      c.url = httpsUrl(c.url);
      break;
    case 'address':
    case 'hours':
      c.url = null;
      break;
  }
}
