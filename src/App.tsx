/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import { Navbar } from './app/Navbar';
import { LiveCockpitLogger } from './features/cockpit/LiveCockpitLogger';
import { LandingView } from './features/onboarding/LandingView';
import { CalloutBanner } from './features/crew/CalloutBanner';

const CrewDashboard = lazy(() => import('./features/crew/CrewDashboard').then(m => ({ default: m.CrewDashboard })));
const FaqAndArchitecture = lazy(() => import('./features/onboarding/FaqAndArchitecture').then(m => ({ default: m.FaqAndArchitecture })));
import { ErrorBoundary } from './app/ErrorBoundary';
import { AppSecondaryNav } from './app/AppSecondaryNav';
import { AppAnalysisView } from './app/AppAnalysisView';
import { AppModalHost } from './app/AppModalHost';
import {
  getRiderProfile,
  BackgroundTrackingMode,
  getBackgroundTrackingMode,
  hasCompletedPermissionsSetup,
} from './features/garage/riderProfile';
import { convertDistance, readMigratedStorageKey, writeMigratedStorageKey } from './shared/units';
import { crashDetector, CrashEvent } from './features/cockpit/crashDetection';
import { useGroupRide } from './features/crew/useGroupRide';
import { useGPS } from './features/cockpit/useGPS';
import { parseGPX } from './features/routes/gpxParser';
import { exportAnalysisToGPX, exportPointsToGPX } from './features/routes/gpxExporter';
import { useTurnNavigation } from './features/routes/useTurnNavigation';
import { triggerHaptic } from './platform/audioChimes';
import {
  startNativeRadarKeepAlive,
  stopNativeRadarKeepAlive,
  addNativeCrashListener,
  getNativeLastSharedText,
  clearNativeLastSharedText,
  addNativeSharedTextListener,
  setNativeShowWhenLocked,
  addNativeHardwareTriggerListener,
  addNativeAutomationListener,
  getPendingNativeAutomationAction,
} from './platform/nativeKeepAlive';
import { getShowOverLockScreenPref, getHardwareAutoTriggerPref } from './platform/speedVolume';
import { saveRideToGarage, updateGarageRide } from './features/garage/storage';
import { restorePersistentVaultOnBoot, schedulePersistentVaultSync } from './features/garage/persistentVault';
import { runConvoyWatchdog, triggerConvoyRollCall, resetConvoyWatchdog } from './features/crew/convoyWatchdog';
import { RideAnalysis, PitStop, TrackPoint, AppTheme, UnitSystem } from './shared/types';
import { AlertTriangle, X } from 'lucide-react';

export type AppTab = 'home' | 'analysis' | 'cockpit' | 'crew' | 'faq';
export type AnalysisSubTab = 'map' | 'telemetry' | 'timeline' | 'bike';

export default function App() {
  const [currentTab, setCurrentTabState] = useState<AppTab>(() => {
    try {
      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const tabParam = params.get('tab');
        if (tabParam && ['home', 'analysis', 'cockpit', 'crew', 'faq'].includes(tabParam)) {
          return tabParam as AppTab;
        }
        if (params.get('room') || params.get('crew') || params.get('squad')) return 'crew';
        const sessionTab = sessionStorage.getItem('throttlelog_session_tab') || sessionStorage.getItem('sasta_session_tab');
        if (sessionTab && ['home', 'cockpit', 'crew', 'faq'].includes(sessionTab)) {
          return sessionTab as AppTab;
        }
        const profile = getRiderProfile();
        if (profile.defaultStartupScreen === 'cockpit') return 'cockpit';
        if (profile.defaultStartupScreen === 'map') return 'crew';
        return 'home';
      }
    } catch { }
    return 'home';
  });

  const pendingTabHistoryRef = useRef<boolean>(false);
  const hasMountedTabSyncRef = useRef<boolean>(false);

  const setCurrentTab = useCallback((action: AppTab | ((prev: AppTab) => AppTab), pushHistory: boolean = true) => {
    pendingTabHistoryRef.current = pushHistory;
    setCurrentTabState(action);
  }, []);

  useEffect(() => {
    try {
      sessionStorage.setItem('throttlelog_session_tab', currentTab);
      sessionStorage.setItem('sasta_session_tab', currentTab);
      writeMigratedStorageKey({
        key: 'throttlelog_active_tab',
        value: currentTab,
        legacyKey: 'sasta_active_tab',
      });
    } catch { }

    if (!hasMountedTabSyncRef.current) {
      hasMountedTabSyncRef.current = true;
      pendingTabHistoryRef.current = false;
      return;
    }

    const shouldPush = pendingTabHistoryRef.current;
    pendingTabHistoryRef.current = false;
    if (shouldPush && typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        if (url.searchParams.get('tab') !== currentTab) {
          url.searchParams.set('tab', currentTab);
          window.history.pushState({ sastaTab: currentTab }, '', url.toString());
        }
      } catch { }
    }
  }, [currentTab]);
  // Don't preload demo ride — let landing page be the entry point
  const [analysis, setAnalysis] = useState<RideAnalysis | null>(null);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const sessionNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showSessionNotice = useCallback((message: string, durationMs: number = 4000) => {
    if (sessionNoticeTimerRef.current) {
      clearTimeout(sessionNoticeTimerRef.current);
    }
    setSessionNotice(message);
    sessionNoticeTimerRef.current = setTimeout(() => {
      sessionNoticeTimerRef.current = null;
      setSessionNotice(null);
    }, durationMs);
  }, []);
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const [isRecordingLive, setIsRecordingLive] = useState<boolean>(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isGarageOpen, setIsGarageOpen] = useState<boolean>(false);
  const [isDiagnosticsOpen, setIsDiagnosticsOpen] = useState<boolean>(false);
  const [isDownloadModalOpen, setIsDownloadModalOpen] = useState<boolean>(false);
  const [finishedRideSummary, setFinishedRideSummary] = useState<{
    distanceKm: number;
    durationMin: number;
    maxSpeedKmh: number;
  } | null>(null);

  // Global Unit System locked to Metric (KM/H)
  const unitSystem: UnitSystem = 'metric';

  // Unified Single Source of Truth for GPS Tracking across Cockpit & Crew
  const [gps, controls] = useGPS(unitSystem);

  // Keep isRecordingLive in sync with gps.isRecording
  useEffect(() => {
    setIsRecordingLive(gps.isRecording);
  }, [gps.isRecording]);

  // Global Theme State
  const [theme, setTheme] = useState<AppTheme>(() => {
    const saved = readMigratedStorageKey('throttlelog_theme', 'sasta_theme');
    return (saved === 'light' || saved === 'dark') ? (saved as AppTheme) : 'dark';
  });

  const hasMountedThemeRef = useRef<boolean>(false);
  const toggleTheme = useCallback(() => {
    setTheme(prev => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  useEffect(() => {
    if (!hasMountedThemeRef.current) {
      hasMountedThemeRef.current = true;
      return;
    }
    writeMigratedStorageKey({
      key: 'throttlelog_theme',
      value: theme,
      legacyKey: 'sasta_theme',
    });
    schedulePersistentVaultSync();
  }, [theme]);

  // Keep <html class="dark">, color-scheme, body bg, and browser theme-color synchronized with theme
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const isLightTheme = theme === 'light';
    document.documentElement.classList.toggle('dark', !isLightTheme);
    document.documentElement.style.colorScheme = isLightTheme ? 'light' : 'dark';
    const bgHex = isLightTheme ? '#f1f5f9' : '#080c10';
    const fgHex = isLightTheme ? '#0f172a' : '#e2e8f0';
    document.body.style.backgroundColor = bgHex;
    document.body.style.color = fgHex;
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', bgHex);
    }
  }, [theme]);

  // Stop & Ride details editing state
  const [isStopEditorOpen, setIsStopEditorOpen] = useState<boolean>(false);
  const [stopToEdit, setStopToEdit] = useState<PitStop | null>(null);
  const [defaultStopPoint, setDefaultStopPoint] = useState<TrackPoint | null>(null);
  const [isRideNameEditorOpen, setIsRideNameEditorOpen] = useState<boolean>(false);
  const [isCalibrationOpen, setIsCalibrationOpen] = useState<boolean>(false);
  const [isShareModalOpen, setIsShareModalOpen] = useState<boolean>(false);
  const [isReportModalOpen, setIsReportModalOpen] = useState<boolean>(false);
  const [isCompareModalOpen, setIsCompareModalOpen] = useState<boolean>(false);
  const [isCloudSyncOpen, setIsCloudSyncOpen] = useState<boolean>(false);
  const [isPermissionsModalOpen, setIsPermissionsModalOpen] = useState<boolean>(false);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState<boolean>(false);
  const [isGoogleMapsModalOpen, setIsGoogleMapsModalOpen] = useState<boolean>(false);
  const [sharedIntentText, setSharedIntentText] = useState<string | null>(null);
  const [backgroundMode, setBackgroundMode] = useState<BackgroundTrackingMode>(getBackgroundTrackingMode);
  const [hardwarePrompt, setHardwarePrompt] = useState<{
    mode: 'start' | 'stop';
    title: string;
    subtitle: string;
  } | null>(null);

  // Ordered LIFO modal stack so browser / Android Back closes only the topmost active modal
  const modalStackRef = useRef<Array<{ key: string; close: () => void }>>([]);
  const prevOpenStatesRef = useRef<Record<string, boolean>>({});
  const popTriggeredCloseRef = useRef(false);
  const pendingHistoryBacksRef = useRef(0);

  const modalEntries = React.useMemo(() => [
    { key: 'profile', open: isProfileModalOpen, close: () => setIsProfileModalOpen(false) },
    { key: 'garage', open: isGarageOpen, close: () => setIsGarageOpen(false) },
    { key: 'cloud', open: isCloudSyncOpen, close: () => setIsCloudSyncOpen(false) },
    { key: 'download', open: isDownloadModalOpen, close: () => setIsDownloadModalOpen(false) },
    { key: 'permissions', open: isPermissionsModalOpen, close: () => setIsPermissionsModalOpen(false) },
    { key: 'gmaps', open: isGoogleMapsModalOpen, close: () => setIsGoogleMapsModalOpen(false) },
    { key: 'diagnostics', open: isDiagnosticsOpen, close: () => setIsDiagnosticsOpen(false) },
    { key: 'stop', open: isStopEditorOpen, close: () => setIsStopEditorOpen(false) },
    { key: 'ridename', open: isRideNameEditorOpen, close: () => setIsRideNameEditorOpen(false) },
    { key: 'calibration', open: isCalibrationOpen, close: () => setIsCalibrationOpen(false) },
    { key: 'share', open: isShareModalOpen, close: () => setIsShareModalOpen(false) },
    { key: 'report', open: isReportModalOpen, close: () => setIsReportModalOpen(false) },
    { key: 'compare', open: isCompareModalOpen, close: () => setIsCompareModalOpen(false) },
  ], [
    isProfileModalOpen, isGarageOpen, isCloudSyncOpen, isDownloadModalOpen, isPermissionsModalOpen,
    isGoogleMapsModalOpen, isDiagnosticsOpen, isStopEditorOpen,
    isRideNameEditorOpen, isCalibrationOpen, isShareModalOpen, isReportModalOpen, isCompareModalOpen,
  ]);

  const closeTopModal = useCallback(() => {
    const top = modalStackRef.current.pop();
    if (top) {
      top.close();
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    const closingKeys: string[] = [];
    const openingEntries: Array<{ key: string; close: () => void }> = [];

    modalEntries.forEach((entry) => {
      const wasOpen = Boolean(prevOpenStatesRef.current[entry.key]);
      if (entry.open && !wasOpen) {
        openingEntries.push({ key: entry.key, close: entry.close });
      } else if (!entry.open && wasOpen) {
        closingKeys.push(entry.key);
      }
      prevOpenStatesRef.current[entry.key] = entry.open;
    });

    let poppedMatchingHistory = false;
    closingKeys.forEach((key) => {
      const idx = modalStackRef.current.findIndex(m => m.key === key);
      if (idx >= 0) {
        modalStackRef.current.splice(idx, 1);
        if (typeof window !== 'undefined' && window.history.state?.throttlelogModal === key) {
          poppedMatchingHistory = true;
        }
      }
    });

    if (closingKeys.length > 0 && openingEntries.length > 0 && poppedMatchingHistory) {
      // Handoff transition (e.g. Settings -> Permissions): swap history state in place without async back() race
      openingEntries.forEach((entry, idx) => {
        modalStackRef.current = [...modalStackRef.current.filter(m => m.key !== entry.key), entry];
        if (typeof window !== 'undefined') {
          try {
            if (idx === 0) {
              window.history.replaceState({ throttlelogModal: entry.key }, '');
            } else {
              window.history.pushState({ throttlelogModal: entry.key }, '');
            }
          } catch { }
        }
      });
    } else {
      if (poppedMatchingHistory && !popTriggeredCloseRef.current && openingEntries.length === 0 && typeof window !== 'undefined') {
        try {
          pendingHistoryBacksRef.current += 1;
          window.history.back();
        } catch { }
      }
      openingEntries.forEach((entry) => {
        modalStackRef.current = [...modalStackRef.current.filter(m => m.key !== entry.key), entry];
        if (typeof window !== 'undefined') {
          try {
            window.history.pushState({ throttlelogModal: entry.key }, '');
          } catch { }
        }
      });
    }

    popTriggeredCloseRef.current = false;
  }, [modalEntries]);

  // Global popstate handler for back / forward navigation and LIFO modal dismissal
  useEffect(() => {
    const handlePopState = (e: PopStateEvent) => {
      if (pendingHistoryBacksRef.current > 0) {
        pendingHistoryBacksRef.current -= 1;
        return;
      }

      if (modalStackRef.current.length > 0) {
        popTriggeredCloseRef.current = true;
        closeTopModal();
        return;
      }

      try {
        const params = new URLSearchParams(window.location.search);
        const tab = (e.state?.sastaTab || params.get('tab')) as AppTab;
        if (tab && ['home', 'analysis', 'cockpit', 'crew', 'faq'].includes(tab)) {
          setCurrentTab(tab, false);
        }
      } catch { }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, [closeTopModal, setCurrentTab]);
  const groupRide = useGroupRide();
  const [myLocation, setMyLocation] = useState<{
    lat: number;
    lon: number;
    speedKmh: number;
    heading: number | null;
    accuracy?: number | null;
  } | null>(null);
  const [currentRideId, setCurrentRideId] = useState<string | null>(null);
  const [analysisSubTab, setAnalysisSubTab] = useState<AnalysisSubTab>('map');
  const [focusedCoordinate, setFocusedCoordinate] = useState<{ lat: number; lon: number; label?: string } | null>(null);
  const [crashModalEvent, setCrashModalEvent] = useState<CrashEvent | null>(null);
  const turnNavigation = useTurnNavigation({
    activeRoute: analysis,
    currentCoords: gps.currentCoords,
    currentSpeedKmh: gps.currentSpeedKmh,
    gpsAccuracy: gps.gpsAccuracy,
    suppressVoice: Boolean(crashModalEvent || groupRide.sosAlert),
    onReplaceRoute: useCallback((updatedRoute: RideAnalysis) => {
      isLocallyInitiatedRouteRef.current = groupRide.isOnRadar;
      lastBroadcastRouteKeyRef.current = null;
      setAnalysis(updatedRoute);
      setCurrentRideId(null);
      setScrubIndex(null);
      showSessionNotice(`Route recalculated (${updatedRoute.totalDistanceKm} km remaining).`, 4000);
    }, [groupRide.isOnRadar, showSessionNotice]),
    onRerouteError: useCallback((msg: string) => {
      showSessionNotice(msg, 4000);
    }, [showSessionNotice]),
  });

  // High-G Impact & Crash Detection Listener (DOM WebView sensors + Native Android Foreground Accelerometer)
  useEffect(() => {
    crashDetector.startListening((event) => {
      setCrashModalEvent(event);
    });

    let cancelled = false;
    let cleanupNative: (() => void) | null = null;
    addNativeCrashListener((nativeData) => {
      crashDetector.notifyExternalCrash({
        timestamp: nativeData.timestamp || Date.now(),
        peakG: nativeData.peakG,
        preImpactSpeedKmh: nativeData.preImpactSpeedKmh,
      });
    }).then((unsub) => {
      if (cancelled) {
        if (unsub) unsub();
      } else if (unsub) {
        cleanupNative = unsub;
      }
    });

    return () => {
      cancelled = true;
      crashDetector.stopListening();
      if (cleanupNative) cleanupNative();
    };
  }, []);

  const triggerSosRef = useRef(groupRide.triggerSos);
  triggerSosRef.current = groupRide.triggerSos;
  const updateRiderNameRef = useRef(groupRide.updateRiderName);
  updateRiderNameRef.current = groupRide.updateRiderName;

  const handleConfirmCrashSos = useCallback(() => {
    setCrashModalEvent(null);
    triggerSosRef.current();
    showSessionNotice('🚨 Emergency SOS automatically broadcast to squad after impact!', 8000);
  }, [showSessionNotice]);

  const handleCancelCrashSos = useCallback(() => {
    setCrashModalEvent(null);
    triggerHaptic(40);
  }, []);

  // Motorcycle Convoy Safety & Audio Watchdog State
  const [convoyAlert, setConvoyAlert] = useState<{
    id: string;
    title: string;
    message: string;
    icon: string;
    color: string;
    type: 'battery' | 'separation' | 'rabbit' | 'deviation' | 'rollcall';
    timestamp: number;
  } | null>(null);

  // Auto-dismiss convoy banner alert after 8 seconds
  useEffect(() => {
    if (!convoyAlert) return;
    const timer = setTimeout(() => {
      setConvoyAlert(null);
    }, 8000);
    return () => clearTimeout(timer);
  }, [convoyAlert]);

  const watchdogSnapshotRef = useRef({
    myLocation,
    myBattery: groupRide.myBattery,
    members: groupRide.members,
    activeRoutePoints: undefined as Array<{ lat: number; lon: number }> | undefined,
    unitSystem,
  });
  watchdogSnapshotRef.current = {
    myLocation,
    myBattery: groupRide.myBattery,
    members: groupRide.members,
    activeRoutePoints: analysis?.points?.map(p => ({ lat: p.lat, lon: p.lon })),
    unitSystem,
  };

  // Periodic Convoy Watchdog (kept stable across 1Hz GPS ticks via watchdogSnapshotRef)
  useEffect(() => {
    const isConvoyActive = (gps.isTrackingActive ?? true) && (groupRide.isOnRadar || isRecordingLive);
    if (!isConvoyActive) {
      resetConvoyWatchdog(groupRide.isOnRadar ? groupRide.roomCode : 'solo');
      return;
    }

    const sessionKey = groupRide.isOnRadar ? `crew:${groupRide.roomCode}` : 'solo';
    const interval = setInterval(() => {
      const snap = watchdogSnapshotRef.current;
      runConvoyWatchdog({
        sessionKey,
        myLocation: snap.myLocation,
        myBattery: snap.myBattery,
        members: snap.members,
        activeRoutePoints: snap.activeRoutePoints,
        unitSystem: snap.unitSystem,
        onAlertBanner: (alert) => {
          setConvoyAlert({
            id: 'alert_' + Date.now(),
            ...alert,
            timestamp: Date.now(),
          });
        },
      });
    }, 4000);

    return () => clearInterval(interval);
  }, [
    groupRide.isOnRadar,
    groupRide.roomCode,
    isRecordingLive,
    gps.isTrackingActive,
  ]);

  // Manual On-Demand Squad Roll Call (e.g. from AppDrawer or Map Capsule)
  const handleManualRollCall = useCallback(() => {
    triggerConvoyRollCall(
      {
        myLocation,
        myBattery: groupRide.myBattery,
        members: groupRide.members,
        unitSystem,
        onAlertBanner: (alert) => {
          setConvoyAlert({
            id: 'rollcall_' + Date.now(),
            ...alert,
            timestamp: Date.now(),
          });
        },
      },
      true
    );
  }, [myLocation, groupRide.myBattery, groupRide.members, unitSystem]);

  // Native Android Foreground Service & Keep-Alive (guarantees GPS, WebSocket survive backgrounding, & handlebar mount screen stays awake)
  useEffect(() => {
    const isGpsActive = gps.isTrackingActive ?? true;
    const shouldKeepAlive = isGpsActive && (isRecordingLive || groupRide.isOnRadar);
    if (shouldKeepAlive) {
      startNativeRadarKeepAlive(gps.mountMode === 'pocket');
    } else {
      stopNativeRadarKeepAlive();
    }
  }, [isRecordingLive, groupRide.isOnRadar, gps.isTrackingActive, gps.mountMode]);

  // Check for shared links or text coming from Android Share Sheet (e.g. Google Maps -> Share -> ThrottleLog)
  useEffect(() => {
    let cancelled = false;
    let cleanupListener: (() => void) | null = null;

    const handleSharedPayload = async (shared: string | null) => {
      if (shared && shared.trim()) {
        await clearNativeLastSharedText();
        if (!cancelled) {
          setSharedIntentText(shared.trim());
          setIsGoogleMapsModalOpen(true);
        }
      }
    };

    const checkSharedText = async () => {
      const shared = await getNativeLastSharedText();
      await handleSharedPayload(shared);
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkSharedText();
      }
    };

    addNativeSharedTextListener((text) => {
      handleSharedPayload(text);
    }).then((unsub) => {
      if (cancelled) {
        if (unsub) unsub();
      } else if (unsub) {
        cleanupListener = unsub;
      }
    });

    checkSharedText();
    window.addEventListener('focus', checkSharedText);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      if (cleanupListener) cleanupListener();
      window.removeEventListener('focus', checkSharedText);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Auto-restore local rides & profile from surviving APK vault after fresh install
  useEffect(() => {
    let active = true;
    restorePersistentVaultOnBoot()
      .then((res) => {
        if (!active) return;
        if (res.restoredProfile) {
          const restored = getRiderProfile();
          updateRiderNameRef.current(restored.callsign, restored.bikeModel, restored.color);
          const restoredTheme = readMigratedStorageKey('throttlelog_theme', 'sasta_theme');
          if (restoredTheme === 'light' || restoredTheme === 'dark') {
            setTheme(restoredTheme);
          }
          setBackgroundMode(getBackgroundTrackingMode());
          setNativeShowWhenLocked(getShowOverLockScreenPref()).catch(() => {});
          window.dispatchEvent(new CustomEvent('throttlelog-hud-prefs'));
        }
        if (res.restoredRides > 0) {
          window.dispatchEvent(new CustomEvent('throttlelog-garage-updated'));
          showSessionNotice(`Restored ${res.restoredRides} saved ride${res.restoredRides === 1 ? '' : 's'} from local backup.`, 5000);
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  // Background Tracking Mode Visibility Watcher (Gracefully halts background GPS service if user chose stop_on_exit)
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        if (backgroundMode === 'stop_on_exit' && !isRecordingLive) {
          stopNativeRadarKeepAlive();
        }
      } else if (document.visibilityState === 'visible') {
        const isGpsActive = gps.isTrackingActive ?? true;
        if (isGpsActive && (isRecordingLive || groupRide.isOnRadar)) {
          startNativeRadarKeepAlive(gps.mountMode === 'pocket');
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [backgroundMode, isRecordingLive, gps.isTrackingActive, groupRide.isOnRadar, gps.mountMode]);

  // Unified Privacy & Stop Tracking Handler (zero-battery standby, stops GPS watch, kills native keep-alive & MQTT broadcasts)
  const handleToggleTracking = useCallback((enable?: boolean) => {
    const isCurrentlyActive = (gps.isTrackingActive ?? true) && groupRide.isOnRadar;
    const next = enable !== undefined ? enable : !isCurrentlyActive;
    if (!next) {
      controls.stopGpsTracking();
      groupRide.toggleOnRadar(false);
      stopNativeRadarKeepAlive();
      setMyLocation(null);
      showSessionNotice('Privacy Mode Active: GPS hardware and radar broadcasts stopped.', 5000);
      triggerHaptic(30);
    } else {
      controls.startGpsTracking();
      groupRide.toggleOnRadar(true);
      showSessionNotice('Live Tracking Active: GPS location and squad radar resumed.', 5000);
      triggerHaptic(30);
    }
  }, [gps.isTrackingActive, groupRide, controls, showSessionNotice]);

  // Check URL query for room invite link (e.g. ?crew=SUNDAY or ?rider=Rahul for first-time setup)
  // Never overwrite an already-customized rider profile from a query string
  const hasProcessedInviteRef = useRef(false);
  useEffect(() => {
    if (hasProcessedInviteRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room') || params.get('crew') || params.get('squad');
    const riderParam = params.get('rider') || params.get('name') || params.get('who');
    if (riderParam || roomParam) {
      hasProcessedInviteRef.current = true;
      try {
        const cleanUrl = new URL(window.location.href);
        ['room', 'crew', 'squad', 'rider', 'name', 'who'].forEach(k => cleanUrl.searchParams.delete(k));
        cleanUrl.searchParams.set('tab', 'crew');
        window.history.replaceState({ sastaTab: 'crew' }, '', cleanUrl.toString());
      } catch { }
      setCurrentTab('crew', false);
      const hasNamedProfile = Boolean(groupRide.riderName && groupRide.riderName !== 'Rider');
      const inviteSuggestedName = !hasNamedProfile ? riderParam?.trim() : undefined;
      const activeName = inviteSuggestedName || groupRide.riderName;
      if (roomParam?.trim()) {
        groupRide.joinRoom(roomParam.trim(), inviteSuggestedName);
      } else if (inviteSuggestedName) {
        groupRide.updateRiderName(inviteSuggestedName);
      }
      showSessionNotice(`Welcome ${activeName}! Live on Crew Radar${roomParam ? ` in Squad [${roomParam.trim().toUpperCase()}]` : ''}.`, 6000);
    }
  }, [groupRide.riderName, groupRide.joinRoom, groupRide.updateRiderName, setCurrentTab, showSessionNotice]);

  // Synchronize GPS coordinates directly from unified hook into groupRide and myLocation
  useEffect(() => {
    if (gps.currentCoords) {
      setMyLocation({
        lat: gps.currentCoords.lat,
        lon: gps.currentCoords.lon,
        speedKmh: gps.currentSpeedKmh,
        heading: gps.currentHeading,
        accuracy: gps.gpsAccuracy,
      });
      groupRide.updateMyLocation(
        gps.currentCoords.lat,
        gps.currentCoords.lon,
        gps.currentSpeedKmh,
        gps.currentHeading
      );
    } else if (!gps.isTrackingActive) {
      setMyLocation(null);
    }
  }, [
    gps.currentCoords?.lat,
    gps.currentCoords?.lon,
    gps.currentSpeedKmh,
    gps.currentHeading,
    gps.isTrackingActive,
    groupRide.updateMyLocation,
  ]);
  // Backward-compatible location update handler
  const handleUpdateMyLocation = useCallback((lat: number, lon: number, kmh: number, bearing: number | null) => {
    setMyLocation({ lat, lon, speedKmh: kmh, heading: bearing });
    groupRide.updateMyLocation(lat, lon, kmh, bearing);
  }, [groupRide.updateMyLocation]);

  const isLocallyInitiatedRouteRef = useRef<boolean>(true);
  const lastBroadcastRouteKeyRef = useRef<string | null>(null);

  // Auto-broadcast active planned route to Crew Radar once connected & locally initiated
  useEffect(() => {
    if (!isLocallyInitiatedRouteRef.current || !analysis || !analysis.points || analysis.points.length === 0) {
      lastBroadcastRouteKeyRef.current = null;
      return;
    }
    if (!groupRide.isConnected || !groupRide.isOnRadar) return;

    const routeKey = `${groupRide.roomCode}|${analysis.name || ''}|${analysis.totalDistanceKm}|${analysis.points.length}`;
    if (lastBroadcastRouteKeyRef.current === routeKey) return;
    lastBroadcastRouteKeyRef.current = routeKey;
    const dest = analysis.points[analysis.points.length - 1];
    groupRide.broadcastActiveRoute({
      name: analysis.name || 'Weekend Ride',
      distanceKm: analysis.totalDistanceKm,
      destination: { lat: dest.lat, lon: dest.lon },
      points: analysis.points.map(p => ({ lat: p.lat, lon: p.lon })),
    });
  }, [
    analysis?.name,
    analysis?.totalDistanceKm,
    analysis?.points?.length,
    groupRide.isConnected,
    groupRide.isOnRadar,
    groupRide.roomCode,
    groupRide.broadcastActiveRoute,
  ]);

  const handleOpenDownloadApp = () => {
    setIsDownloadModalOpen(true);
    triggerHaptic(20);
  };

  // Global keyboard shortcut: Press D to toggle full diagnostics modal
  // Global keyboard shortcuts: D for diagnostics, Escape to close modals, ? for Help
  useEffect(() => {
    const handleGlobalKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;

      if (e.key === 'Escape') {
        closeTopModal();
        return;
      }

      if (e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        setIsDiagnosticsOpen(prev => !prev);
        return;
      }

      if (e.key === '?') {
        e.preventDefault();
        setCurrentTab(prev => prev === 'faq' ? (analysis ? 'analysis' : 'home') : 'faq');
        return;
      }
    };
    window.addEventListener('keydown', handleGlobalKey);
    return () => window.removeEventListener('keydown', handleGlobalKey);
  }, [analysis, closeTopModal, setCurrentTab]);

  const handleLoadSample = async (gpxData?: string, name?: string) => {
    try {
      let dataToParse = typeof gpxData === 'string' && gpxData.trim().length > 0 ? gpxData : undefined;
      let sampleName = typeof name === 'string' ? name : undefined;
      if (!dataToParse) {
        const sampleMod = await import('./shared/sampleRide');
        dataToParse = sampleMod.SAMPLE_GPX_DATA;
        sampleName = sampleName || sampleMod.SAMPLE_GPX_NAME;
      }
      const parsed = parseGPX(dataToParse);
      parsed.name = sampleName || 'Sample Ride';
      isLocallyInitiatedRouteRef.current = true;
      lastBroadcastRouteKeyRef.current = null;
      setAnalysis(parsed);
      setCurrentRideId(null);
      setScrubIndex(null);
      setCurrentTab('analysis');
      setErrorMessage(null);
      // Show session-only data notice
      showSessionNotice('Ride loaded in session only. Refresh to clear, or use My Rides → Save to keep it.', 5000);
    } catch (err: any) {
      setErrorMessage('Could not load sample GPX: ' + err.message);
    }
  };

  const handleFileLoaded = (xmlText: string, fileName?: string, rideId?: string | null) => {
    try {
      const parsed = parseGPX(xmlText);
      parsed.name = fileName || 'Uploaded Ride Track';
      isLocallyInitiatedRouteRef.current = true;
      lastBroadcastRouteKeyRef.current = null;
      setAnalysis(parsed);
      setCurrentRideId(rideId || null);
      setScrubIndex(null);
      setCurrentTab('analysis');
      setErrorMessage(null);
      showSessionNotice(
        rideId
          ? `Loaded "${parsed.name}" from your Garage.`
          : 'Ride loaded in session only. Refresh to clear, or use My Rides → Save to keep it.',
        5000
      );
    } catch (err: any) {
      setErrorMessage('Failed to parse GPX: ' + err.message);
    }
  };

  const handleLiveRideRecorded = useCallback((gpxText: string, keepOnMap: boolean = false) => {
    try {
      const parsed = parseGPX(gpxText);
      const isCrewSession = groupRide.isOnRadar;
      const squadPrefix = isCrewSession
        ? (groupRide.roomCode && groupRide.roomCode !== 'Global Crew' ? `[Crew ${groupRide.roomCode}] ` : '[Crew] ')
        : '';
      const rideName = `${squadPrefix}Live Ride — ${new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`;
      parsed.name = rideName;
      isLocallyInitiatedRouteRef.current = true;
      lastBroadcastRouteKeyRef.current = null;
      setAnalysis(parsed);

      if (keepOnMap) {
        const durationMin = Math.max(1, Math.round((parsed.totalDurationSeconds || 0) / 60));
        setFinishedRideSummary({
          distanceKm: parsed.totalDistanceKm,
          durationMin,
          maxSpeedKmh: parsed.maxSpeedKmh,
        });
      } else {
        setCurrentTab('analysis');
      }

      // Auto-save live ride to Garage so it's never lost
      try {
        const durationSeconds = parsed.totalDurationSeconds || 0;
        const avgSpeedKmh = parsed.movingAvgSpeedKmh || parsed.overallAvgSpeedKmh || 0;
        const movingTimeSeconds = parsed.movingTimeSeconds || 0;
        const elevGainM = parsed.elevGainM || 0;
        const rideType = isCrewSession ? 'crew' : 'solo';
        const mountMode = gps.mountMode;

        const saved = saveRideToGarage({
          name: rideName,
          distanceKm: parsed.totalDistanceKm,
          maxSpeedKmh: parsed.maxSpeedKmh,
          durationSeconds,
          avgSpeedKmh,
          movingTimeSeconds,
          elevGainM,
          rideType,
          mountMode,
          gpxContent: gpxText,
        });
        setCurrentRideId(saved.id);
        showSessionNotice('Saved to Garage.', 4000);
      } catch (saveErr: any) {
        console.warn('Auto-save failed:', saveErr);
        showSessionNotice('Could not auto-save. Save manually.', 5000);
      }
    } catch (err: any) {
      setErrorMessage('Error analyzing recorded ride: ' + err.message);
    }
  }, [groupRide.isOnRadar, groupRide.roomCode, setCurrentTab, gps.mountMode, showSessionNotice]);

  const handleStartRecording = useCallback(() => {
    controls.startNewRecording();
    setIsRecordingLive(true);
    triggerHaptic(50);
    showSessionNotice('Recording track to Garage.', 3000);
  }, [controls, showSessionNotice]);

  const startSoloRideFlow = useCallback((mountMode: 'handlebar' | 'pocket' = 'handlebar', view: 'map' | 'cockpit' = 'cockpit') => {
    // Ensure Solo Rides NEVER publish rider location or show crew peers on the full map, while keeping hardware GPS active
    if (groupRide.isOnRadar) {
      groupRide.toggleOnRadar(false);
    }
    if (!gps.isTrackingActive) {
      controls.startGpsTracking();
    }
    try {
      const isNative = Boolean((window as any)?.Capacitor?.isNativePlatform?.());
      if (isNative && !hasCompletedPermissionsSetup()) {
        setIsPermissionsModalOpen(true);
      }
    } catch { }
    controls.setMountMode(mountMode);
    startNativeRadarKeepAlive(mountMode === 'pocket');
    handleStartRecording();
    setCurrentTab(view === 'map' ? 'crew' : 'cockpit');
    showSessionNotice(
      mountMode === 'pocket'
        ? 'Pocket Mode Active: Lock phone in pocket. Solo ride private on this phone.'
        : 'Handlebar Mount Active: Screen awake. Solo ride private on this phone.',
      5000
    );
  }, [controls, gps.isTrackingActive, groupRide, handleStartRecording, setCurrentTab, showSessionNotice]);

  const handleRouteGeneratedFromGoogleMaps = useCallback((route: RideAnalysis, shouldBroadcastToCrew: boolean) => {
    const canBroadcast = shouldBroadcastToCrew && groupRide.isOnRadar;
    // Controls whether the analysis effect automatically shares this route to the squad
    isLocallyInitiatedRouteRef.current = canBroadcast;
    lastBroadcastRouteKeyRef.current = null;
    setAnalysis(route);
    setCurrentRideId(null);
    setScrubIndex(null);
    showSessionNotice(
      canBroadcast
        ? `Route to "${route.name}" set & shared with squad (${route.totalDistanceKm} km)`
        : `Route to "${route.name}" loaded (${route.totalDistanceKm} km)`,
      5000
    );
    setCurrentTab('cockpit');
  }, [groupRide.isOnRadar, setCurrentTab, showSessionNotice]);

  const handleClearActiveRoute = useCallback(() => {
    isLocallyInitiatedRouteRef.current = false;
    groupRide.broadcastActiveRoute(null);
    setAnalysis(null);
    setCurrentRideId(null);
    setScrubIndex(null);
  }, [groupRide.broadcastActiveRoute]);

  const handleStopAndSaveRecording = useCallback(() => {
    triggerHaptic(50);
    const pts = controls.stopAndGetPoints();
    setIsRecordingLive(false);

    // If accidental recording, under 2 points, or less than 80 meters, cleanly discard without blocking
    if (pts.length < 2 || gps.totalDistanceMeters < 80) {
      showSessionNotice('Recording cancelled (track was too short to save).', 3500);
      return;
    }

    const gpxString = exportPointsToGPX(
      `Motorcycle Ride — ${new Date().toLocaleDateString()}`,
      pts,
      gps.markedWaypoints
    );
    // Stay on map and present in-map ride summary
    handleLiveRideRecorded(gpxString, true);
  }, [controls, gps.totalDistanceMeters, gps.markedWaypoints, handleLiveRideRecorded, showSessionNotice]);

  const automationHandlersRef = useRef({
    isRecordingLive,
    controls,
    groupRide,
    setCurrentTab,
    handleStopAndSaveRecording,
    handleCancelCrashSos,
  });
  automationHandlersRef.current = {
    isRecordingLive,
    controls,
    groupRide,
    setCurrentTab,
    handleStopAndSaveRecording,
    handleCancelCrashSos,
  };

  // Apply Show-Over-Lockscreen preference & bind Hardware Trigger / Automation Listeners once
  useEffect(() => {
    const syncLockScreenPref = () => {
      setNativeShowWhenLocked(getShowOverLockScreenPref()).catch(() => {});
    };
    syncLockScreenPref();
    window.addEventListener('throttlelog-hud-prefs', syncLockScreenPref);

    let cancelled = false;
    let cleanupHardware: (() => void) | null = null;
    let cleanupAutomation: (() => void) | null = null;

    addNativeHardwareTriggerListener((ev) => {
      if (cancelled || !getHardwareAutoTriggerPref()) return;
      const live = automationHandlersRef.current.isRecordingLive;
      const label = ev.label || (ev.kind === 'bluetooth' ? 'Bluetooth Helmet' : 'Bike Charger');
      if (ev.connected && !live) {
        setHardwarePrompt({
          mode: 'start',
          title: `${label} Connected`,
          subtitle: 'Ready to start live GPS cockpit ride?',
        });
      } else if (!ev.connected && live) {
        setHardwarePrompt({
          mode: 'stop',
          title: `${label} Disconnected`,
          subtitle: 'Finish and save this ride to your Garage?',
        });
      }
    }).then((unsub) => {
      if (cancelled) unsub();
      else cleanupHardware = unsub;
    });

    const handleAutomationAction = (action: string) => {
      if (cancelled) return;
      const latest = automationHandlersRef.current;
      if (action === 'com.throttlelog.app.ACTION_START_RIDE') {
        if (!latest.isRecordingLive) {
          latest.controls.startNewRecording();
          setIsRecordingLive(true);
        }
        latest.setCurrentTab('cockpit');
      } else if (action === 'com.throttlelog.app.ACTION_STOP_RIDE') {
        if (latest.isRecordingLive) {
          latest.handleStopAndSaveRecording();
        }
      } else if (action === 'com.throttlelog.app.ACTION_SOS_CANCEL') {
        latest.handleCancelCrashSos();
        if (latest.groupRide.isOnRadar) latest.groupRide.cancelSos();
      } else if (action === 'com.throttlelog.app.ACTION_PTT_TRIGGER') {
        latest.setCurrentTab('cockpit');
      }
    };

    getPendingNativeAutomationAction().then((pending) => {
      if (pending) handleAutomationAction(pending);
    }).catch(() => {});

    addNativeAutomationListener(handleAutomationAction).then((unsub) => {
      if (cancelled) unsub();
      else cleanupAutomation = unsub;
    });

    return () => {
      cancelled = true;
      window.removeEventListener('throttlelog-hud-prefs', syncLockScreenPref);
      if (cleanupHardware) cleanupHardware();
      if (cleanupAutomation) cleanupAutomation();
    };
  }, []);

  const handleSaveActiveToGarage = () => {
    if (!analysis) return;
    try {
      const gpxText = exportAnalysisToGPX(analysis);
      const saved = saveRideToGarage({
        id: currentRideId || undefined,
        name: analysis.name,
        distanceKm: analysis.totalDistanceKm,
        maxSpeedKmh: analysis.maxSpeedKmh,
        durationSeconds: analysis.totalDurationSeconds,
        avgSpeedKmh: analysis.movingAvgSpeedKmh || analysis.overallAvgSpeedKmh,
        movingTimeSeconds: analysis.movingTimeSeconds,
        elevGainM: analysis.elevGainM,
        rideType: groupRide.isOnRadar ? 'crew' : 'solo',
        mountMode: gps.mountMode,
        gpxContent: gpxText,
      });
      setCurrentRideId(saved.id);
      showSessionNotice(`"${saved.name}" saved to your Garage!`, 4000);
    } catch (e: any) {
      setErrorMessage('Failed to save ride to Garage: ' + (e.message || String(e)));
    }
  };

  const handleCloseTrack = () => {
    isLocallyInitiatedRouteRef.current = true;
    groupRide.broadcastActiveRoute(null);
    setAnalysis(null);
    setCurrentRideId(null);
    setScrubIndex(null);
  };

  // Stop handlers
  const handleOpenAddStop = (pt?: TrackPoint | null) => {
    setStopToEdit(null);
    if (pt) {
      setDefaultStopPoint(pt);
    } else if (analysis && scrubIndex !== null && analysis.points[scrubIndex]) {
      setDefaultStopPoint(analysis.points[scrubIndex]);
    } else if (analysis && analysis.points.length > 0) {
      setDefaultStopPoint(analysis.points[Math.floor(analysis.points.length / 2)]);
    } else {
      setDefaultStopPoint(null);
    }
    setIsStopEditorOpen(true);
  };

  const handleOpenEditStop = (stop: PitStop) => {
    setStopToEdit(stop);
    setDefaultStopPoint(null);
    setIsStopEditorOpen(true);
  };

  const applyUpdatedStops = (updatedStops: PitStop[], syncErrorLabel: string) => {
    if (!analysis) return;
    const prevStopsSec = analysis.pitStops.reduce((acc, s) => acc + (s.durationSeconds || 0), 0);
    const nextStopsSec = updatedStops.reduce((acc, s) => acc + (s.durationSeconds || 0), 0);
    const updated: RideAnalysis = {
      ...analysis,
      pitStops: updatedStops,
      stoppedTimeSeconds: Math.max(0, analysis.stoppedTimeSeconds + (nextStopsSec - prevStopsSec)),
    };
    setAnalysis(updated);

    if (currentRideId) {
      try {
        const gpxText = exportAnalysisToGPX(updated);
        updateGarageRide(currentRideId, { gpxContent: gpxText });
      } catch (e) {
        console.warn(syncErrorLabel, e);
      }
    }
  };

  const handleSaveStop = (savedStop: PitStop) => {
    if (!analysis) return;
    const existingIdx = analysis.pitStops.findIndex(s => s.id === savedStop.id);
    let updatedStops: PitStop[];
    if (existingIdx >= 0) {
      updatedStops = [...analysis.pitStops];
      updatedStops[existingIdx] = savedStop;
    } else {
      updatedStops = [...analysis.pitStops, savedStop].sort((a, b) => a.distanceKm - b.distanceKm);
    }
    applyUpdatedStops(updatedStops, 'Failed to sync stop with garage:');
  };

  const handleDeleteStop = (stopId: string) => {
    if (!analysis) return;
    const updatedStops = analysis.pitStops.filter(s => s.id !== stopId);
    applyUpdatedStops(updatedStops, 'Failed to sync deleted stop with garage:');
  };

  const handleSaveRideName = (newName: string) => {
    if (!analysis) return;
    const updated = {
      ...analysis,
      name: newName,
    };
    setAnalysis(updated);

    if (currentRideId) {
      try {
        const gpxText = exportAnalysisToGPX(updated);
        updateGarageRide(currentRideId, {
          name: newName,
          gpxContent: gpxText,
        });
        showSessionNotice('Title updated in your Garage!', 3000);
      } catch (e) {
        console.warn('Failed to update garage ride title:', e);
      }
    }
  };

  const handleSaveCalibration = (calib: {
    userDistanceOverrideKm?: number | null;
    bikeModel?: string;
    fuelMileageKmpl?: number;
    fuelPricePerLiter?: number;
    customFuelLiters?: number | null;
    userNotes?: string;
  }) => {
    if (!analysis) return;
    const updated = {
      ...analysis,
      ...calib,
    };
    setAnalysis(updated);

    if (currentRideId) {
      try {
        const gpxText = exportAnalysisToGPX(updated);
        updateGarageRide(currentRideId, {
          gpxContent: gpxText,
          distanceKm: calib.userDistanceOverrideKm ?? updated.totalDistanceKm,
        });
        showSessionNotice('Bike specs updated in your Garage!', 3000);
      } catch (e) {
        console.warn('Failed to sync calibration with garage:', e);
      }
    }
  };

  const activeScrubPoint = (() => {
    if (!analysis || scrubIndex === null || analysis.points.length === 0) return null;
    const clampedIdx = Math.max(0, Math.min(scrubIndex, analysis.points.length - 1));
    const pt = analysis.points[clampedIdx];
    if (!pt) return null;
    return {
      speedKmh: pt.speedKmh,
      elev: pt.ele,
      bearing: pt.bearing,
      distKm: pt.distanceFromStartKm,
      lean: pt.estimatedLeanAngle || 0,
    };
  })();

  return (
    <div className={`transition-colors ${currentTab === 'crew'
      ? 'h-[100dvh] w-screen overflow-hidden flex flex-col m-0 p-0'
      : 'min-h-[100dvh] flex flex-col pb-16 landscape:pb-1'
      } ${theme === 'light' ? 'bg-slate-100 text-slate-900' : 'bg-[#080c10] text-[#e2e8f0]'}`}>
      {/* Navigation - Only shown on secondary views (Cockpit, Analysis, FAQ); Map is clean full-screen */}
      {currentTab !== 'crew' && (
        <Navbar
          currentTab={currentTab}
          setCurrentTab={setCurrentTab}
          onHomeClick={() => setCurrentTab('home')}
          groupRideConnected={groupRide.isConnected && groupRide.isOnRadar}
          isRecordingLive={isRecordingLive}
          hasActiveRide={!!analysis}
          theme={theme}
          onOpenSettings={() => setIsProfileModalOpen(true)}
        />
      )}

      {/* Global Fixed Safe-Area Alert Stack (never hidden under status bar or Navbar) */}
      {(convoyAlert || errorMessage) && (
        <div
          style={{
            top: currentTab === 'crew'
              ? groupRide.activeCallout
                ? 'calc(var(--safe-top, 0px) + 9.75rem)'
                : 'calc(var(--safe-top, 0px) + 4.1rem)'
              : 'calc(var(--safe-top, 0px) + 3.65rem)',
            left: 'max(0.6rem, var(--safe-left, 0px))',
            right: 'max(0.6rem, var(--safe-right, 0px))',
          }}
          className={`fixed z-[65] pointer-events-none flex flex-col items-center gap-2 ${currentTab !== 'crew' ? 'landscape:pl-14' : ''
            }`}
        >
          {convoyAlert && (
            <div
              className={`pointer-events-auto w-full max-w-md rounded-2xl backdrop-blur-xl border-2 shadow-2xl overflow-hidden font-mono transition-all p-3 flex items-center justify-between gap-3 animate-in slide-in-from-top-3 duration-300 ${theme === 'light'
                ? 'bg-white/95 text-slate-800 shadow-slate-400/50'
                : 'bg-[#0d131a]/95 text-white shadow-black/90'
                }`}
              style={{ borderColor: convoyAlert.color || '#00f0ff' }}
            >
              <div
                className="w-10 h-10 rounded-xl flex items-center justify-center text-xl shrink-0 border"
                style={{
                  backgroundColor: `${convoyAlert.color || '#00f0ff'}20`,
                  borderColor: `${convoyAlert.color || '#00f0ff'}50`,
                }}
              >
                {convoyAlert.icon}
              </div>
              <div className="min-w-0 flex-1">
                <div
                  className="text-[10px] font-black uppercase tracking-wider truncate"
                  style={{ color: convoyAlert.color || '#00f0ff' }}
                >
                  {convoyAlert.title}
                </div>
                <div className={`text-xs font-sans truncate ${theme === 'light' ? 'text-slate-600' : 'text-slate-200'}`}>
                  {convoyAlert.message}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(20);
                  setConvoyAlert(null);
                }}
                title="Dismiss alert"
                className={`p-1.5 rounded-lg cursor-pointer transition-colors ${theme === 'light' ? 'hover:bg-slate-100 text-slate-500 hover:text-slate-800' : 'hover:bg-white/10 text-slate-400 hover:text-white'
                  }`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {errorMessage && (
            <div className={`pointer-events-auto w-full max-w-md p-3 border font-sans text-xs rounded-2xl flex items-center justify-between shadow-2xl backdrop-blur-md animate-in slide-in-from-top-2 duration-200 ${theme === 'light'
              ? 'bg-rose-50/95 border-rose-300 text-rose-900'
              : 'bg-red-950/95 border-red-500/60 text-red-200'
              }`}>
              <span className="min-w-0">{errorMessage}</span>
              <button onClick={() => setErrorMessage(null)} className="underline font-bold cursor-pointer ml-3 shrink-0">
                Dismiss
              </button>
            </div>
          )}
        </div>
      )}

      {/* Non-blocking Session Toast (bottom safe-area so top Cockpit REC / Analysis headers stay clear) */}
      {sessionNotice && (
        <div
          style={{
            left: 'max(0.75rem, var(--safe-left, 0px))',
            right: 'max(0.75rem, var(--safe-right, 0px))',
          }}
          className={`fixed z-[75] pointer-events-none flex justify-center bottom-[calc(var(--safe-bottom,0px)+4.65rem)] md:bottom-5 landscape:bottom-3 ${currentTab !== 'crew' ? 'landscape:pl-14' : ''
            }`}
        >
          <div className={`pointer-events-auto w-full max-w-md px-3.5 py-2.5 border text-xs font-sans rounded-2xl flex items-center justify-between gap-2 shadow-2xl backdrop-blur-md animate-in slide-in-from-bottom-2 duration-200 ${theme === 'light'
            ? 'bg-sky-50/95 border-sky-300 text-sky-900'
            : 'bg-[#0d131a]/95 border-sky-500/50 text-sky-200'
            }`}>
            <span className="min-w-0 leading-snug">{sessionNotice}</span>
            <button onClick={() => setSessionNotice(null)} className="underline font-bold cursor-pointer ml-2 shrink-0">
              Got it
            </button>
          </div>
        </div>
      )}

      {/* Helmet / Charger Hardware Auto-Trigger 1-Tap Prompt */}
      {hardwarePrompt && !sessionNotice && (
        <div
          style={{
            left: 'max(0.75rem, var(--safe-left, 0px))',
            right: 'max(0.75rem, var(--safe-right, 0px))',
          }}
          className={`fixed z-[75] pointer-events-none flex justify-center bottom-[calc(var(--safe-bottom,0px)+4.65rem)] md:bottom-5 landscape:bottom-3 ${currentTab !== 'crew' ? 'landscape:pl-14' : ''
            }`}
        >
          <div className={`pointer-events-auto w-full max-w-md px-3.5 py-2.5 border text-xs font-sans rounded-2xl flex items-center justify-between gap-2.5 shadow-2xl backdrop-blur-md animate-in slide-in-from-bottom-2 duration-200 ${theme === 'light'
            ? 'bg-emerald-50/95 border-emerald-300 text-emerald-950'
            : 'bg-[#0d131a]/95 border-emerald-500/50 text-white'
            }`}>
            <div className="min-w-0 flex-1">
              <div className="font-black truncate">{hardwarePrompt.title}</div>
              <div className="text-[11px] opacity-80 truncate">{hardwarePrompt.subtitle}</div>
            </div>
            <button
              type="button"
              onClick={() => {
                triggerHaptic(35);
                if (hardwarePrompt.mode === 'start') {
                  handleStartRecording();
                  setCurrentTab('cockpit');
                } else {
                  handleStopAndSaveRecording();
                }
                setHardwarePrompt(null);
              }}
              className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs cursor-pointer shrink-0"
            >
              {hardwarePrompt.mode === 'start' ? 'Start Ride' : 'Stop & Save'}
            </button>
            <button
              type="button"
              onClick={() => setHardwarePrompt(null)}
              aria-label="Dismiss hardware prompt"
              className="p-1 text-slate-400 hover:text-white cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Global Callout Flash Banner for secondary tabs */}
      {currentTab !== 'crew' && (
        <CalloutBanner
          callout={groupRide.activeCallout}
          onDismiss={groupRide.dismissCallout}
          onSendVoiceBlast={groupRide.sendVoiceBlast}
          hasSosActive={Boolean(groupRide.sosAlert)}
          theme={theme}
        />
      )}

      {/* Main Container */}
      <main className={`w-full transition-all ${currentTab === 'crew'
        ? 'h-[100dvh] w-full overflow-hidden flex flex-col p-0 m-0 max-w-none'
        : 'has-landscape-rail max-w-7xl mx-auto px-2 sm:px-6 pt-1 sm:pt-4 pb-20 sm:pb-8 landscape:pt-1 landscape:pb-2 space-y-3 sm:space-y-6'
        }`}>
        {/* Global Interrupted Session Recovery Banner (Surfaced on non-map/non-cockpit views) */}
        {controls.hasRecoverableRide && controls.recoverableData && currentTab !== 'cockpit' && currentTab !== 'crew' && (
          <div className={`p-3.5 rounded-2xl border flex flex-col sm:flex-row items-center justify-between gap-3 shadow-lg font-sans text-xs animate-in fade-in duration-200 ${theme === 'light' ? 'bg-amber-50 border-amber-300 text-amber-950' : 'bg-amber-500/15 border-amber-500/40 text-amber-200'
            }`}>
            <div className="flex items-center gap-2.5 w-full sm:w-auto">
              <AlertTriangle className={`w-5 h-5 shrink-0 ${theme === 'light' ? 'text-amber-700' : 'text-amber-400'}`} />
              <div>
                <div className="font-bold text-sm">Interrupted Ride Session Found!</div>
                <div className="text-[11px] opacity-80 telemetry-num">
                  {(() => {
                    const recDist = convertDistance((controls.recoverableData.totalDistanceMeters || 0) / 1000, unitSystem);
                    return `${controls.recoverableData.points?.length || 0} unsaved GPS points (${recDist.value.toFixed(1)} ${recDist.unit}) from your previous ride.`;
                  })()}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 w-full sm:w-auto justify-end shrink-0">
              <button
                onClick={() => {
                  controls.handleResumeSession();
                  setIsRecordingLive(true);
                  setCurrentTab('cockpit');
                }}
                className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl transition-colors cursor-pointer shadow-sm"
              >
                Resume Ride
              </button>
              <button
                onClick={controls.handleDiscardSession}
                className={`px-3 py-1.5 border rounded-xl transition-colors cursor-pointer ${theme === 'light' ? 'bg-white hover:bg-slate-100 border-slate-300 text-slate-600' : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                  }`}
              >
                Discard
              </button>
            </div>
          </div>
        )}

        {/* Tab 0: Landing Page — always shown when Home is selected */}
        {currentTab === 'home' && (
          <div className="animate-in fade-in duration-300">
            <LandingView
              onFileLoaded={handleFileLoaded}
              onSelectRide={(gpxData, routeName) => handleLoadSample(gpxData, routeName)}
              onStartRecording={(mountMode) => {
                startSoloRideFlow(mountMode || 'handlebar', 'cockpit');
              }}
              onOpenCrew={() => setCurrentTab('crew')}
              onOpenGoogleMaps={() => setIsGoogleMapsModalOpen(true)}
              theme={theme}
              unitSystem={unitSystem}
              activeRideName={analysis ? analysis.name : null}
              activeRideDistanceKm={analysis ? analysis.totalDistanceKm : null}
              onResumeRide={() => setCurrentTab('analysis')}
              onClearRide={handleClearActiveRoute}
              onOpenAllRides={() => {
                handleCloseTrack();
                setCurrentTab('analysis');
              }}
              riderName={groupRide.riderName}
              bikeModel={groupRide.bikeModel}
              myColor={groupRide.myColor}
              isOnRadar={groupRide.isOnRadar}
            />
          </div>
        )}

        {/* Tab 1: My Rides & Telemetry Analysis */}
        {currentTab === 'analysis' && (
          <AppAnalysisView
            analysis={analysis}
            analysisSubTab={analysisSubTab}
            scrubIndex={scrubIndex}
            activeScrubPoint={activeScrubPoint}
            focusedCoordinate={focusedCoordinate}
            currentRideId={currentRideId}
            theme={theme}
            groupMembers={groupRide.members}
            onSetCurrentTab={setCurrentTab}
            onSetAnalysisSubTab={setAnalysisSubTab}
            onSetScrubIndex={setScrubIndex}
            onSetFocusedCoordinate={setFocusedCoordinate}
            onOpenGarage={() => setIsGarageOpen(true)}
            onFileLoaded={handleFileLoaded}
            onLoadSample={() => { void handleLoadSample(); }}
            onCloseTrack={handleCloseTrack}
            onOpenEditName={() => setIsRideNameEditorOpen(true)}
            onOpenAddStop={() => handleOpenAddStop()}
            onOpenEditStop={stop => handleOpenEditStop(stop)}
            onDeleteStop={handleDeleteStop}
            onOpenShare={() => setIsShareModalOpen(true)}
            onOpenReport={() => setIsReportModalOpen(true)}
            onOpenCompare={() => setIsCompareModalOpen(true)}
            onOpenDiagnostics={() => setIsDiagnosticsOpen(true)}
            onOpenCalibration={() => setIsCalibrationOpen(true)}
            onSaveToGarage={handleSaveActiveToGarage}
          />
        )}

        {/* Tab 2: Live GPS Logger (GPS tracking & crew sync live in root hooks, so Cockpit only mounts when active) */}
        {currentTab === 'cockpit' && (
          <div className="animate-in fade-in duration-300 space-y-3">
            <ErrorBoundary theme={theme} sectionLabel="Ride Cockpit" onResetToHome={() => setCurrentTab('home')}>
              <LiveCockpitLogger
                onRideRecorded={handleLiveRideRecorded}
                isRecording={gps.isRecording}
                setIsRecording={setIsRecordingLive}
                gps={gps}
                controls={controls}
                theme={theme}
                unitSystem={unitSystem}
                groupRideConnected={groupRide.isConnected}
                groupRoomCode={groupRide.roomCode}
                groupMembers={groupRide.members}
                groupRiderId={groupRide.riderId}
                groupRiderName={groupRide.riderName}
                sosAlert={groupRide.sosAlert}
                onOpenGroupRideModal={() => setCurrentTab('crew')}
                onTriggerSos={groupRide.triggerSos}
                onCancelSos={groupRide.cancelSos}
                onUpdateMyLocation={handleUpdateMyLocation}
                activeVoiceBlast={groupRide.activeVoiceBlast}
                onDismissVoiceBlast={groupRide.dismissVoiceBlast}
                onSendVoiceBlast={groupRide.sendVoiceBlast}
                onSwitchToMap={() => setCurrentTab('crew')}
                onGoToDashboard={() => setCurrentTab('home')}
                activeRoute={analysis}
                turnNavigation={turnNavigation}
                onClearActiveRoute={handleClearActiveRoute}
                onOpenGoogleMapsImport={() => setIsGoogleMapsModalOpen(true)}
              />
            </ErrorBoundary>
          </div>
        )}

        {/* Tab 3: Dedicated First-Class Crew Command Center */}
        {currentTab === 'crew' && (
          <div className="w-full h-full flex-1 flex flex-col overflow-hidden animate-in fade-in duration-300">
            <ErrorBoundary theme={theme} sectionLabel="Live Map" onResetToHome={() => setCurrentTab('home')}>
              <Suspense fallback={null}>
                <CrewDashboard
                  roomCode={groupRide.roomCode}
                  onJoinRoom={groupRide.joinRoom}
                  riderName={groupRide.riderName}
                  riderId={groupRide.riderId}
                  myColor={groupRide.myColor}
                  bikeModel={groupRide.bikeModel}
                  myLocation={myLocation}
                  isHost={groupRide.isHost}
                  leaderId={groupRide.leaderId}
                  onSetSquadLeader={groupRide.setSquadLeader}
                  onClaimSquadLeader={groupRide.claimSquadLeader}
                  isConnected={groupRide.isConnected}
                  members={groupRide.members}
                  sosAlert={groupRide.sosAlert}
                  activeSosAlerts={groupRide.activeSosAlerts}
                  crewNotification={groupRide.crewNotification}
                  onDismissCrewNotification={groupRide.dismissCrewNotification}
                  onTriggerSos={groupRide.triggerSos}
                  onCancelSos={groupRide.cancelSos}
                  onDismissSos={groupRide.dismissSos}
                  getFriendInviteUrl={groupRide.getFriendInviteUrl}
                  onGoToCockpit={() => setCurrentTab('cockpit')}
                  theme={theme}
                  isRecording={gps.isRecording}
                  onStartRecording={handleStartRecording}
                  onStopRecording={handleStopAndSaveRecording}
                  totalDistanceMeters={gps.totalDistanceMeters}
                  activeRoute={analysis}
                  turnNavigation={turnNavigation}
                  onClearActiveRoute={handleClearActiveRoute}
                  unitSystem={unitSystem}
                  isOnRadar={groupRide.isOnRadar}
                  onToggleRadar={groupRide.toggleOnRadar}
                  isTrackingActive={gps.isTrackingActive}
                  onToggleTracking={handleToggleTracking}
                  onSendVoiceBlast={groupRide.sendVoiceBlast}
                  onGoToRides={() => setCurrentTab('analysis')}
                  finishedRideSummary={finishedRideSummary}
                  onDismissRideSummary={() => setFinishedRideSummary(null)}
                  onViewTelemetry={() => {
                    setFinishedRideSummary(null);
                    setCurrentTab('analysis');
                  }}
                  activeCallout={groupRide.activeCallout}
                  onDismissCallout={groupRide.dismissCallout}
                  onSendCallout={groupRide.sendCallout}
                  gpsError={gps.gpsError}
                  onRetryGps={controls.retryGpsWatch}
                  onTriggerRollCall={handleManualRollCall}
                  mountMode={gps.mountMode}
                  onGoToDashboard={() => setCurrentTab('home')}
                  onOpenProfile={() => setIsProfileModalOpen(true)}
                  onOpenGoogleMapsImport={() => setIsGoogleMapsModalOpen(true)}
                  onOpenFaq={() => setCurrentTab('faq')}
                />
              </Suspense>
            </ErrorBoundary>
          </div>
        )}

        {/* Tab 4: Tips & Help Guide */}
        {currentTab === 'faq' && (
          <div className="animate-in fade-in duration-300">
            <Suspense fallback={null}>
              <FaqAndArchitecture theme={theme} />
            </Suspense>
          </div>
        )}
      </main>

      <AppSecondaryNav
        currentTab={currentTab}
        theme={theme}
        isOnCrewRadar={groupRide.isConnected && groupRide.isOnRadar}
        isRecordingLive={isRecordingLive}
        hasAnalysis={Boolean(analysis)}
        onSelectTab={setCurrentTab}
        onOpenSettings={() => setIsProfileModalOpen(true)}
      />

      <AppModalHost
        theme={theme}
        unitSystem={unitSystem}
        analysis={analysis}
        stopToEdit={stopToEdit}
        defaultStopPoint={defaultStopPoint}
        isGarageOpen={isGarageOpen}
        isCompareModalOpen={isCompareModalOpen}
        isCloudSyncOpen={isCloudSyncOpen}
        isStopEditorOpen={isStopEditorOpen}
        isRideNameEditorOpen={isRideNameEditorOpen}
        isCalibrationOpen={isCalibrationOpen}
        isShareModalOpen={isShareModalOpen}
        isReportModalOpen={isReportModalOpen}
        isDiagnosticsOpen={isDiagnosticsOpen}
        isDownloadModalOpen={isDownloadModalOpen}
        isPermissionsModalOpen={isPermissionsModalOpen}
        isProfileModalOpen={isProfileModalOpen}
        isGoogleMapsModalOpen={isGoogleMapsModalOpen}
        crashModalEvent={crashModalEvent}
        sharedIntentText={sharedIntentText}
        backgroundMode={backgroundMode}
        riderName={groupRide.riderName}
        bikeModel={groupRide.bikeModel}
        myColor={groupRide.myColor}
        isOnRadar={groupRide.isOnRadar}
        isCrewConnected={groupRide.isConnected && groupRide.isOnRadar}
        isTrackingActive={gps.isTrackingActive}
        roomCode={groupRide.roomCode}
        myLocation={myLocation || (gps.currentCoords ? { lat: gps.currentCoords.lat, lon: gps.currentCoords.lon } : null)}
        mountOrientation={gps.mountOrientation}
        isVoiceBlastMuted={groupRide.isVoiceBlastMuted}
        onCloseGarage={() => setIsGarageOpen(false)}
        onCloseCompare={() => setIsCompareModalOpen(false)}
        onCloseCloudSync={() => setIsCloudSyncOpen(false)}
        onCloseStopEditor={() => setIsStopEditorOpen(false)}
        onCloseRideNameEditor={() => setIsRideNameEditorOpen(false)}
        onCloseCalibration={() => setIsCalibrationOpen(false)}
        onCloseShareModal={() => setIsShareModalOpen(false)}
        onCloseReportModal={() => setIsReportModalOpen(false)}
        onCloseDiagnostics={() => setIsDiagnosticsOpen(false)}
        onCloseDownloadModal={() => setIsDownloadModalOpen(false)}
        onClosePermissionsModal={() => setIsPermissionsModalOpen(false)}
        onCloseProfileModal={() => setIsProfileModalOpen(false)}
        onCloseGoogleMapsModal={() => setIsGoogleMapsModalOpen(false)}
        onClearSharedIntentText={() => setSharedIntentText(null)}
        onFileLoaded={handleFileLoaded}
        onLoadSample={handleLoadSample}
        onCloseTrack={handleCloseTrack}
        onOpenCompare={() => setIsCompareModalOpen(true)}
        onOpenCloudSync={() => setIsCloudSyncOpen(true)}
        onOpenPermissions={() => setIsPermissionsModalOpen(true)}
        onOpenDownloadApp={handleOpenDownloadApp}
        onOpenFaq={() => setCurrentTab('faq')}
        onSaveStop={handleSaveStop}
        onDeleteStop={handleDeleteStop}
        onSaveRideName={handleSaveRideName}
        onSaveCalibration={handleSaveCalibration}
        onSetFocusedCoordinate={setFocusedCoordinate}
        onSetAnalysisSubTab={setAnalysisSubTab}
        onSetScrubIndex={setScrubIndex}
        onCancelCrashSos={handleCancelCrashSos}
        onConfirmCrashSos={handleConfirmCrashSos}
        onSaveRiderProfile={(name, bike, color) => groupRide.updateRiderName(name, bike, color)}
        onSetBackgroundMode={setBackgroundMode}
        onStartGpsTracking={() => controls.startGpsTracking()}
        onToggleRadar={turningOn => groupRide.toggleOnRadar(turningOn)}
        onJoinRoom={code => groupRide.joinRoom(code)}
        onSetMountOrientation={orient => controls.setMountOrientation(orient)}
        onToggleVoiceBlastMuted={() => groupRide.toggleVoiceBlastMuted()}
        onToggleTheme={toggleTheme}
        onStartupScreenChanged={screen => {
          const label = screen === 'dashboard' ? 'Home' : screen === 'cockpit' ? 'Ride Cockpit' : 'Live Map';
          showSessionNotice(`Default startup screen saved as ${label} (applies on next launch).`, 3500);
        }}
        onRouteGeneratedFromGoogleMaps={handleRouteGeneratedFromGoogleMaps}
      />
    </div>
  );
}
