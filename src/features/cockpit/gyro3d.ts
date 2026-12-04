/**
 * ThrottleLog — 3D Motorcycle Gyroscope & Dynamic Sensor Fusion Engine
 * 
 * Computes true 3D motorcycle lean angle (roll) and pitch for handlebar phone mounts
 * in landscape or portrait orientation, with 3D vector projection and 1-tap zero calibration.
 */

export type PhysicalMountPose =
  | 'portrait-upright'
  | 'portrait-inverted'
  | 'landscape-left'
  | 'landscape-right'
  | 'flat';

export interface GyroCalibration {
  refAlpha: number;
  refBeta: number;
  refGamma: number;
  refScreenAngle: number;
  gx0: number;
  gy0: number;
  gz0: number;
  timestamp: number;
  source?: 'manual' | 'auto';
  detectedPose?: PhysicalMountPose;
}

export interface Gyro3DReading {
  leanAngle: number;    // True motorcycle lean: negative = LEFT, positive = RIGHT (degrees)
  pitchAngle: number;   // Motorcycle pitch: positive = nose up / climb, negative = nose down / brake dive (degrees)
  rawRoll: number;      // Raw uncalibrated roll (degrees)
  rawPitch: number;     // Raw uncalibrated pitch (degrees)
  gForceLateral: number;// Lateral G-force (tan of lean angle)
  isCalibrated: boolean;// True if manual or auto zero-angle setup is active
  detectedPose?: PhysicalMountPose;
}

const STORAGE_KEY_CALIBRATION = 'throttlelog_gyro_calibration_3d_v1';
const LEGACY_STORAGE_KEY_CALIBRATION = 'sasta_gyro_calibration_3d_v1';

/**
 * Convert DeviceOrientation (alpha, beta, gamma) into a 3D gravity unit vector
 * in the phone's screen coordinate frame.
 */
export function getScreenGravityVector(
  beta: number,
  gamma: number,
  screenAngle: number = 0
): { x: number; y: number; z: number } {
  const safeBeta = Number.isFinite(beta) ? beta : 0;
  const safeGamma = Number.isFinite(gamma) ? gamma : 0;
  const safeAngle = Number.isFinite(screenAngle) ? screenAngle : 0;
  const deg2rad = Math.PI / 180;
  const b = safeBeta * deg2rad;
  const g = safeGamma * deg2rad;

  // In phone body frame:
  // x points right, y points top, z points out of the glass
  const bx = Math.sin(g) * Math.cos(b);
  const by = -Math.sin(b);
  const bz = Math.cos(g) * Math.cos(b);

  // Rotate by +screenAngle (0, 90, 180, 270) so screen X = right across handlebars, screen Y = up across glass
  const sa = safeAngle * deg2rad;
  const cosS = Math.cos(sa);
  const sinS = Math.sin(sa);

  const sx = bx * cosS - by * sinS;
  const sy = bx * sinS + by * cosS;
  const sz = bz;

  // Normalize
  const mag = Math.sqrt(sx * sx + sy * sy + sz * sz) || 1;
  return {
    x: sx / mag,
    y: sy / mag,
    z: sz / mag,
  };
}

export function detectPhysicalMountPose(v: { x: number; y: number; z: number }): PhysicalMountPose {
  const planeMag = Math.hypot(v.x, v.y);
  if (planeMag < 0.18) {
    return 'flat';
  }
  if (Math.abs(v.y) >= Math.abs(v.x)) {
    return v.y <= 0 ? 'portrait-upright' : 'portrait-inverted';
  }
  return v.x < 0 ? 'landscape-left' : 'landscape-right';
}

/**
 * Capture resting position of the phone on handlebars as 0.0° upright reference.
 */
export function createZeroCalibration(
  beta: number,
  gamma: number,
  alpha: number = 0,
  screenAngle: number = 0,
  source: 'manual' | 'auto' = 'manual',
  persist: boolean = true
): GyroCalibration {
  const v = getScreenGravityVector(beta, gamma, screenAngle);
  const cal: GyroCalibration = {
    refAlpha: alpha,
    refBeta: beta,
    refGamma: gamma,
    refScreenAngle: screenAngle,
    gx0: v.x,
    gy0: v.y,
    gz0: v.z,
    timestamp: Date.now(),
    source,
    detectedPose: detectPhysicalMountPose(v),
  };

  if (persist) {
    try {
      const serialized = JSON.stringify(cal);
      localStorage.setItem(STORAGE_KEY_CALIBRATION, serialized);
      localStorage.setItem(LEGACY_STORAGE_KEY_CALIBRATION, serialized);
    } catch {}
  }

  return cal;
}

export function loadSavedCalibration(): GyroCalibration | null {
  try {
    const raw =
      localStorage.getItem(STORAGE_KEY_CALIBRATION) ??
      localStorage.getItem(LEGACY_STORAGE_KEY_CALIBRATION);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed === 'object' &&
        Number.isFinite(parsed.gx0) &&
        Number.isFinite(parsed.gy0) &&
        Number.isFinite(parsed.gz0)
      ) {
        try { localStorage.setItem(STORAGE_KEY_CALIBRATION, raw); } catch {}
        return parsed as GyroCalibration;
      }
    }
  } catch {}
  return null;
}

export function clearSavedCalibration(): void {
  try {
    localStorage.removeItem(STORAGE_KEY_CALIBRATION);
    localStorage.removeItem(LEGACY_STORAGE_KEY_CALIBRATION);
  } catch {}
}

/**
 * Build an orthonormal 3D bike frame from the calibrated resting gravity vector u0 = (gx0, gy0, gz0):
 * - u0: gravity axis at rest
 * - eLat: rider's RIGHT across handlebars, derived universally as normalize(screenNormal(0,0,1) x u0)
 *         so portrait-upright, portrait-inverted, landscape-left, landscape-right, and tilted stems
 *         all keep positive lean = RIGHT and negative lean = LEFT without screen-rotation lock issues.
 * - eFwd: longitudinal forward/roll axis (eLat x u0)
 */
export function getCalibratedBikeBasis(calibration: GyroCalibration): {
  u0: { x: number; y: number; z: number };
  eLat: { x: number; y: number; z: number };
  eFwd: { x: number; y: number; z: number };
} {
  const uMag = Math.hypot(calibration.gx0, calibration.gy0, calibration.gz0) || 1;
  const u0 = {
    x: calibration.gx0 / uMag,
    y: calibration.gy0 / uMag,
    z: calibration.gz0 / uMag,
  };

  // Cross product (0, 0, 1) x u0 = (-u0.y, u0.x, 0) points right across the rider's view
  // for upright, inverted, landscape-left, landscape-right, and reclined mounts alike.
  let lx = -u0.y;
  let ly = u0.x;
  let lz = 0;
  let lMag = Math.hypot(lx, ly, lz);

  if (lMag < 0.08) {
    // Degenerate flat-on-tank mount (u0 nearly parallel to +/-Z): project screen +X perpendicular to u0
    const dotSX = u0.x;
    lx = 1 - dotSX * u0.x;
    ly = -dotSX * u0.y;
    lz = -dotSX * u0.z;
    lMag = Math.hypot(lx, ly, lz) || 1;
  }
  const eLat = { x: lx / lMag, y: ly / lMag, z: lz / lMag };

  // Longitudinal forward axis perpendicular to both u0 and eLat
  const fx = eLat.y * u0.z - eLat.z * u0.y;
  const fy = eLat.z * u0.x - eLat.x * u0.z;
  const fz = eLat.x * u0.y - eLat.y * u0.x;
  const fMag = Math.hypot(fx, fy, fz) || 1;
  const eFwd = { x: fx / fMag, y: fy / fMag, z: fz / fMag };

  return { u0, eLat, eFwd };
}

export interface AutoMountSample {
  beta: number;
  gamma: number;
  alpha?: number;
  screenAngle: number;
  totalRotRateDegSec: number;
  speedKmh: number;
  headingDeltaDeg: number | null;
  nowMs: number;
}

/**
 * Automatically detects the rider's stable phone mounting angle & physical orientation
 * (portrait upright/inverted or landscape left/right) during calm upright periods
 * (stationary idle or straight cruising) without requiring manual "Zero 0°" setup.
 */
export class AutoMountCalibrator {
  private windowStartMs = 0;
  private sampleCount = 0;
  private sumX = 0;
  private sumY = 0;
  private sumZ = 0;
  private lastScreenAngle = 0;
  private lastBeta = 0;
  private lastGamma = 0;
  private lastAlpha = 0;

  public reset(): void {
    this.windowStartMs = 0;
    this.sampleCount = 0;
    this.sumX = 0;
    this.sumY = 0;
    this.sumZ = 0;
  }

  public pushSample(
    sample: AutoMountSample,
    existingCalibration: GyroCalibration | null
  ): GyroCalibration | null {
    // Respect explicit manual user calibration until cleared
    if (existingCalibration?.source === 'manual') {
      return null;
    }

    const isStationaryStable = sample.speedKmh < 3.5 && sample.totalRotRateDegSec < 8;
    const isStraightCruise =
      sample.speedKmh >= 8 &&
      sample.headingDeltaDeg !== null &&
      Math.abs(sample.headingDeltaDeg) < 3.5 &&
      sample.totalRotRateDegSec < 12;

    if (!isStationaryStable && !isStraightCruise) {
      // Cornering / shaking: discard transient accumulator so lean never pollutes zero-pose
      this.reset();
      return null;
    }

    const v = getScreenGravityVector(sample.beta, sample.gamma, sample.screenAngle);

    if (this.sampleCount === 0 || sample.screenAngle !== this.lastScreenAngle) {
      this.windowStartMs = sample.nowMs;
      this.sampleCount = 1;
      this.sumX = v.x;
      this.sumY = v.y;
      this.sumZ = v.z;
      this.lastScreenAngle = sample.screenAngle;
      this.lastBeta = sample.beta;
      this.lastGamma = sample.gamma;
      this.lastAlpha = sample.alpha ?? 0;
      return null;
    }

    // Compare against current window mean; reset if phone shifted significantly (>14 deg)
    const meanMag = Math.hypot(this.sumX, this.sumY, this.sumZ) || 1;
    const mx = this.sumX / meanMag;
    const my = this.sumY / meanMag;
    const mz = this.sumZ / meanMag;
    const dotMean = Math.max(-1, Math.min(1, v.x * mx + v.y * my + v.z * mz));
    const scatterDeg = (Math.acos(dotMean) * 180) / Math.PI;
    if (scatterDeg > 14) {
      this.windowStartMs = sample.nowMs;
      this.sampleCount = 1;
      this.sumX = v.x;
      this.sumY = v.y;
      this.sumZ = v.z;
      return null;
    }

    this.sampleCount++;
    this.sumX += v.x;
    this.sumY += v.y;
    this.sumZ += v.z;
    this.lastBeta = sample.beta;
    this.lastGamma = sample.gamma;
    this.lastAlpha = sample.alpha ?? 0;

    const elapsedMs = sample.nowMs - this.windowStartMs;
    if (this.sampleCount < 8 || elapsedMs < 1500) {
      return null;
    }

    const finalMag = Math.hypot(this.sumX, this.sumY, this.sumZ) || 1;
    const ux = this.sumX / finalMag;
    const uy = this.sumY / finalMag;
    const uz = this.sumZ / finalMag;

    // Only emit an update if uncalibrated or mount orientation shifted by > 10°
    if (existingCalibration) {
      const exMag = Math.hypot(existingCalibration.gx0, existingCalibration.gy0, existingCalibration.gz0) || 1;
      const dotExisting = Math.max(
        -1,
        Math.min(
          1,
          (ux * existingCalibration.gx0 + uy * existingCalibration.gy0 + uz * existingCalibration.gz0) / exMag
        )
      );
      const driftDeg = (Math.acos(dotExisting) * 180) / Math.PI;
      if (driftDeg < 10 && existingCalibration.refScreenAngle === sample.screenAngle) {
        return null;
      }
    }

    const autoCal: GyroCalibration = {
      refAlpha: this.lastAlpha,
      refBeta: this.lastBeta,
      refGamma: this.lastGamma,
      refScreenAngle: sample.screenAngle,
      gx0: ux,
      gy0: uy,
      gz0: uz,
      timestamp: sample.nowMs,
      source: 'auto',
      detectedPose: detectPhysicalMountPose({ x: ux, y: uy, z: uz }),
    };

    try {
      const serialized = JSON.stringify(autoCal);
      localStorage.setItem(STORAGE_KEY_CALIBRATION, serialized);
      localStorage.setItem(LEGACY_STORAGE_KEY_CALIBRATION, serialized);
    } catch {}

    this.reset();
    return autoCal;
  }
}

/**
 * Project device rotationRate (alpha/beta/gamma deg/s around Z/X/Y axes) onto calibrated roll axis (deg/s).
 */
export function projectRollRateDegPerSec(
  rotAlphaDegSec: number,
  rotBetaDegSec: number,
  rotGammaDegSec: number,
  screenAngle: number,
  calibration: GyroCalibration | null
): number {
  if (!Number.isFinite(rotAlphaDegSec) || !Number.isFinite(rotBetaDegSec) || !Number.isFinite(rotGammaDegSec)) {
    return 0;
  }
  const rad = ((Number.isFinite(screenAngle) ? screenAngle : 0) * Math.PI) / 180;
  const cosS = Math.cos(rad);
  const sinS = Math.sin(rad);
  // DeviceMotionEvent rotationRate: beta ~= rate around X (pitch), gamma ~= rate around Y (roll in portrait), alpha ~= rate around Z
  const wx = rotBetaDegSec;
  const wy = rotGammaDegSec;
  const wz = rotAlphaDegSec;

  const sx = wx * cosS - wy * sinS;
  const sy = wx * sinS + wy * cosS;
  const sz = wz;

  if (calibration) {
    const { u0, eLat } = getCalibratedBikeBasis(calibration);
    // Align roll-rate vector with rigid-body kinematics against W3C rotationRate axes
    // (positive around +Y flat, negative around -Z vertical, interpolated for stem rake)
    const rx = eLat.y * (-u0.z) - eLat.z * u0.y;
    const ry = eLat.z * u0.x - eLat.x * (-u0.z);
    const rz = eLat.x * u0.y - eLat.y * u0.x;
    const rMag = Math.hypot(rx, ry, rz) || 1;
    return sx * (rx / rMag) + sy * (ry / rMag) + sz * (rz / rMag);
  }
  return sy;
}

/**
 * Compute true 3D Lean Angle and Pitch Angle using orthogonal 3D frame projection (atan2).
 * Eliminates mount recline foreshortening and gimbal asymmetry in landscape/portrait modes.
 */
export function calculate3DOrientation(
  beta: number,
  gamma: number,
  screenAngle: number = 0,
  calibration: GyroCalibration | null = null,
  mountOrientation: 'auto' | 'portrait' | 'landscape' = 'auto'
): Gyro3DReading {
  const current = getScreenGravityVector(beta, gamma, screenAngle);

  const isLandscape =
    mountOrientation === 'landscape' ||
    (mountOrientation === 'auto' && (Math.abs(screenAngle) === 90 || screenAngle === 270 || (typeof window !== 'undefined' && window.innerWidth > window.innerHeight)));

  if (calibration) {
    const { u0, eLat, eFwd } = getCalibratedBikeBasis(calibration);
    const vDotU = current.x * u0.x + current.y * u0.y + current.z * u0.z;
    const vDotLat = current.x * eLat.x + current.y * eLat.y + current.z * eLat.z;
    const vDotFwd = current.x * eFwd.x + current.y * eFwd.y + current.z * eFwd.z;

    const leanDeg = (Math.atan2(vDotLat, vDotU) * 180) / Math.PI;
    const pitchDeg = (Math.atan2(vDotFwd, Math.hypot(vDotLat, vDotU)) * 180) / Math.PI;

    const clampedLean = Math.max(-65, Math.min(65, Math.round(leanDeg)));
    const clampedPitch = Math.max(-45, Math.min(45, Math.round(pitchDeg)));
    const gForce = Math.tan(Math.abs(clampedLean) * (Math.PI / 180));

    return {
      leanAngle: clampedLean,
      pitchAngle: clampedPitch,
      rawRoll: Math.round(gamma),
      rawPitch: Math.round(beta),
      gForceLateral: parseFloat(gForce.toFixed(2)),
      isCalibrated: true,
      detectedPose:
        calibration.detectedPose ??
        detectPhysicalMountPose({ x: calibration.gx0, y: calibration.gy0, z: calibration.gz0 }),
    };
  }

  const detectedPose = detectPhysicalMountPose(current);

  // Fallback if not yet calibrated by user:
  let rawRollDeg = 0;
  let rawPitchDeg = 0;

  if (
    mountOrientation === 'auto' &&
    (detectedPose === 'landscape-left' || detectedPose === 'landscape-right')
  ) {
    // Handle both horizontal mount directions accurately even when OS rotation lock stays at 0°
    const nominalU0 =
      detectedPose === 'landscape-left'
        ? { x: -0.866, y: 0, z: 0.5 }
        : { x: 0.866, y: 0, z: 0.5 };
    const { u0, eLat, eFwd } = getCalibratedBikeBasis({
      refAlpha: 0,
      refBeta: 0,
      refGamma: 0,
      refScreenAngle: screenAngle,
      gx0: nominalU0.x,
      gy0: nominalU0.y,
      gz0: nominalU0.z,
      timestamp: 0,
    });
    const vDotU = current.x * u0.x + current.y * u0.y + current.z * u0.z;
    const vDotLat = current.x * eLat.x + current.y * eLat.y + current.z * eLat.z;
    const vDotFwd = current.x * eFwd.x + current.y * eFwd.y + current.z * eFwd.z;
    rawRollDeg = (Math.atan2(vDotLat, vDotU) * 180) / Math.PI;
    rawPitchDeg = (Math.atan2(vDotFwd, Math.hypot(vDotLat, vDotU)) * 180) / Math.PI;
  } else if (isLandscape) {
    const b = beta;
    rawRollDeg = (screenAngle === 270 || screenAngle === -90) ? b : -b;
    rawPitchDeg = gamma;
  } else {
    rawRollDeg = (screenAngle === 180) ? -gamma : gamma;
    rawPitchDeg = beta;
  }

  const clampedRoll = Math.max(-60, Math.min(60, Math.round(rawRollDeg)));
  const clampedPitch = Math.max(-45, Math.min(45, Math.round(rawPitchDeg)));
  const gForce = Math.tan(Math.abs(clampedRoll) * (Math.PI / 180));

  return {
    leanAngle: clampedRoll,
    pitchAngle: clampedPitch,
    rawRoll: Math.round(gamma),
    rawPitch: Math.round(beta),
    gForceLateral: parseFloat(gForce.toFixed(2)),
    isCalibrated: false,
    detectedPose,
  };
}

/**
 * Physics-derived centrifugal bank angle from GPS velocity and heading turn rate:
 * tan(theta) = (v * omega) / g
 */
export function computeGpsCentrifugalLeanDeg(
  speedKmh: number,
  deltaHeadingDeg: number | null,
  dtSeconds: number
): number | null {
  if (speedKmh < 12 || deltaHeadingDeg === null || dtSeconds <= 0.2 || dtSeconds > 3.0) {
    return null;
  }
  const speedMs = speedKmh / 3.6;
  const g = 9.80665;
  const turnRateRadSec = (deltaHeadingDeg * Math.PI) / 180 / dtSeconds;
  const gpsLeanRad = Math.atan((speedMs * turnRateRadSec) / g);
  const gpsLeanDeg = (gpsLeanRad * 180) / Math.PI;
  return Math.max(-60, Math.min(60, gpsLeanDeg));
}

/**
 * MotoGP Dynamic Sensor Fusion:
 * Combines angular-rate-integrated lean, static gravity tilt, and GPS centrifugal cornering physics.
 */
export function blendGpsCentrifugalLean(
  gyroLean: number,
  speedKmh: number,
  deltaHeadingDeg: number | null,
  dtSeconds: number
): number {
  const gpsLeanDeg = computeGpsCentrifugalLeanDeg(speedKmh, deltaHeadingDeg, dtSeconds);
  if (gpsLeanDeg === null) {
    return gyroLean;
  }

  // Complementary filter: 65% responsive inertial/gyro + 35% GPS centrifugal anchor
  const blended = gyroLean * 0.65 + gpsLeanDeg * 0.35;
  return Math.max(-60, Math.min(60, Math.round(blended)));
}
