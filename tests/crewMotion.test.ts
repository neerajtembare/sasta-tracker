import test from 'node:test';
import assert from 'node:assert/strict';

import {
  evaluateRiderMotionPosition,
  getAdaptiveBroadcastIntervalMs,
  getBearingDeltaDeg,
  MAX_DEAD_RECKON_MS,
  MOTION_BLEND_DURATION_MS,
  projectPointMeters,
  upsertRiderMotionState,
} from '../src/features/crew/crewMap/crewMotion.ts';
import { haversineDistance } from '../src/features/routes/gpxParser.ts';

test('projectPointMeters projects accurate geodetic offset and ignores non-finite inputs', () => {
  const start = { lat: 18.5204, lon: 73.8567 };
  const projected = projectPointMeters(start.lat, start.lon, 90, 200);
  const movedMeters = haversineDistance(start.lat, start.lon, projected.lat, projected.lon);
  assert.ok(Math.abs(movedMeters - 200) < 2, `Expected ~200m move, got ${movedMeters}`);
  assert.ok(projected.lon > start.lon);

  const invalid = projectPointMeters(start.lat, start.lon, NaN, 100);
  assert.deepEqual(invalid, start);
});

test('upsertRiderMotionState blends smoothly between packets, extrapolates bounded dead-reckoning, and stops cleanly', () => {
  const t0 = 1_000_000;
  let state = upsertRiderMotionState(
    undefined,
    {
      lat: 18.5200,
      lon: 73.8500,
      speedKmh: 54, // 15 m/s
      bearing: 90,
      isMoving: true,
      isStale: false,
    },
    t0
  );

  // Immediately after initial lock
  const atT0 = evaluateRiderMotionPosition(state, t0);
  assert.equal(atT0.lat, 18.5200);
  assert.equal(atT0.lon, 73.8500);
  assert.equal(atT0.isAnimating, true);

  // 1000ms later: ~15m east via bounded dead reckoning
  const atT1000 = evaluateRiderMotionPosition(state, t0 + 1000);
  const distDeadReckoned = haversineDistance(18.5200, 73.8500, atT1000.lat, atT1000.lon);
  assert.ok(distDeadReckoned > 13 && distDeadReckoned < 17, `Expected ~15m extrapolation, got ${distDeadReckoned}`);
  assert.equal(atT1000.isAnimating, true);

  // Beyond MAX_DEAD_RECKON_MS, marker clamps and stops animating to save CPU
  const atExpired = evaluateRiderMotionPosition(state, t0 + MAX_DEAD_RECKON_MS + 200);
  assert.equal(atExpired.isAnimating, false);

  // New MQTT packet arrives 30m further east -> must anchor at current visual pos (no snap!)
  const nextPoint = projectPointMeters(18.5200, 73.8500, 90, 30);
  state = upsertRiderMotionState(
    state,
    {
      lat: nextPoint.lat,
      lon: nextPoint.lon,
      speedKmh: 54,
      bearing: 90,
      isMoving: true,
      isStale: false,
    },
    t0 + 1000
  );
  const rightAfterPacket = evaluateRiderMotionPosition(state, t0 + 1000);
  const snapDist = haversineDistance(atT1000.lat, atT1000.lon, rightAfterPacket.lat, rightAfterPacket.lon);
  assert.ok(snapDist < 0.5, `Expected continuous transition without teleport, jumped ${snapDist}m`);

  // Mid-blend (~225ms) moves smoothly toward new target
  const midBlend = evaluateRiderMotionPosition(state, t0 + 1000 + MOTION_BLEND_DURATION_MS / 2);
  assert.ok(midBlend.lon > rightAfterPacket.lon);
  assert.equal(midBlend.isAnimating, true);
});

test('stopped, stale, and large teleport (>600m) packets snap without ghosting ahead', () => {
  const t0 = 2_000_000;
  let state = upsertRiderMotionState(
    undefined,
    {
      lat: 18.5200,
      lon: 73.8500,
      speedKmh: 40,
      bearing: 0,
      isMoving: false,
      isStale: true,
    },
    t0
  );

  const staleEval = evaluateRiderMotionPosition(state, t0 + 1000);
  assert.equal(staleEval.lat, 18.5200);
  assert.equal(staleEval.lon, 73.8500);
  assert.equal(staleEval.isAnimating, false);

  // Teleport >600m snaps immediately instead of gliding across town
  const farAway = projectPointMeters(18.5200, 73.8500, 0, 1200);
  state = upsertRiderMotionState(
    state,
    {
      lat: farAway.lat,
      lon: farAway.lon,
      speedKmh: 0,
      bearing: 0,
      isMoving: false,
      isStale: false,
    },
    t0 + 1500
  );
  const snapped = evaluateRiderMotionPosition(state, t0 + 1500);
  assert.ok(haversineDistance(farAway.lat, farAway.lon, snapped.lat, snapped.lon) < 1);
  assert.equal(snapped.isAnimating, false);
});

test('getBearingDeltaDeg wraps cleanly across north and getAdaptiveBroadcastIntervalMs scales with motion', () => {
  assert.equal(getBearingDeltaDeg(350, 10), 20);
  assert.equal(getBearingDeltaDeg(10, 350), 20);
  assert.equal(getBearingDeltaDeg(null, 90), 0);

  assert.equal(getAdaptiveBroadcastIntervalMs(60, 20, 0), 1000); // Highway fast
  assert.equal(getAdaptiveBroadcastIntervalMs(12, 4, 30), 1000); // Slow sharp turn
  assert.equal(getAdaptiveBroadcastIntervalMs(12, 6, 3), 1500);  // Steady moderate ride
  assert.equal(getAdaptiveBroadcastIntervalMs(0.5, 1, 0), 3000); // Parked / idle
});

test('upsertRiderMotionState preserves prior valid state when non-finite sample arrives', () => {
  const t0 = 3_000_000;
  const initial = upsertRiderMotionState(
    undefined,
    {
      lat: 18.5204,
      lon: 73.8567,
      speedKmh: 50,
      bearing: 90,
      isMoving: true,
      isStale: false,
    },
    t0
  );
  const preserved = upsertRiderMotionState(
    initial,
    {
      lat: NaN,
      lon: Infinity,
      speedKmh: 0,
      bearing: null,
      isMoving: false,
      isStale: true,
    },
    t0 + 500
  );
  assert.equal(preserved.targetLat, 18.5204);
  assert.equal(preserved.targetLon, 73.8567);
});
