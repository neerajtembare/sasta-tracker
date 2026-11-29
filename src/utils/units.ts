export type UnitSystem = 'metric' | 'imperial';

export const UNIT_STORAGE_KEY = 'throttlelog_unit_system';
const LEGACY_UNIT_STORAGE_KEY = 'sasta_unit_system';

export interface MigratedStorageWriteOptions {
  key: string;
  value: string;
  legacyKey?: string;
}

/**
 * Reads a primary `throttlelog_*` key from localStorage, migrating any legacy `sasta_*` key once.
 * Also self-heals corrupted entries where `newKey` literally stored `legacyKey` due to an older argument-order bug.
 */
export function readMigratedStorageKey(newKey: string, legacyKey: string): string | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const val = localStorage.getItem(newKey);
    if (val !== null) {
      if (legacyKey && val === legacyKey) {
        localStorage.removeItem(newKey);
      } else {
        return val;
      }
    }
    const oldVal = localStorage.getItem(legacyKey);
    if (oldVal !== null) {
      localStorage.setItem(newKey, oldVal);
      localStorage.removeItem(legacyKey);
      return oldVal;
    }
  } catch {}
  return null;
}

/**
 * Persists a value under `key` and cleans up any deprecated `legacyKey`.
 * Accepts a named options object so callers cannot transpose `value` and `legacyKey`.
 */
export function writeMigratedStorageKey({ key, value, legacyKey }: MigratedStorageWriteOptions): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(key, value);
    if (legacyKey) {
      localStorage.removeItem(legacyKey);
    }
  } catch {}
}

/**
 * Removes both a primary storage key and its deprecated legacy key.
 */
export function removeMigratedStorageKey(key: string, legacyKey?: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(key);
    if (legacyKey) {
      localStorage.removeItem(legacyKey);
    }
  } catch {}
}

export function getStoredUnitSystem(): UnitSystem {
  return 'metric';
}

export function setStoredUnitSystem(_unit: UnitSystem): void {
  writeMigratedStorageKey({
    key: UNIT_STORAGE_KEY,
    value: 'metric',
    legacyKey: LEGACY_UNIT_STORAGE_KEY,
  });
}

/**
 * Formats seconds cleanly into human-readable riding durations (e.g. "1h 35m", "42m", "0m")
 * without "95m" overflow or "1h 60m" rounding bugs.
 */
export function formatDurationSummary(totalSeconds: number): string {
  const safeSec = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const totalMins = Math.floor(safeSec / 60);
  if (totalMins < 1) {
    return safeSec > 0 ? '< 1m' : '0m';
  }
  const hrs = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hrs > 0) {
    return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
  }
  return `${mins}m`;
}

/**
 * Formats seconds for stat tiles/badges: "—" when <= 0/invalid, "<N>s" under 60s, otherwise "Xh Ym".
 */
export function formatCompactDuration(sec: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '—';
  if (sec < 60) return `${Math.round(sec)}s`;
  return formatDurationSummary(sec);
}

/**
 * Formats elapsed seconds as a live timer clock ("MM:SS" or "H:MM:SS").
 */
export function formatTimerClock(totalSeconds: number): string {
  const safeSec = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const m = Math.floor(safeSec / 60);
  const s = safeSec % 60;
  const h = Math.floor(m / 60);
  if (h > 0) return `${h}:${(m % 60).toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

/**
 * Formats a latitude or longitude axis with proper Math.abs + N/S/E/W hemisphere sign.
 */
export function formatCoordAxis(val: number, axis: 'lat' | 'lon', decimals: number = 4): string {
  if (!Number.isFinite(val)) return '—';
  const hemi = axis === 'lat' ? (val >= 0 ? 'N' : 'S') : (val >= 0 ? 'E' : 'W');
  return `${Math.abs(val).toFixed(decimals)}° ${hemi}`;
}

/**
 * Parses a timestamp or Date safely, returning epoch ms or null when invalid.
 */
export function parseSafeTimestampMs(value?: number | string | Date | null): number | null {
  if (value === undefined || value === null || value === '') return null;
  const ms = value instanceof Date ? value.getTime() : new Date(value).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Returns non-negative elapsed seconds between two timestamps, or null if either is invalid.
 */
export function getSafeElapsedSeconds(
  startTime?: number | string | Date | null,
  endTime?: number | string | Date | null
): number | null {
  const startMs = parseSafeTimestampMs(startTime);
  const endMs = parseSafeTimestampMs(endTime);
  if (startMs === null || endMs === null) return null;
  return Math.max(0, (endMs - startMs) / 1000);
}

/**
 * Safely formats a timestamp or Date without ever displaying "Invalid Date".
 */
export function formatSafeTime(
  value: number | string | Date | undefined | null,
  options: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit' },
  fallback: string = '—'
): string {
  const ms = parseSafeTimestampMs(value);
  if (ms === null) return fallback;
  return new Date(ms).toLocaleTimeString([], options);
}

export function formatSafeDateTime(
  value: number | string | Date | undefined | null,
  fallback: string = '—'
): string {
  const ms = parseSafeTimestampMs(value);
  if (ms === null) return fallback;
  return new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatSafeDate(
  value: number | string | Date | undefined | null,
  locales?: string | string[],
  options?: Intl.DateTimeFormatOptions,
  fallback: string = 'Unknown Date'
): string {
  const ms = parseSafeTimestampMs(value);
  if (ms === null) return fallback;
  return new Date(ms).toLocaleDateString(locales, options);
}

/**
 * Escapes untrusted text for safe HTML interpolation inside Leaflet tooltips/icons.
 */
export function escapeHtml(str?: string | null): string {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const HEX_COLOR_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * Validates that a peer/profile color is a strict hex literal before interpolating into HTML styles.
 */
export function sanitizeHexColor(color?: string | null, fallback: string = '#ffe600'): string {
  const trimmed = typeof color === 'string' ? color.trim() : '';
  return HEX_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

/**
 * Restricts dynamic DOM/Leaflet CSS identifiers (e.g. marker class names) to safe characters.
 */
export function sanitizeCssIdentifier(value?: string | null, fallback: string = 'item'): string {
  const cleaned = typeof value === 'string' ? value.replace(/[^a-zA-Z0-9_-]/g, '') : '';
  return cleaned || fallback;
}

/**
 * Speed helper (standardized on km/h)
 */
export function convertSpeed(kmh: number, _unit: UnitSystem = 'metric'): { value: number; unit: string } {
  return {
    value: Math.round(kmh * 10) / 10,
    unit: 'km/h',
  };
}

export function formatSpeed(kmh: number, _unit: UnitSystem = 'metric', decimals: number = 0): string {
  const converted = convertSpeed(kmh);
  return `${converted.value.toFixed(decimals)} ${converted.unit}`;
}

/**
 * Distance helper (standardized on km)
 */
export function convertDistance(km: number, _unit: UnitSystem = 'metric'): { value: number; unit: string } {
  return {
    value: Math.round(km * 10) / 10,
    unit: 'km',
  };
}

export function formatDistance(km: number, _unit: UnitSystem = 'metric', decimals: number = 1): string {
  const converted = convertDistance(km);
  return `${converted.value.toFixed(decimals)} ${converted.unit}`;
}

/**
 * Elevation helper (standardized on m)
 */
export function convertElevation(m: number | null, _unit: UnitSystem = 'metric'): { value: number | null; unit: string } {
  if (m === null || isNaN(m)) {
    return { value: null, unit: 'm' };
  }
  return {
    value: Math.round(m),
    unit: 'm',
  };
}

export function formatElevation(m: number | null, _unit: UnitSystem = 'metric'): string {
  const converted = convertElevation(m);
  if (converted.value === null) return '—';
  return `${converted.value} ${converted.unit}`;
}

/**
 * Fuel volume helper (standardized on L)
 */
export function convertFuelVolume(liters: number, _unit: UnitSystem = 'metric'): { value: number; unit: string } {
  return {
    value: Math.round(liters * 100) / 100,
    unit: 'L',
  };
}

/**
 * Fuel economy helper (standardized on km/L)
 */
export function convertFuelEconomy(kmpl: number, _unit: UnitSystem = 'metric'): { value: number; unit: string } {
  return {
    value: Math.round(kmpl * 10) / 10,
    unit: 'km/L',
  };
}
