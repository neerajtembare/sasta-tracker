import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomShim, resetTestEnvironment } from './domShim.ts';

installDomShim();

import {
  getCrossTrackDistanceMeters,
  resetConvoyWatchdog,
  runConvoyWatchdog,
} from '../src/features/crew/convoyWatchdog.ts';

test('getCrossTrackDistanceMeters ignores non-finite coordinates without returning NaN', () => {
  assert.equal(getCrossTrackDistanceMeters(NaN, 73.85, [{ lat: 18.52, lon: 73.85 }]), 0);

  const dist = getCrossTrackDistanceMeters(18.5204, 73.8567, [
    { lat: NaN, lon: 73.85 },
    { lat: 18.5204, lon: 73.8567 },
    { lat: 18.5250, lon: 73.8567 },
  ]);
  assert.ok(Number.isFinite(dist) && dist < 5, `Expected ~0m on route, got ${dist}`);
});

test('runConvoyWatchdog fires GPS SIGNAL LOST at most once per stale outage episode', t => {
  resetTestEnvironment();
  t.mock.timers.enable({ apis: ['Date'], now: 1700002000000 });
  resetConvoyWatchdog('room-test');

  const alerts: Array<{ title: string; message: string }> = [];
  const baseMember = {
    riderId: 'buddy-1',
    name: 'Aarav',
    color: '#00f0ff',
    location: {
      riderId: 'buddy-1',
      name: 'Aarav',
      lat: 18.52,
      lon: 73.85,
      speedKmh: 45,
      bearing: 90,
      timestamp: 1700002000000,
    },
    lastSeen: 1700001800000, // 200s stale > 90s threshold
    isOnline: true,
    isStale: true,
    isHost: false,
  };

  try {
    // Episode 1: fires once
    runConvoyWatchdog({
      sessionKey: 'room-test',
      myLocation: { lat: 18.52, lon: 73.85, speedKmh: 40, heading: 90 },
      members: [baseMember],
      onAlertBanner: b => alerts.push({ title: b.title, message: b.message }),
    });
    assert.equal(alerts.filter(a => a.title === 'GPS SIGNAL LOST').length, 1);

    // Later check with same outage episode must NOT spam repeat alert
    t.mock.timers.tick(10 * 60 * 1000);
    runConvoyWatchdog({
      sessionKey: 'room-test',
      myLocation: { lat: 18.52, lon: 73.85, speedKmh: 40, heading: 90 },
      members: [baseMember],
      onAlertBanner: b => alerts.push({ title: b.title, message: b.message }),
    });
    assert.equal(alerts.filter(a => a.title === 'GPS SIGNAL LOST').length, 1);

    // Recovery resets tracker, then a fresh dropout (new lastSeen) fires once again
    const recoveredAt = Date.now();
    runConvoyWatchdog({
      sessionKey: 'room-test',
      myLocation: { lat: 18.52, lon: 73.85, speedKmh: 40, heading: 90 },
      members: [{ ...baseMember, isStale: false, lastSeen: recoveredAt }],
      onAlertBanner: b => alerts.push({ title: b.title, message: b.message }),
    });

    t.mock.timers.tick(100 * 1000);
    runConvoyWatchdog({
      sessionKey: 'room-test',
      myLocation: { lat: 18.52, lon: 73.85, speedKmh: 40, heading: 90 },
      members: [{ ...baseMember, isStale: true, lastSeen: recoveredAt }],
      onAlertBanner: b => alerts.push({ title: b.title, message: b.message }),
    });
    assert.equal(alerts.filter(a => a.title === 'GPS SIGNAL LOST').length, 2);
  } finally {
    resetConvoyWatchdog(null);
    t.mock.timers.reset();
  }
});
