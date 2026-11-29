import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomShim, resetTestEnvironment } from './domShim.ts';

installDomShim();

import {
  computeTargetSpeedVolumeSteps,
  getSpeedVolumeMode,
  setSpeedVolumeMode,
  getShowOverLockScreenPref,
  setShowOverLockScreenPref,
  getNightDimmerPref,
  setNightDimmerPref,
  getHardwareAutoTriggerPref,
  setHardwareAutoTriggerPref,
} from '../src/platform/speedVolume.ts';

test('computeTargetSpeedVolumeSteps applies hysteresis, clamping, and OFF reset cleanly', () => {
  // OFF mode always returns 0 steps
  assert.equal(computeTargetSpeedVolumeSteps('off', 110, 2), 0);

  // LOW mode: +1 step per 30 km/h, max +3, hysteresis 5 km/h
  assert.equal(computeTargetSpeedVolumeSteps('low', 29, 0), 0);
  assert.equal(computeTargetSpeedVolumeSteps('low', 31, 0), 1);
  assert.equal(computeTargetSpeedVolumeSteps('low', 28, 1), 1); // stays +1 until below 25 km/h
  assert.equal(computeTargetSpeedVolumeSteps('low', 24, 1), 0);
  assert.equal(computeTargetSpeedVolumeSteps('low', 140, 2), 3); // capped at +3

  // HIGH mode: +1 step per 20 km/h, max +5
  assert.equal(computeTargetSpeedVolumeSteps('high', 42, 0), 2);
  assert.equal(computeTargetSpeedVolumeSteps('high', 38, 2), 2); // stays +2 until below 35 km/h
  assert.equal(computeTargetSpeedVolumeSteps('high', 34, 2), 1);
  assert.equal(computeTargetSpeedVolumeSteps('high', 150, 3), 5); // capped at +5
});

test('cockpit speed-volume, lockscreen, night dimmer, and hardware trigger prefs persist safely', () => {
  resetTestEnvironment();
  assert.equal(getSpeedVolumeMode(), 'off');
  assert.equal(getShowOverLockScreenPref(), false);
  assert.equal(getNightDimmerPref(), false);
  assert.equal(getHardwareAutoTriggerPref(), true);

  setSpeedVolumeMode('high');
  setShowOverLockScreenPref(true);
  setNightDimmerPref(true);
  setHardwareAutoTriggerPref(false);

  assert.equal(getSpeedVolumeMode(), 'high');
  assert.equal(getShowOverLockScreenPref(), true);
  assert.equal(getNightDimmerPref(), true);
  assert.equal(getHardwareAutoTriggerPref(), false);
});
