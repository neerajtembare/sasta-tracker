import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomShim, resetTestEnvironment } from './domShim.ts';

installDomShim();

import {
  saveRideToGarage,
  updateGarageRide,
  getGarageRides,
  deleteGarageRide,
  clearAllGarageRides,
  importGarageBackup,
  setGaragePin,
  hasGaragePin,
  getGaragePin,
  verifyGaragePin,
  lockGarageSession,
  isGarageLocked,
} from '../src/features/garage/storage.ts';
import {
  isNewerVersion,
  checkAppForUpdates,
  CURRENT_APP_VERSION,
} from '../src/platform/appUpdater.ts';
import { getBikeLifetimeStats, saveRiderProfile, getRiderProfile } from '../src/features/garage/riderProfile.ts';
import { buildPersistentVaultPayload, restoreVaultPayload } from '../src/features/garage/persistentVault.ts';
import {
  getHardwareAutoTriggerPref,
  getNightDimmerPref,
  getShowOverLockScreenPref,
  getSpeedVolumeMode,
  setHardwareAutoTriggerPref,
  setNightDimmerPref,
  setShowOverLockScreenPref,
  setSpeedVolumeMode,
} from '../src/platform/speedVolume.ts';
import { formatDurationSummary } from '../src/shared/units.ts';

test('Garage storage CRUD preserves createdAt when updating older rides', () => {
  resetTestEnvironment();
  clearAllGarageRides();

  const older = saveRideToGarage({
    name: 'Old Pass',
    distanceKm: 45,
    maxSpeedKmh: 88,
    durationSeconds: 3600,
    avgSpeedKmh: 45,
    gpxContent: '<gpx/>',
    createdAt: 1700000000000,
  });

  const newer = saveRideToGarage({
    name: 'Latest Twisties',
    distanceKm: 62,
    maxSpeedKmh: 102,
    durationSeconds: 4000,
    avgSpeedKmh: 55,
    gpxContent: '<gpx/>',
  });

  const renamed = updateGarageRide(older.id, { name: 'Renamed Old Pass' });
  assert.equal(renamed.length, 2);
  assert.equal(renamed[0].id, newer.id, 'Newest ride must remain first after editing older ride title');
  assert.equal(renamed[1].name, 'Renamed Old Pass');
  assert.equal(renamed[1].createdAt, 1700000000000);

  deleteGarageRide(newer.id);
  assert.equal(getGarageRides().length, 1);
  clearAllGarageRides();
});

test('Garage PIN uses salted hash, masks raw value, and enforces lock/unlock', () => {
  resetTestEnvironment();
  setGaragePin(null);
  assert.equal(hasGaragePin(), false);
  assert.equal(getGaragePin(), null);
  assert.equal(isGarageLocked(), false);

  setGaragePin('4321');
  assert.equal(hasGaragePin(), true);
  assert.equal(getGaragePin(), '[SET]');
  const storedRaw = localStorage.getItem('throttlelog_garage_pin_v2') || '';
  assert.ok(storedRaw.startsWith('v2:'), `Expected salted v2 hash, got ${storedRaw}`);
  assert.ok(!storedRaw.includes('4321'));

  lockGarageSession();
  assert.equal(isGarageLocked(), true);
  assert.equal(verifyGaragePin('0000'), false);
  assert.equal(isGarageLocked(), true);

  assert.equal(verifyGaragePin('4321'), true);
  assert.equal(isGarageLocked(), false);

  setGaragePin(null);
  assert.equal(hasGaragePin(), false);
});

test('appUpdater semver comparison and release API parsing handle updates and network errors', async () => {
  assert.equal(isNewerVersion('1.4.0', '1.3.0'), true);
  assert.equal(isNewerVersion('v1.10.0', '1.9.9'), true);
  assert.equal(isNewerVersion('1.4.0', '1.4.0'), false);
  assert.equal(isNewerVersion('1.3.9', '1.4.0'), false);

  const origFetch = globalThis.fetch;
  try {
    (globalThis as any).fetch = async () => ({
      ok: true,
      json: async () => ({
        tag_name: 'v9.9.1',
        name: 'ThrottleLog v9.9.1',
        body: 'Release notes',
        assets: [
          { name: 'throttlelog-debug.apk', browser_download_url: 'https://example.com/debug.apk' },
          { name: 'throttlelog.apk', browser_download_url: 'https://example.com/release.apk' },
        ],
      }),
    });

    const okRes = await checkAppForUpdates();
    assert.equal(okRes.updateAvailable, true);
    assert.equal(okRes.latestVersion, '9.9.1');
    assert.equal(okRes.downloadUrl, 'https://example.com/release.apk');

    (globalThis as any).fetch = async () => ({ ok: false });
    const errRes = await checkAppForUpdates();
    assert.equal(errRes.updateAvailable, false);
    assert.equal(errRes.currentVersion, CURRENT_APP_VERSION);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('getBikeLifetimeStats tracks short ride Saddle Time in exact seconds for concise formatting', () => {
  resetTestEnvironment();
  clearAllGarageRides();

  saveRideToGarage({
    name: 'Morning Chai Run',
    distanceKm: 4.5,
    maxSpeedKmh: 58,
    durationSeconds: 720,
    movingTimeSeconds: 615,
    avgSpeedKmh: 26,
    elevGainM: 35,
    gpxContent: '<gpx/>',
  });

  const stats = getBikeLifetimeStats();
  assert.equal(stats.totalRides, 1);
  assert.equal(stats.totalDurationSeconds, 720);
  assert.equal(stats.totalMovingSeconds, 615);
  assert.equal(formatDurationSummary(stats.totalDurationSeconds), '12m');
  clearAllGarageRides();
});

test('importGarageBackup merges valid rides, ignores malformed items, and persists to mirror', () => {
  resetTestEnvironment();
  clearAllGarageRides();

  const existing = saveRideToGarage({
    name: 'Existing Ride',
    distanceKm: 18,
    maxSpeedKmh: 72,
    gpxContent: '<gpx/>',
    createdAt: 1700000000000,
  });

  const merged = importGarageBackup([
    { invalid: true },
    {
      id: 'backup-ride-1',
      name: 'Imported Lavasa Loop',
      distanceKm: 54.2,
      maxSpeedKmh: 96,
      gpxContent: '<gpx><trk/></gpx>',
      createdAt: 1700005000000,
    },
  ]);

  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'backup-ride-1');
  assert.equal(merged[1].id, existing.id);
  assert.equal(getGarageRides().length, 2);
  clearAllGarageRides();
});

test('persistentVault serializes and non-destructively restores rides and profile after fresh install', () => {
  resetTestEnvironment();
  clearAllGarageRides();

  saveRiderProfile({ callsign: 'GhostRider', bikeModel: 'Himalayan 450', color: '#22c55e' });
  localStorage.setItem('throttlelog_name_onboarded', 'true');
  setSpeedVolumeMode('high');
  setShowOverLockScreenPref(true);
  setNightDimmerPref(true);
  setHardwareAutoTriggerPref(false);

  const r1 = saveRideToGarage({
    name: 'Tamhini Ghat Run',
    distanceKm: 74.5,
    maxSpeedKmh: 108,
    gpxContent: '<gpx><trk/></gpx>',
    createdAt: 1700001000000,
  });

  const payload = buildPersistentVaultPayload();

  // Simulate APK uninstall + reinstall (empty localStorage & IDB)
  resetTestEnvironment();
  clearAllGarageRides();
  assert.equal(getGarageRides().length, 0);
  assert.equal(getRiderProfile().callsign, 'Rider');
  assert.equal(getSpeedVolumeMode(), 'off');
  assert.equal(getShowOverLockScreenPref(), false);
  assert.equal(getNightDimmerPref(), false);
  assert.equal(getHardwareAutoTriggerPref(), true);

  const restored = restoreVaultPayload(payload);
  assert.equal(restored.restoredRides, 1);
  assert.equal(restored.restoredProfile, true);
  assert.equal(getGarageRides()[0].id, r1.id);
  assert.equal(getRiderProfile().callsign, 'GhostRider');
  assert.equal(getRiderProfile().bikeModel, 'Himalayan 450');
  assert.equal(localStorage.getItem('throttlelog_name_onboarded'), 'true');
  assert.equal(getSpeedVolumeMode(), 'high');
  assert.equal(getShowOverLockScreenPref(), true);
  assert.equal(getNightDimmerPref(), true);
  assert.equal(getHardwareAutoTriggerPref(), false);

  // Calling restore again should not duplicate rides or clobber edited local profile
  saveRiderProfile({ callsign: 'UpdatedCallsign' });
  const second = restoreVaultPayload(payload);
  assert.equal(second.restoredRides, 0);
  assert.equal(second.restoredProfile, false);
  assert.equal(getRiderProfile().callsign, 'UpdatedCallsign');
  clearAllGarageRides();
});

test('verifyGaragePin fails closed on corrupted PIN hash and importGarageBackup sanitizes non-finite metrics', () => {
  resetTestEnvironment();
  clearAllGarageRides();
  setGaragePin(null);

  localStorage.setItem('throttlelog_garage_pin_v2', 'corrupted-legacy-garbage');
  assert.equal(hasGaragePin(), true);
  assert.equal(verifyGaragePin(''), false);
  assert.equal(verifyGaragePin('1234'), false);

  const imported = importGarageBackup([
    {
      id: 98765,
      name: 'Recovered Backup',
      distanceKm: NaN,
      maxSpeedKmh: Infinity,
      avgSpeedKmh: -Infinity,
      durationSeconds: NaN,
      movingTimeSeconds: 'bad',
      elevGainM: NaN,
      gpxContent: '<gpx><trk/></gpx>',
      createdAt: NaN,
    },
  ]);

  assert.equal(imported.length, 1);
  assert.equal(imported[0].id, '98765');
  assert.equal(imported[0].distanceKm, 0);
  assert.equal(imported[0].maxSpeedKmh, 0);
  assert.equal(imported[0].avgSpeedKmh, undefined);
  assert.equal(imported[0].durationSeconds, undefined);
  assert.equal(imported[0].movingTimeSeconds, undefined);
  assert.equal(imported[0].elevGainM, undefined);
  assert.ok(Number.isFinite(imported[0].createdAt));

  setGaragePin(null);
  clearAllGarageRides();
});
