import { RideAnalysis, RouteTurnStep } from '../../shared/types';
import { getCrossTrackDistanceMeters } from '../crew/convoyWatchdog';
import { haversineDistance } from './gpxParser';
import type { RouteStopInput } from './routeGenerator';

export interface StepAnnouncedFlags {
  approach?: boolean;
  action?: boolean;
}

export interface TurnNavigatorState {
  routeKey: string;
  targetStepIndex: number;
  arrived: boolean;
  offRouteStreak: number;
  isOffRoute: boolean;
  announcedSteps: Record<number, StepAnnouncedFlags>;
  announcedArrival: boolean;
}

export interface TurnGuidanceSnapshot {
  currentStep: RouteTurnStep;
  followingStep: RouteTurnStep | null;
  targetStepIndex: number;
  totalSteps: number;
  distanceToStepMeters: number;
  remainingRouteKm: number;
  remainingDurationSeconds: number;
  isOffRoute: boolean;
  offRouteMeters: number;
  arrived: boolean;
  spokenCue: string | null;
}

const KEY_NAV_VOICE_MUTED = 'throttlelog_nav_voice_muted';
const MAX_TRUSTED_GPS_ACCURACY_M = 65;
const OFF_ROUTE_THRESHOLD_M = 120;
const OFF_ROUTE_CONSECUTIVE_FIXES = 3;

export function getNavVoiceMutedPref(): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    return localStorage.getItem(KEY_NAV_VOICE_MUTED) === 'true';
  } catch {
    return false;
  }
}

export function setNavVoiceMutedPref(muted: boolean): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(KEY_NAV_VOICE_MUTED, String(muted));
  } catch {}
}

export function buildRouteNavKey(route: Pick<RideAnalysis, 'name' | 'totalDistanceKm' | 'points' | 'turnSteps'> | null): string {
  if (!route || !route.points?.length || !route.turnSteps?.length) return '';
  const first = route.points[0];
  const last = route.points[route.points.length - 1];
  return `${route.name || ''}|${route.totalDistanceKm}|${route.turnSteps.length}|${first.lat.toFixed(4)},${first.lon.toFixed(4)}->${last.lat.toFixed(4)},${last.lon.toFixed(4)}`;
}

function isValidStepLocation(loc?: [number, number]): loc is [number, number] {
  if (!Array.isArray(loc) || loc.length < 2) return false;
  const [lon, lat] = loc;
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
}

/**
 * Skips initial 'depart' origin maneuver when follow-up road maneuvers exist so
 * guidance immediately targets the first upcoming turn instead of points behind the rider.
 */
export function getInitialTargetStepIndex(steps: RouteTurnStep[]): number {
  if (steps.length > 1 && (steps[0]?.type || '').toLowerCase() === 'depart') {
    return 1;
  }
  return 0;
}

export function createInitialTurnNavigatorState(route: RideAnalysis | null): TurnNavigatorState {
  const steps = route?.turnSteps || [];
  return {
    routeKey: buildRouteNavKey(route),
    targetStepIndex: getInitialTargetStepIndex(steps),
    arrived: false,
    offRouteStreak: 0,
    isOffRoute: false,
    announcedSteps: {},
    announcedArrival: false,
  };
}

export function formatMetersForSpeech(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return 'now';
  if (meters >= 1000) {
    const km = meters / 1000;
    const rounded = km >= 10 ? Math.round(km) : Number(km.toFixed(1));
    return `${rounded} kilometer${rounded === 1 ? '' : 's'}`;
  }
  const roundedMeters = Math.max(50, Math.round(meters / 50) * 50);
  return `${roundedMeters} meters`;
}

export function formatTurnDistanceCompact(meters: number, unitSystem: 'metric' | 'imperial' = 'metric'): string {
  if (!Number.isFinite(meters) || meters < 0) return '—';
  if (unitSystem === 'imperial') {
    const feet = meters * 3.28084;
    if (feet < 1000) return `${Math.max(25, Math.round(feet / 25) * 25)} ft`;
    const miles = meters / 1609.344;
    return `${miles >= 10 ? miles.toFixed(0) : miles.toFixed(1)} mi`;
  }
  if (meters < 1000) {
    const rounded = Math.max(10, Math.round(meters / 10) * 10);
    return `${rounded} m`;
  }
  const km = meters / 1000;
  return `${km >= 10 ? km.toFixed(0) : km.toFixed(1)} km`;
}

export function formatEtaCompact(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  const totalMin = Math.max(1, Math.round(seconds / 60));
  if (totalMin < 60) return `${totalMin} min`;
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

function stepDistanceMeters(lat: number, lon: number, step: RouteTurnStep): number {
  if (!isValidStepLocation(step.location)) return Infinity;
  return haversineDistance(lat, lon, step.location[1], step.location[0]);
}

function getRemainingAfterStep(steps: RouteTurnStep[], startIdx: number): { distMeters: number; durationSeconds: number } {
  let distMeters = 0;
  let durationSeconds = 0;
  for (let i = startIdx; i < steps.length; i++) {
    distMeters += Math.max(0, steps[i].distanceMeters || 0);
    durationSeconds += Math.max(0, steps[i].durationSeconds || 0);
  }
  return { distMeters, durationSeconds };
}

function computeVoiceCue(
  step: RouteTurnStep,
  stepIndex: number,
  distanceToStepMeters: number,
  speedKmh: number,
  arrived: boolean,
  prevArrived: boolean,
  announcedSteps: Record<number, StepAnnouncedFlags>,
  announcedArrival: boolean
): {
  cue: string | null;
  announcedSteps: Record<number, StepAnnouncedFlags>;
  announcedArrival: boolean;
} {
  if (arrived) {
    if (!prevArrived && !announcedArrival) {
      return {
        cue: 'You have arrived at your destination.',
        announcedSteps,
        announcedArrival: true,
      };
    }
    return { cue: null, announcedSteps, announcedArrival };
  }

  const prevFlags = announcedSteps[stepIndex] || {};
  const isHighway = Number.isFinite(speedKmh) && speedKmh >= 60;
  const actionThresholdM = isHighway ? 115 : 75;
  const approachThresholdM = isHighway ? 600 : 350;

  if (distanceToStepMeters <= actionThresholdM && !prevFlags.action) {
    return {
      cue: step.instruction,
      announcedSteps: {
        ...announcedSteps,
        [stepIndex]: { ...prevFlags, approach: true, action: true },
      },
      announcedArrival,
    };
  }

  if (
    distanceToStepMeters <= approachThresholdM &&
    distanceToStepMeters > actionThresholdM + 30 &&
    !prevFlags.approach
  ) {
    return {
      cue: `In ${formatMetersForSpeech(distanceToStepMeters)}, ${step.instruction.charAt(0).toLowerCase()}${step.instruction.slice(1)}`,
      announcedSteps: {
        ...announcedSteps,
        [stepIndex]: { ...prevFlags, approach: true },
      },
      announcedArrival,
    };
  }

  return { cue: null, announcedSteps, announcedArrival };
}

/**
 * Pure turn-by-turn progression step. Accepts current GPS fix + previous state and returns
 * the updated immutable state + UI/TTS snapshot.
 */
export function advanceTurnNavigation(
  prevState: TurnNavigatorState,
  route: RideAnalysis | null,
  fix: { lat: number; lon: number; speedKmh?: number; accuracy?: number | null } | null
): { state: TurnNavigatorState; guidance: TurnGuidanceSnapshot | null } {
  const steps = route?.turnSteps;
  if (!route || !steps || steps.length === 0) {
    return { state: prevState, guidance: null };
  }

  const routeKey = buildRouteNavKey(route);
  const baseState =
    prevState.routeKey === routeKey
      ? prevState
      : createInitialTurnNavigatorState(route);

  let targetIdx = Math.min(Math.max(0, baseState.targetStepIndex), steps.length - 1);
  let arrived = baseState.arrived;
  let offRouteStreak = baseState.offRouteStreak;
  let isOffRoute = baseState.isOffRoute;
  let announcedSteps = baseState.announcedSteps;
  let announcedArrival = baseState.announcedArrival;

  const hasTrustedFix = Boolean(
    fix &&
    Number.isFinite(fix.lat) &&
    Number.isFinite(fix.lon) &&
    (fix.accuracy == null || !Number.isFinite(fix.accuracy) || fix.accuracy <= MAX_TRUSTED_GPS_ACCURACY_M)
  );

  let distanceToStepMeters = Math.max(0, steps[Math.max(0, targetIdx - 1)]?.distanceMeters || steps[targetIdx]?.distanceMeters || 0);
  let offRouteMeters = 0;
  let spokenCue: string | null = null;

  if (fix && hasTrustedFix) {
    const speedKmh = Number.isFinite(fix.speedKmh) ? Math.max(0, fix.speedKmh!) : 0;
    const speedMs = speedKmh / 3.6;
    const arriveRadiusM = targetIdx === steps.length - 1
      ? 35
      : Math.min(55, Math.max(28, speedMs * 2.2));

    let curDist = stepDistanceMeters(fix.lat, fix.lon, steps[targetIdx]);

    // Step progression + forward catch-up if an intermediate turn was cleared quickly
    if (!arrived) {
      if (curDist <= arriveRadiusM) {
        if (targetIdx < steps.length - 1) {
          targetIdx += 1;
        } else {
          arrived = true;
        }
      } else {
        const lookaheadLimit = Math.min(steps.length - 1, targetIdx + 4);
        for (let j = targetIdx + 1; j <= lookaheadLimit; j++) {
          const downstreamDist = stepDistanceMeters(fix.lat, fix.lon, steps[j]);
          if (downstreamDist <= 45 && curDist > 85) {
            targetIdx = j < steps.length - 1 ? j + 1 : j;
            break;
          }
        }
      }
      curDist = stepDistanceMeters(fix.lat, fix.lon, steps[targetIdx]);
    }

    distanceToStepMeters = Number.isFinite(curDist)
      ? Math.round(curDist)
      : Math.max(0, steps[targetIdx].distanceMeters || 0);

    // Off-route cross-track check on real road geometry
    if (!route.isFallbackStraightLine && route.points && route.points.length >= 2 && !arrived) {
      const routePts: Array<{ lat: number; lon: number }> = route.points;
      offRouteMeters = Math.round(getCrossTrackDistanceMeters(fix.lat, fix.lon, routePts));
      if (offRouteMeters > OFF_ROUTE_THRESHOLD_M) {
        offRouteStreak += 1;
        if (offRouteStreak >= OFF_ROUTE_CONSECUTIVE_FIXES) {
          isOffRoute = true;
        }
      } else {
        offRouteStreak = 0;
        isOffRoute = false;
      }
    } else {
      offRouteStreak = 0;
      isOffRoute = false;
    }

    const voiceResult = computeVoiceCue(
      steps[targetIdx],
      targetIdx,
      distanceToStepMeters,
      speedKmh,
      arrived,
      baseState.arrived,
      announcedSteps,
      announcedArrival
    );
    spokenCue = voiceResult.cue;
    announcedSteps = voiceResult.announcedSteps;
    announcedArrival = voiceResult.announcedArrival;
  }

  const isAtFinalArrivalStep = targetIdx === steps.length - 1;
  const tail = arrived || isAtFinalArrivalStep
    ? { distMeters: 0, durationSeconds: 0 }
    : getRemainingAfterStep(steps, targetIdx);
  const currentStepObj = steps[targetIdx];
  const refDuration = targetIdx > 0
    ? Math.max(0, steps[targetIdx - 1]?.durationSeconds || 0)
    : Math.max(0, currentStepObj?.durationSeconds || 0);
  const refDist = targetIdx > 0
    ? Math.max(1, steps[targetIdx - 1]?.distanceMeters || 1)
    : Math.max(1, currentStepObj?.distanceMeters || 1);
  const legRemainingSeconds = arrived
    ? 0
    : Math.round(Math.min(1, Math.max(0, distanceToStepMeters / refDist)) * refDuration);

  const remainingRouteKm = arrived
    ? 0
    : Number(((distanceToStepMeters + tail.distMeters) / 1000).toFixed(2));
  const remainingDurationSeconds = arrived ? 0 : legRemainingSeconds + tail.durationSeconds;

  const nextState: TurnNavigatorState = {
    routeKey,
    targetStepIndex: targetIdx,
    arrived,
    offRouteStreak,
    isOffRoute,
    announcedSteps,
    announcedArrival,
  };

  return {
    state: nextState,
    guidance: {
      currentStep: currentStepObj,
      followingStep: targetIdx + 1 < steps.length ? steps[targetIdx + 1] : null,
      targetStepIndex: targetIdx,
      totalSteps: steps.length,
      distanceToStepMeters,
      remainingRouteKm,
      remainingDurationSeconds,
      isOffRoute,
      offRouteMeters,
      arrived,
      spokenCue,
    },
  };
}

export function getRouteDestinationCoords(route: RideAnalysis | null): { lat: number; lon: number; name?: string } | null {
  if (!route || !route.points || route.points.length === 0) return null;
  const last = route.points[route.points.length - 1];
  if (!Number.isFinite(last.lat) || !Number.isFinite(last.lon)) return null;
  return { lat: last.lat, lon: last.lon, name: route.name };
}

export function extractRemainingWaypoints(
  route: RideAnalysis | null,
  currentCoords: { lat: number; lon: number } | null
): RouteStopInput[] {
  if (!route?.pitStops?.length) return [];
  const manualStops = route.pitStops.filter(s => !s.isAutoDetected);
  const filtered = currentCoords
    ? manualStops.filter(s => haversineDistance(currentCoords.lat, currentCoords.lon, s.lat, s.lon) > 75)
    : manualStops;
  return filtered.map(s => ({ lat: s.lat, lon: s.lon, name: s.locationName || s.name }));
}
