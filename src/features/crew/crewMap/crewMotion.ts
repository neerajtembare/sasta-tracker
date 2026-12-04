import { haversineDistance } from '../../routes/gpxParser';

export const MOTION_BLEND_DURATION_MS = 450;
export const MAX_DEAD_RECKON_MS = 1600;
const TELEPORT_SNAP_DISTANCE_M = 600;
const EARTH_RADIUS_M = 6371000;

export interface RiderMotionSample {
  lat: number;
  lon: number;
  speedKmh: number;
  bearing: number | null;
  isMoving: boolean;
  isStale: boolean;
}

export interface RiderMotionState extends RiderMotionSample {
  anchorLat: number;
  anchorLon: number;
  targetLat: number;
  targetLon: number;
  displayLat: number;
  displayLon: number;
  receivedAtMs: number;
  blendStartAtMs: number;
}

function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  const inv = 1 - clamped;
  return 1 - inv * inv * inv;
}

/**
 * Projects a lat/lon coordinate forward along a true bearing in degrees for a distance in meters.
 */
export function projectPointMeters(
  lat: number,
  lon: number,
  bearingDeg: number,
  distanceMeters: number
): { lat: number; lon: number } {
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lon) ||
    !Number.isFinite(bearingDeg) ||
    !Number.isFinite(distanceMeters) ||
    distanceMeters <= 0
  ) {
    return { lat, lon };
  }
  const latRad = (lat * Math.PI) / 180;
  const lonRad = (lon * Math.PI) / 180;
  const brng = (bearingDeg * Math.PI) / 180;
  const angularDist = distanceMeters / EARTH_RADIUS_M;

  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const sinAng = Math.sin(angularDist);
  const cosAng = Math.cos(angularDist);

  const nextLatRad = Math.asin(
    Math.max(-1, Math.min(1, sinLat * cosAng + cosLat * sinAng * Math.cos(brng)))
  );
  const nextLonRad =
    lonRad +
    Math.atan2(
      Math.sin(brng) * sinAng * cosLat,
      cosAng - sinLat * Math.sin(nextLatRad)
    );

  return {
    lat: (nextLatRad * 180) / Math.PI,
    lon: (nextLonRad * 180) / Math.PI,
  };
}

/**
 * Evaluates smooth interpolated + bounded dead-reckoned coordinates at timestamp `nowMs`.
 */
export function evaluateRiderMotionPosition(
  state: RiderMotionState,
  nowMs: number
): { lat: number; lon: number; isAnimating: boolean } {
  const elapsedReceiveMs = Math.max(0, nowMs - state.receivedAtMs);
  const elapsedBlendMs = Math.max(0, nowMs - state.blendStartAtMs);

  let predLat = state.targetLat;
  let predLon = state.targetLon;

  const canExtrapolate =
    state.isMoving &&
    !state.isStale &&
    state.speedKmh >= 4 &&
    state.bearing !== null &&
    Number.isFinite(state.bearing);

  const isWithinDeadReckon = canExtrapolate && elapsedReceiveMs < MAX_DEAD_RECKON_MS;
  if (canExtrapolate) {
    const extSec = Math.min(elapsedReceiveMs, MAX_DEAD_RECKON_MS) / 1000;
    const speedMs = Math.min(state.speedKmh, 250) / 3.6;
    const projected = projectPointMeters(state.targetLat, state.targetLon, state.bearing!, speedMs * extSec);
    predLat = projected.lat;
    predLon = projected.lon;
  }

  const isBlending = elapsedBlendMs < MOTION_BLEND_DURATION_MS;
  if (isBlending) {
    const t = easeOutCubic(elapsedBlendMs / MOTION_BLEND_DURATION_MS);
    return {
      lat: state.anchorLat + (predLat - state.anchorLat) * t,
      lon: state.anchorLon + (predLon - state.anchorLon) * t,
      isAnimating: true,
    };
  }

  return {
    lat: predLat,
    lon: predLon,
    isAnimating: isWithinDeadReckon,
  };
}

/**
 * Upserts a live coordinate packet while anchoring smoothly from the rider's current visual position
 * to eliminate marker teleporting between 1–1.5s GPS/MQTT updates.
 */
export function upsertRiderMotionState(
  prev: RiderMotionState | undefined,
  sample: RiderMotionSample,
  nowMs: number
): RiderMotionState {
  if (!Number.isFinite(sample.lat) || !Number.isFinite(sample.lon)) {
    return (
      prev || {
        ...sample,
        anchorLat: 0,
        anchorLon: 0,
        targetLat: 0,
        targetLon: 0,
        displayLat: 0,
        displayLon: 0,
        receivedAtMs: nowMs,
        blendStartAtMs: nowMs,
      }
    );
  }

  if (!prev) {
    return {
      ...sample,
      anchorLat: sample.lat,
      anchorLon: sample.lon,
      targetLat: sample.lat,
      targetLon: sample.lon,
      displayLat: sample.lat,
      displayLon: sample.lon,
      receivedAtMs: nowMs,
      blendStartAtMs: nowMs - MOTION_BLEND_DURATION_MS,
    };
  }

  const currentVisual = evaluateRiderMotionPosition(prev, nowMs);
  const jumpMeters = haversineDistance(currentVisual.lat, currentVisual.lon, sample.lat, sample.lon);

  if (!Number.isFinite(jumpMeters) || jumpMeters > TELEPORT_SNAP_DISTANCE_M) {
    return {
      ...sample,
      anchorLat: sample.lat,
      anchorLon: sample.lon,
      targetLat: sample.lat,
      targetLon: sample.lon,
      displayLat: sample.lat,
      displayLon: sample.lon,
      receivedAtMs: nowMs,
      blendStartAtMs: nowMs - MOTION_BLEND_DURATION_MS,
    };
  }

  return {
    ...sample,
    anchorLat: currentVisual.lat,
    anchorLon: currentVisual.lon,
    targetLat: sample.lat,
    targetLon: sample.lon,
    displayLat: currentVisual.lat,
    displayLon: currentVisual.lon,
    receivedAtMs: nowMs,
    blendStartAtMs: nowMs,
  };
}

/**
 * Computes shortest angular difference in degrees [0, 180].
 */
export function getBearingDeltaDeg(a: number | null, b: number | null): number {
  if (a === null || b === null || !Number.isFinite(a) || !Number.isFinite(b)) return 0;
  const diff = Math.abs(((a - b + 540) % 360) - 180);
  return diff;
}

/**
 * Adapts MQTT presence broadcast cadence to motion: faster (1s) when cornering or riding fast,
 * balanced (1.5s) at moderate speed, and power-saving (3s) when stationary.
 */
export function getAdaptiveBroadcastIntervalMs(
  speedKmh: number,
  movedMeters: number,
  bearingDeltaDeg: number
): number {
  const safeSpeed = Number.isFinite(speedKmh) ? Math.max(0, speedKmh) : 0;
  const safeMoved = Number.isFinite(movedMeters) ? Math.max(0, movedMeters) : 0;
  if (safeSpeed >= 20 || (safeSpeed >= 4 && bearingDeltaDeg >= 20)) {
    return 1000;
  }
  if (safeSpeed >= 2 || safeMoved >= 5) {
    return 1500;
  }
  return 3000;
}
