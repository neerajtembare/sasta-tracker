import { useCallback, useEffect, useRef, useState } from 'react';
import { RideAnalysis } from '../../shared/types';
import { getVoiceCalloutsEnabled } from '../garage/riderProfile';
import { speakAlert, stopAlert } from '../../platform/tts';
import { triggerHaptic } from '../../platform/audioChimes';
import { generateRoadRoute } from './routeGenerator';
import {
  advanceTurnNavigation,
  buildRouteNavKey,
  createInitialTurnNavigatorState,
  extractRemainingWaypoints,
  getNavVoiceMutedPref,
  getRouteDestinationCoords,
  setNavVoiceMutedPref,
  TurnGuidanceSnapshot,
  TurnNavigatorState,
} from './turnNavigator';

interface UseTurnNavigationOptions {
  activeRoute: RideAnalysis | null;
  currentCoords: { lat: number; lon: number } | null;
  currentSpeedKmh: number;
  gpsAccuracy: number | null;
  suppressVoice?: boolean;
  onReplaceRoute?: (newRoute: RideAnalysis) => void;
  onRerouteError?: (message: string) => void;
}

export interface TurnNavigationControls {
  guidance: TurnGuidanceSnapshot | null;
  isNavVoiceMuted: boolean;
  isRerouting: boolean;
  toggleNavVoiceMuted: () => void;
  triggerReroute: () => Promise<void>;
}

/**
 * Coordinates turn-by-turn navigation state across tabs (Cockpit & Crew Radar) so
 * TTS prompts fire once per maneuver without duplication when switching views.
 */
export function useTurnNavigation({
  activeRoute,
  currentCoords,
  currentSpeedKmh,
  gpsAccuracy,
  suppressVoice = false,
  onReplaceRoute,
  onRerouteError,
}: UseTurnNavigationOptions): TurnNavigationControls {
  const [isNavVoiceMuted, setIsNavVoiceMuted] = useState<boolean>(getNavVoiceMutedPref);
  const [isRerouting, setIsRerouting] = useState(false);
  const [guidance, setGuidance] = useState<TurnGuidanceSnapshot | null>(null);
  const navStateRef = useRef<TurnNavigatorState>(createInitialTurnNavigatorState(activeRoute));

  const routeKey = buildRouteNavKey(activeRoute);

  // Reset navigator state cleanly whenever a new turn-by-turn route loads or clears
  useEffect(() => {
    navStateRef.current = createInitialTurnNavigatorState(activeRoute);
    if (!routeKey) {
      setGuidance(null);
      return;
    }
    const { state: nextState, guidance: nextGuidance } = advanceTurnNavigation(
      navStateRef.current,
      activeRoute,
      currentCoords
        ? { lat: currentCoords.lat, lon: currentCoords.lon, speedKmh: currentSpeedKmh, accuracy: gpsAccuracy }
        : null
    );
    navStateRef.current = nextState;
    setGuidance(nextGuidance);
  }, [routeKey]);

  // Advance step progression & emit helmet TTS announcements on live GPS updates
  useEffect(() => {
    if (!activeRoute || !activeRoute.turnSteps || activeRoute.turnSteps.length === 0) {
      setGuidance(null);
      return;
    }

    const fix = currentCoords
      ? { lat: currentCoords.lat, lon: currentCoords.lon, speedKmh: currentSpeedKmh, accuracy: gpsAccuracy }
      : null;

    const { state: nextState, guidance: nextGuidance } = advanceTurnNavigation(
      navStateRef.current,
      activeRoute,
      fix
    );
    navStateRef.current = nextState;
    setGuidance(nextGuidance);

    if (
      nextGuidance?.spokenCue &&
      !suppressVoice &&
      !isNavVoiceMuted &&
      getVoiceCalloutsEnabled()
    ) {
      speakAlert(nextGuidance.spokenCue, { queue: 'add', rate: 1.05 });
    }
  }, [
    activeRoute,
    currentCoords?.lat,
    currentCoords?.lon,
    currentSpeedKmh,
    gpsAccuracy,
    suppressVoice,
    isNavVoiceMuted,
  ]);

  const toggleNavVoiceMuted = useCallback(() => {
    triggerHaptic(20);
    setIsNavVoiceMuted(prev => {
      const next = !prev;
      setNavVoiceMutedPref(next);
      if (next) {
        stopAlert();
      }
      return next;
    });
  }, []);

  const triggerReroute = useCallback(async () => {
    const dest = getRouteDestinationCoords(activeRoute);
    if (!dest || !currentCoords || isRerouting) return;
    triggerHaptic(35);
    setIsRerouting(true);
    try {
      const remainingStops = extractRemainingWaypoints(activeRoute, currentCoords);
      const updated = await generateRoadRoute(
        { lat: currentCoords.lat, lon: currentCoords.lon },
        dest,
        { waypoints: remainingStops }
      );
      onReplaceRoute?.(updated.analysis);
    } catch (err: any) {
      onRerouteError?.(err?.message || 'Could not recompute road route.');
    } finally {
      setIsRerouting(false);
    }
  }, [activeRoute, currentCoords, isRerouting, onReplaceRoute, onRerouteError]);

  return {
    guidance,
    isNavVoiceMuted,
    isRerouting,
    toggleNavVoiceMuted,
    triggerReroute,
  };
}
