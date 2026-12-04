import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomShim, resetTestEnvironment } from './domShim.ts';

installDomShim();

import {
  getScreenGravityVector,
  createZeroCalibration,
  loadSavedCalibration,
  clearSavedCalibration,
  calculate3DOrientation,
  detectPhysicalMountPose,
  AutoMountCalibrator,
  projectRollRateDegPerSec,
  computeGpsCentrifugalLeanDeg,
  blendGpsCentrifugalLean,
} from '../src/features/cockpit/gyro3d.ts';

test('getScreenGravityVector returns unit vector across all screen angles', () => {
  for (const angle of [0, 90, 180, 270]) {
    const v = getScreenGravityVector(42, -17, angle);
    const mag = Math.hypot(v.x, v.y, v.z);
    assert.ok(Math.abs(mag - 1) < 1e-6, `Magnitude was ${mag} for angle ${angle}`);
  }
});

test('createZeroCalibration zeros out resting pose and persists to localStorage', () => {
  resetTestEnvironment();
  const cal = createZeroCalibration(55, 12, 0, 90);
  const loaded = loadSavedCalibration();
  assert.ok(loaded);
  assert.equal(loaded?.refBeta, 55);

  const atRest = calculate3DOrientation(55, 12, 90, cal, 'landscape');
  assert.equal(atRest.isCalibrated, true);
  assert.equal(atRest.leanAngle + 0, 0);
  assert.equal(atRest.pitchAngle + 0, 0);

  clearSavedCalibration();
  assert.equal(loadSavedCalibration(), null);
});

test('calculate3DOrientation gives symmetric lean signs for left/right tilt in portrait & landscape', () => {
  const portraitCal = createZeroCalibration(60, 0, 0, 0);
  const leftTilt = calculate3DOrientation(60, -25, 0, portraitCal, 'portrait');
  const rightTilt = calculate3DOrientation(60, 25, 0, portraitCal, 'portrait');
  assert.equal(leftTilt.leanAngle, -rightTilt.leanAngle);
  assert.ok(rightTilt.leanAngle > 10);

  // Uncalibrated screen angle 0 vs 180 flip
  const p0 = calculate3DOrientation(45, 20, 0, null, 'portrait');
  const p180 = calculate3DOrientation(45, 20, 180, null, 'portrait');
  assert.equal(p0.leanAngle, 20);
  assert.equal(p180.leanAngle, -20);
});

test('computeGpsCentrifugalLeanDeg & blendGpsCentrifugalLean handle thresholds and signs safely', () => {
  // Below 12 km/h or null heading delta or out-of-range dt returns null
  assert.equal(computeGpsCentrifugalLeanDeg(8, 25, 1.0), null);
  assert.equal(computeGpsCentrifugalLeanDeg(60, null, 1.0), null);
  assert.equal(computeGpsCentrifugalLeanDeg(60, 15, 0.1), null);
  assert.equal(computeGpsCentrifugalLeanDeg(60, 15, 4.0), null);

  // 54 km/h = 15 m/s, 30 deg right turn over 2s -> omega = pi/12 rad/s -> atan(15 * 0.2618 / 9.80665) ~ 21.8 deg
  const rightTurn = computeGpsCentrifugalLeanDeg(54, 30, 2.0);
  const leftTurn = computeGpsCentrifugalLeanDeg(54, -30, 2.0);
  assert.ok(rightTurn !== null && rightTurn > 20 && rightTurn < 24, `Got ${rightTurn}`);
  assert.ok(leftTurn !== null && Math.abs(leftTurn + rightTurn) < 1e-6);

  const blended = blendGpsCentrifugalLean(30, 54, 30, 2.0);
  assert.ok(!Number.isNaN(blended) && blended >= 24 && blended <= 30, `Got ${blended}`);
  assert.equal(blendGpsCentrifugalLean(17, 5, 30, 1.0), 17);
});

test('AutoMountCalibrator detects all 4 mount poses (upright, inverted, both landscape orientations) & preserves lean sign', () => {
  resetTestEnvironment();
  clearSavedCalibration();

  // Landscape Left vs Landscape Right gravity vectors
  assert.equal(detectPhysicalMountPose(getScreenGravityVector(60, 0, 0)), 'portrait-upright');
  assert.equal(detectPhysicalMountPose(getScreenGravityVector(60, 0, 180)), 'portrait-inverted');
  assert.equal(detectPhysicalMountPose({ x: -0.866, y: 0, z: 0.5 }), 'landscape-left');
  assert.equal(detectPhysicalMountPose({ x: 0.866, y: 0, z: 0.5 }), 'landscape-right');

  // Auto calibration must ignore sharp cornering, then converge during 2s calm straight cruise
  const calibrator = new AutoMountCalibrator();
  let cal = null;
  for (let i = 0; i < 6; i++) {
    cal = calibrator.pushSample({
      beta: 0,
      gamma: -60,
      screenAngle: 90,
      totalRotRateDegSec: 25,
      speedKmh: 50,
      headingDeltaDeg: 14,
      nowMs: 1000 + i * 250,
    }, null);
    assert.equal(cal, null);
  }

  for (let i = 0; i < 10; i++) {
    const nextCal = calibrator.pushSample({
      beta: 0,
      gamma: -60,
      screenAngle: 90,
      totalRotRateDegSec: 1.2,
      speedKmh: 55,
      headingDeltaDeg: 0.5,
      nowMs: 3000 + i * 220,
    }, cal);
    if (nextCal) cal = nextCal;
  }
  assert.ok(cal !== null, 'Expected AutoMountCalibrator to lock horizontal landscape mount automatically');
  assert.equal(cal?.source, 'auto');

  // Same horizontal calibration with rotated screen vs locked screen preserves exact +/- symmetry
  const landscapeRightCal = createZeroCalibration(0, 60, 0, 0, 'auto', false); // gravity along +X (landscape-right)
  assert.equal(landscapeRightCal.detectedPose, 'landscape-right');
  const leanToRiderRight = calculate3DOrientation(25, 60, 0, landscapeRightCal, 'auto');
  const leanToRiderLeft = calculate3DOrientation(-25, 60, 0, landscapeRightCal, 'auto');
  assert.equal(leanToRiderLeft.leanAngle, -leanToRiderRight.leanAngle);
  assert.ok(Math.abs(leanToRiderRight.leanAngle) >= 15);
  clearSavedCalibration();
});

test('projectRollRateDegPerSec aligns roll rotationRate sign across portrait, tilted, and horizontal mounts', () => {
  resetTestEnvironment();
  clearSavedCalibration();

  // 1. Flat screen-up: forward = +Y, right lean = +rotGamma
  const flatCal = createZeroCalibration(0, 0, 0, 0, 'auto', false);
  assert.ok(Math.abs(projectRollRateDegPerSec(0, 0, 25, 0, flatCal) - 25) < 1e-4);

  // 2. Reclined portrait (beta = 60°): forward = (0, +cos60=+0.5, -sin60=-0.866)
  // Leaning right with omega = 20 deg/s produces wy = +10, wz = -17.3205
  const tiltedCal = createZeroCalibration(60, 0, 0, 0, 'auto', false);
  const projectedTilted = projectRollRateDegPerSec(-20 * Math.sin(Math.PI / 3), 0, 20 * Math.cos(Math.PI / 3), 0, tiltedCal);
  assert.ok(Math.abs(projectedTilted - 20) < 0.05, `Expected +20 deg/s for tilted right lean, got ${projectedTilted}`);

  // 3. Inverted portrait (screenAngle = 180, beta = 60): still upright wrt rider screen -> same +20 deg/s
  const invCal = createZeroCalibration(60, 0, 0, 180, 'auto', false);
  const projectedInv = projectRollRateDegPerSec(-20 * Math.sin(Math.PI / 3), 0, 20 * Math.cos(Math.PI / 3), 180, invCal);
  assert.ok(Math.abs(projectedInv - 20) < 0.05, `Expected +20 deg/s for inverted portrait, got ${projectedInv}`);

  // 4. Horizontal mount (landscape-left screenAngle=90 vs landscape-right screenAngle=270)
  // Screen-rotated forward roll vector has sy=+0.5, sz=-0.866; screenAngle=90 maps sy=+rotBeta, screenAngle=270 maps sy=-rotBeta
  const landLeftCal = createZeroCalibration(0, -60, 0, 90, 'landscape', false);
  const landRightCal = createZeroCalibration(0, 60, 0, 270, 'landscape', false);
  const landLeftFwdRate = projectRollRateDegPerSec(-20 * Math.sin(Math.PI / 3), 20 * Math.cos(Math.PI / 3), 0, 90, landLeftCal);
  const landRightFwdRate = projectRollRateDegPerSec(-20 * Math.sin(Math.PI / 3), -20 * Math.cos(Math.PI / 3), 0, 270, landRightCal);
  assert.ok(Math.abs(landLeftFwdRate - 20) < 0.1, `Expected +20 for landscape-left, got ${landLeftFwdRate}`);
  assert.ok(Math.abs(landRightFwdRate - 20) < 0.1, `Expected +20 for landscape-right, got ${landRightFwdRate}`);
  clearSavedCalibration();
});

test('loadSavedCalibration rejects corrupted JSON/non-finite vectors and AutoMountCalibrator requires headingDelta while moving', () => {
  resetTestEnvironment();
  clearSavedCalibration();

  localStorage.setItem('throttlelog_gyro_calibration_v1', '{bad-json');
  assert.equal(loadSavedCalibration(), null);

  localStorage.setItem('throttlelog_gyro_calibration_v1', JSON.stringify({
    refBeta: 45,
    refGamma: 0,
    refAlpha: 0,
    refScreenAngle: 0,
    gx0: null,
    gy0: 0.7,
    gz0: 0.7,
    detectedPose: 'portrait-upright',
    source: 'manual',
    calibratedAt: Date.now(),
  }));
  assert.equal(loadSavedCalibration(), null);

  // Straight-cruise auto calibration must wait when GPS headingDeltaDeg is null
  const calibrator = new AutoMountCalibrator();
  let cal = null;
  for (let i = 0; i < 12; i++) {
    cal = calibrator.pushSample({
      beta: 45,
      gamma: 0,
      screenAngle: 0,
      totalRotRateDegSec: 0.5,
      speedKmh: 50,
      headingDeltaDeg: null,
      nowMs: 1000 + i * 250,
    }, null);
    assert.equal(cal, null);
  }
  clearSavedCalibration();
});
