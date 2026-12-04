import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomShim, resetTestEnvironment, dispatchWindowEvent } from './domShim.ts';

installDomShim();

import { crashDetector, CrashEvent } from '../src/features/cockpit/crashDetection.ts';

test('crashDetector distinguishes gradual braking after pothole from abrupt post-impact stop', () => {
  resetTestEnvironment();
  const realNow = Date.now;
  let fakeNow = 1700000000000;
  Date.now = () => fakeNow;

  const detected: CrashEvent[] = [];
  try {
    crashDetector.setEnabled(true);
    assert.equal(crashDetector.isEnabled(), true);

    crashDetector.startListening(ev => detected.push(ev));

    // Riding at 48 km/h
    crashDetector.updateGpsSpeed(48);
    fakeNow += 500;
    crashDetector.updateGpsSpeed(46);

    // 7.2G spike (~70.6 m/s^2) triggers potential impact
    fakeNow += 100;
    dispatchWindowEvent('devicemotion', {
      accelerationIncludingGravity: { x: 70.6, y: 0, z: 0 },
    });

    // Gradual pothole braking scenario: rider stays > 8 km/h through first 2.6s
    fakeNow += 1500;
    crashDetector.updateGpsSpeed(24);
    fakeNow += 1400;
    crashDetector.updateGpsSpeed(12);
    fakeNow += 1400; // > 4000ms after impact -> verifyImpactOutcome runs
    crashDetector.updateGpsSpeed(2);

    assert.equal(detected.length, 0, 'Gradual pothole braking must not trigger SOS');

    // Now simulate severe crash: 7.5G while moving at 55 km/h followed by immediate stop
    fakeNow += 2000;
    crashDetector.updateGpsSpeed(55);
    fakeNow += 200;
    dispatchWindowEvent('devicemotion', {
      accelerationIncludingGravity: { x: 74.0, y: 0, z: 0 },
    });

    fakeNow += 1000;
    crashDetector.updateGpsSpeed(0);
    fakeNow += 1500; // settled window (>= 2000ms)
    crashDetector.updateGpsSpeed(0);
    fakeNow += 1700; // >= 4000ms post-impact
    crashDetector.updateGpsSpeed(0);

    assert.equal(detected.length, 1, 'Abrupt impact + standstill must trigger crash event');
    assert.ok(detected[0].peakG >= 6.5);
    assert.ok(detected[0].preImpactSpeedKmh >= 50);

    // 60s cooldown suppresses immediate duplicate external crash
    crashDetector.notifyExternalCrash({ timestamp: fakeNow, peakG: 8.1, preImpactSpeedKmh: 50 });
    assert.equal(detected.length, 1);

    // After 61s cooldown, notifyExternalCrash delivers when enabled, and ignores when disabled
    fakeNow += 61000;
    crashDetector.setEnabled(false);
    crashDetector.notifyExternalCrash({ timestamp: fakeNow, peakG: 8.5, preImpactSpeedKmh: 60 });
    assert.equal(detected.length, 1);

    crashDetector.setEnabled(true);
    crashDetector.notifyExternalCrash({ timestamp: fakeNow, peakG: 8.5, preImpactSpeedKmh: 60 });
    assert.equal(detected.length, 2);
  } finally {
    crashDetector.stopListening();
    crashDetector.setEnabled(true);
    Date.now = realNow;
  }
});

test('crashDetector triggers GNSS dropout crash when GPS fixes cease after high-G impact', t => {
  resetTestEnvironment();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1700000200000 });

  const detected: CrashEvent[] = [];
  try {
    crashDetector.setEnabled(true);
    crashDetector.startListening(ev => detected.push(ev));

    crashDetector.updateGpsSpeed(40);
    t.mock.timers.tick(200);
    dispatchWindowEvent('devicemotion', {
      accelerationIncludingGravity: { x: 0, y: 72, z: 0 },
    });

    // Advance past 4200ms autonomous watchdog timeout with no GPS fixes arriving (lastGpsUpdateTs is 4.5s stale >= 3.2s threshold)
    t.mock.timers.tick(4300);
    assert.equal(detected.length, 1);
  } finally {
    crashDetector.stopListening();
    t.mock.timers.reset();
  }
});

test('crashDetector ignores non-finite sensors/speeds and stale (>8s) speed fallback', t => {
  resetTestEnvironment();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1700000400000 });

  const detected: CrashEvent[] = [];
  try {
    crashDetector.setEnabled(true);
    crashDetector.startListening(ev => detected.push(ev));

    // Reject invalid negative / non-finite GPS speeds
    crashDetector.updateGpsSpeed(-15);
    crashDetector.updateGpsSpeed(NaN);
    crashDetector.updateGpsSpeed(Infinity);

    // Valid speed recorded, then 12 seconds pass without GPS updates (GPS gone before impact)
    crashDetector.updateGpsSpeed(60);
    t.mock.timers.tick(12000);

    // Non-finite accelerometer payload is safely ignored
    dispatchWindowEvent('devicemotion', {
      accelerationIncludingGravity: { x: NaN, y: 0, z: 0 },
    });

    // High-G shake with 12s stale GPS speed must NOT falsely arm crash detection
    dispatchWindowEvent('devicemotion', {
      accelerationIncludingGravity: { x: 75, y: 0, z: 0 },
    });

    t.mock.timers.tick(5000);
    assert.equal(detected.length, 0);
  } finally {
    crashDetector.stopListening();
    t.mock.timers.reset();
  }
});
