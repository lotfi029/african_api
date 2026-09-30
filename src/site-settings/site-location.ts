import type { SiteSettings } from '../database/entities/site-settings.entity.js';
import type { SiteLocation } from './dto/site-settings.dto.js';

/**
 * Doc 45 §E4: the six map_* columns as one object, the shape the admin form
 * sends and /home serves — or null until a complete point is set. DECIMAL
 * columns arrive from mysql2 as strings.
 */
export function locationOf(s: SiteSettings): SiteLocation | null {
  if (s.mapLat === null || s.mapLng === null || s.mapZoom === null || !s.mapLabelAr || !s.mapProvider) return null;
  return {
    lat: Number(s.mapLat),
    lng: Number(s.mapLng),
    zoom: s.mapZoom,
    labelAr: s.mapLabelAr,
    labelEn: s.mapLabelEn,
    provider: s.mapProvider,
  };
}
