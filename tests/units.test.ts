import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomShim, resetTestEnvironment } from './domShim.ts';

installDomShim();

import {
  readMigratedStorageKey,
  writeMigratedStorageKey,
  removeMigratedStorageKey,
  formatDurationSummary,
  formatCompactDuration,
  formatTimerClock,
  formatSafeTime,
  formatSafeDate,
  parseSafeTimestampMs,
  getSafeElapsedSeconds,
  escapeHtml,
  sanitizeHexColor,
  sanitizeCssIdentifier,
  convertSpeed,
  convertDistance,
  convertElevation,
  formatSpeed,
  formatDistance,
} from '../src/shared/units.ts';

test('writeMigratedStorageKey writes value under primary key and deletes legacy key', () => {
  resetTestEnvironment();
  localStorage.setItem('sasta_theme', 'light');

  writeMigratedStorageKey({
    key: 'throttlelog_theme',
    value: 'dark',
    legacyKey: 'sasta_theme',
  });

  assert.equal(localStorage.getItem('throttlelog_theme'), 'dark');
  assert.equal(localStorage.getItem('sasta_theme'), null);
  assert.equal(localStorage.getItem('dark'), null);
});

test('readMigratedStorageKey migrates legacy key once and cleans it up', () => {
  resetTestEnvironment();
  localStorage.setItem('sasta_map_layer', 'satellite');

  const val = readMigratedStorageKey('throttlelog_map_layer', 'sasta_map_layer');
  assert.equal(val, 'satellite');
  assert.equal(localStorage.getItem('throttlelog_map_layer'), 'satellite');
  assert.equal(localStorage.getItem('sasta_map_layer'), null);
});

test('readMigratedStorageKey self-heals corrupted sentinel entries matching legacyKey', () => {
  resetTestEnvironment();
  // Simulates leftover corruption produced by earlier positional argument swap
  localStorage.setItem('throttlelog_trailed_rider_id', 'sasta_trailed_rider_id');

  const val = readMigratedStorageKey('throttlelog_trailed_rider_id', 'sasta_trailed_rider_id');
  assert.equal(val, null);
  assert.equal(localStorage.getItem('throttlelog_trailed_rider_id'), null);

  // If a real legacy value existed alongside the poisoned key, preserve and migrate it
  localStorage.setItem('throttlelog_theme', 'sasta_theme');
  localStorage.setItem('sasta_theme', 'light');
  assert.equal(readMigratedStorageKey('throttlelog_theme', 'sasta_theme'), 'light');
  assert.equal(localStorage.getItem('throttlelog_theme'), 'light');
  assert.equal(localStorage.getItem('sasta_theme'), null);
});

test('removeMigratedStorageKey removes both primary and legacy keys', () => {
  resetTestEnvironment();
  localStorage.setItem('throttlelog_trailed_rider_id', 'rider-42');
  localStorage.setItem('sasta_trailed_rider_id', 'rider-old');

  removeMigratedStorageKey('throttlelog_trailed_rider_id', 'sasta_trailed_rider_id');
  assert.equal(localStorage.getItem('throttlelog_trailed_rider_id'), null);
  assert.equal(localStorage.getItem('sasta_trailed_rider_id'), null);
});

test('formatDurationSummary, formatCompactDuration, formatTimerClock, and timestamp guards handle invalid inputs safely', () => {
  assert.equal(formatDurationSummary(0), '0m');
  assert.equal(formatDurationSummary(45), '< 1m');
  assert.equal(formatDurationSummary(3660), '1h 1m');
  assert.equal(formatCompactDuration(0), '—');
  assert.equal(formatCompactDuration(NaN), '—');
  assert.equal(formatCompactDuration(42), '42s');
  assert.equal(formatCompactDuration(125), '2m');
  assert.equal(formatTimerClock(-5), '00:00');
  assert.equal(formatTimerClock(65), '01:05');
  assert.equal(formatTimerClock(3665), '1:01:05');
  assert.equal(formatSafeTime('not-a-date'), '—');
  assert.equal(formatSafeTime(undefined), '—');
  assert.equal(formatSafeDate('invalid-date', 'en-US', undefined, 'Fallback'), 'Fallback');
  assert.equal(parseSafeTimestampMs('bad'), null);
  assert.equal(getSafeElapsedSeconds('bad', '2026-01-01T00:00:10Z'), null);
  assert.equal(getSafeElapsedSeconds('2026-01-01T00:00:00Z', '2026-01-01T00:00:10Z'), 10);
  // Clamps out-of-order clock skew cleanly to 0 instead of negative durations
  assert.equal(getSafeElapsedSeconds('2026-01-01T00:00:10Z', '2026-01-01T00:00:00Z'), 0);
});

test('HTML, hex color, and CSS identifier sanitizers neutralize injection payloads', () => {
  assert.equal(
    escapeHtml('<img src=x onerror="alert(\'xss\')">'),
    '&lt;img src=x onerror=&quot;alert(&#39;xss&#39;)&quot;&gt;'
  );
  assert.equal(escapeHtml(null), '');

  assert.equal(sanitizeHexColor('#00f0ff'), '#00f0ff');
  assert.equal(sanitizeHexColor(' #abc '), '#abc');
  assert.equal(sanitizeHexColor('red;" onmouseover="alert(1)', '#ffe600'), '#ffe600');
  assert.equal(sanitizeHexColor('javascript:alert(1)', '#00f0ff'), '#00f0ff');

  assert.equal(sanitizeCssIdentifier('rider_1-abc'), 'rider_1-abc');
  assert.equal(sanitizeCssIdentifier('bad" onclick="x()', 'peer'), 'badonclickx');
  assert.equal(sanitizeCssIdentifier('""<>', 'peer'), 'peer');
});

test('unit helpers support both metric default and imperial conversions accurately', () => {
  assert.deepEqual(convertSpeed(100, 'metric'), { value: 100, unit: 'km/h' });
  assert.deepEqual(convertSpeed(100, 'imperial'), { value: 62.1, unit: 'mph' });
  assert.equal(formatSpeed(100, 'imperial', 0), '62 mph');

  assert.deepEqual(convertDistance(10, 'metric'), { value: 10, unit: 'km' });
  assert.deepEqual(convertDistance(10, 'imperial'), { value: 6.2, unit: 'mi' });
  assert.equal(formatDistance(10, 'imperial', 1), '6.2 mi');

  assert.deepEqual(convertElevation(100, 'metric'), { value: 100, unit: 'm' });
  assert.deepEqual(convertElevation(100, 'imperial'), { value: 328, unit: 'ft' });
  assert.deepEqual(convertElevation(null, 'imperial'), { value: null, unit: 'ft' });
});
