import { useState, useEffect, useRef, useCallback } from 'react';
import { Capacitor } from '@capacitor/core';
import { LiveGpsPoint, UnitSystem } from '../../shared/types';
import { playChime, enableBackgroundKeepAlive, disableBackgroundKeepAlive } from '../../platform/audioChimes';
import { 
  addNativeLocationListener, 
  NativeLocationData,
  startNativeRadarKeepAlive,
  stopNativeRadarKeepAlive,
  setNativeScreenKeepOn,
  acquireScreenWakeLock,
  releaseScreenWakeLock,
  subscribeWakeLockStatus,
  adjustNativeMediaVolumeStep,
} from '../../platform/nativeKeepAlive';
import { computeTargetSpeedVolumeSteps, getSpeedVolumeMode } from '../../platform/speedVolume';
import {
  saveRecoveryDelta,
  loadRecoverySnapshot,
  clearRecoverySnapshot,
} from '../garage/storage';
import { getRiderProfile, getVoiceCalloutsEnabled } from '../garage/riderProfile';
import {
  calculate3DOrientation,
  createZeroCalibration,
  loadSavedCalibration,
  clearSavedCalibration,
  blendGpsCentrifugalLean,
  computeGpsCentrifugalLeanDeg,
  projectRollRateDegPerSec,
  AutoMountCalibrator,
  GyroCalibration,
} from './gyro3d';
import { calculateForwardBearing, haversineDistance } from '../routes/gpxParser';
import { formatTimerClock } from '../../shared/units';
import { speakAlert } from '../../platform/tts';
import { crashDetector } from './crashDetection';

export interface GPSState {
  // Position & motion
  currentCoords: { lat: number; lon: number } | null;
  currentSpeedKmh: number;
  maxRecordedSpeed: number;
  currentHeading: number | null;
  currentAltitude: number | null;
  gpsAccuracy: number | null;

  // Orientation / lean (3D Vector Decomposition)
  leanAngle: number;
  pitchAngle: number;
  rawRoll: number;
  rawPitch: number;
  gForceLateral: number;
  maxLeftLean: number;
  maxRightLean: number;
  isGyroCalibrated: boolean;

  // Trip meters
  elapsedSeconds: number;
  movingSeconds: number;
  stoppedSeconds: number;
  totalDistanceMeters: number;
  pointsCount: number;

  // Waypoints
  markedWaypoints: Array<{ name: string; lat: number; lon: number; ele: number | null }>;

  // Status
  isRecording: boolean;
  isPaused: boolean;
  gpsError: string | null;
  wakeLockActive: boolean;
  isTrackingActive: boolean;

  // Calibration
  tareOffset: number;
  mountMode: 'handlebar' | 'pocket';
  mountOrientation: 'auto' | 'portrait' | 'landscape';
}

export interface GPSControls {
  startNewRecording: () => void;
  pauseRecording: () => void;
  resumeRecording: () => void;
  stopAndGetPoints: () => LiveGpsPoint[];
  markWaypoint: (label: string) => boolean;
  handleTareAngle: () => Promise<void>;
  handleResetTare: () => void;
  setMountMode: (mode: 'handlebar' | 'pocket') => Promise<void>;
  setMountOrientation: (orientation: 'auto' | 'portrait' | 'landscape') => void;
  setIsRecording: (v: boolean) => void;

  // Session recovery
  hasRecoverableRide: boolean;
  recoverableData: any;
  handleResumeSession: () => void;
  handleDiscardSession: () => void;

  // Voice feedback
  voiceFeedbackEnabled: boolean;
  setVoiceFeedbackEnabled: (v: boolean) => void;

  // Real-time access & instant export
  getCurrentPoints: () => LiveGpsPoint[];

  // Privacy & Tracking controls
  startGpsTracking: () => void;
  stopGpsTracking: () => void;
  toggleGpsTracking: (enable?: boolean) => void;
  retryGpsWatch: () => void;
}

// ─── Hook ────────────────────────────────────────────────────
export function useGPS(unitSystem: UnitSystem = 'metric', enabled: boolean = true): [GPSState, GPSControls] {
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [currentCoords, setCurrentCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [currentSpeedKmh, setCurrentSpeedKmh] = useState(0);
  const [maxRecordedSpeed, setMaxRecordedSpeed] = useState(0);
  const [currentHeading, setCurrentHeading] = useState<number | null>(null);
  const [currentAltitude, setCurrentAltitude] = useState<number | null>(null);
  const [gpsAccuracy, setGpsAccuracy] = useState<number | null>(null);
  const [leanAngle, setLeanAngle] = useState(0);
  const [pitchAngle, setPitchAngle] = useState(0);
  const [rawRoll, setRawRoll] = useState(0);
  const [rawPitch, setRawPitch] = useState(0);
  const [gForceLateral, setGForceLateral] = useState(0);
  const [maxLeftLean, setMaxLeftLean] = useState(0);
  const [maxRightLean, setMaxRightLean] = useState(0);
  const [isGyroCalibrated, setIsGyroCalibrated] = useState(() => {
    return loadSavedCalibration() !== null;
  });
  const calibrationRef = useRef<GyroCalibration | null>(loadSavedCalibration());
  const autoCalibratorRef = useRef<AutoMountCalibrator>(new AutoMountCalibrator());
  const lastTotalRotRateRef = useRef<number>(0);
  const lastHeadingDeltaRef = useRef<{ deg: number | null; updatedAt: number }>({ deg: null, updatedAt: 0 });
  const lastOrientationEventRef = useRef<{ beta: number; gamma: number; alpha: number | null } | null>(null);
  const lastGravityLeanRef = useRef<number>(0);
  const gpsCentrifugalAnchorRef = useRef<{ deg: number; updatedAt: number } | null>(null);
  const lastRotationRateEventTsRef = useRef<number>(0);
  const lastMotionStepTsRef = useRef<number>(0);
  const dynamicLeanRef = useRef<number>(0);
  const lastGpsPointTimeRef = useRef<number>(Date.now());
  const lastGpsHeadingRef = useRef<number | null>(null);
  const speedVolumeStepsRef = useRef<number>(0);
  const speedVolumeInFlightRef = useRef<boolean>(false);

  const [tareOffset, setTareOffset] = useState(0);
  const [mountMode, setMountModeState] = useState<'handlebar' | 'pocket'>(() => {
    try {
      const p = getRiderProfile();
      return p.defaultMountMode || 'handlebar';
    } catch {}
    return 'handlebar';
  });
  const [mountOrientation, setMountOrientationState] = useState<'auto' | 'portrait' | 'landscape'>(() => {
    try {
      const saved = localStorage.getItem('throttlelog_mount_orientation') || localStorage.getItem('sasta_mount_orientation');
      if (saved === 'portrait' || saved === 'landscape' || saved === 'auto') return saved;
    } catch {}
    return 'auto';
  });
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [movingSeconds, setMovingSeconds] = useState(0);
  const [stoppedSeconds, setStoppedSeconds] = useState(0);
  const [totalDistanceMeters, setTotalDistanceMeters] = useState(0);
  const [pointsCount, setPointsCount] = useState(0);
  const [markedWaypoints, setMarkedWaypoints] = useState<Array<{ name: string; lat: number; lon: number; ele: number | null }>>([]);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [hasRecoverableRide, setHasRecoverableRide] = useState(false);
  const [recoverableData, setRecoverableData] = useState<any>(null);

  const [isTrackingActive, setIsTrackingActive] = useState<boolean>(() => {
    try {
      if (typeof window !== 'undefined') {
        const saved = localStorage.getItem('throttlelog_gps_tracking_enabled') ?? localStorage.getItem('sasta_gps_tracking_enabled');
        if (saved !== null) return saved !== 'false' && enabled;
      }
    } catch {}
    return enabled;
  });

  const [voiceFeedbackEnabled, setVoiceFeedbackEnabled] = useState(getVoiceCalloutsEnabled);

  const recordedPointsRef = useRef<LiveGpsPoint[]>([]);
  const watchIdRef = useRef<number | null>(null);
  const lastPositionRef = useRef<{ lat: number; lon: number } | null>(null);
  const lastFixCoordsRef = useRef<{ lat: number; lon: number } | null>(null);
  const lastFixTimestampRef = useRef<number | null>(null);
  const leanAngleRef = useRef(0);
  const currentSpeedRef = useRef(0);
  const lastSpokenKmRef = useRef(0);
  const lastHeadingUiRef = useRef<{ value: number | null; ts: number }>({ value: null, ts: 0 });
  const lastGyroUiRef = useRef({
    leanAngle: 0,
    pitchAngle: 0,
    rawRoll: 0,
    rawPitch: 0,
    gForceLateral: 0,
    isCalibrated: false,
    maxLeftLean: 0,
    maxRightLean: 0,
    ts: 0,
  });

  const commitHeadingUi = useCallback((headingDeg: number, force: boolean = false) => {
    const rounded = Math.round(headingDeg);
    const prev = lastHeadingUiRef.current;
    const now = Date.now();
    if (rounded === prev.value) return;
    if (!force && (now - prev.ts) < 100) return;
    prev.value = rounded;
    prev.ts = now;
    setCurrentHeading(rounded);
  }, []);

  const syncGyroUi = useCallback((next: Partial<{
    leanAngle: number;
    pitchAngle: number;
    rawRoll: number;
    rawPitch: number;
    gForceLateral: number;
    isCalibrated: boolean;
  }>, force: boolean = false) => {
    const prev = lastGyroUiRef.current;
    const now = Date.now();
    const nextLean = next.leanAngle ?? prev.leanAngle;
    if (nextLean < 0) {
      const absL = Math.abs(nextLean);
      if (absL > prev.maxLeftLean) {
        prev.maxLeftLean = absL;
        setMaxLeftLean(absL);
      }
    } else if (nextLean > 0 && nextLean > prev.maxRightLean) {
      prev.maxRightLean = nextLean;
      setMaxRightLean(nextLean);
    }

    if (!force && (now - prev.ts) < 66) return;

    let changed = false;
    if (next.leanAngle !== undefined && next.leanAngle !== prev.leanAngle) {
      prev.leanAngle = next.leanAngle;
      setLeanAngle(next.leanAngle);
      changed = true;
    }
    if (next.pitchAngle !== undefined && next.pitchAngle !== prev.pitchAngle) {
      prev.pitchAngle = next.pitchAngle;
      setPitchAngle(next.pitchAngle);
      changed = true;
    }
    if (next.rawRoll !== undefined && next.rawRoll !== prev.rawRoll) {
      prev.rawRoll = next.rawRoll;
      setRawRoll(next.rawRoll);
      changed = true;
    }
    if (next.rawPitch !== undefined && next.rawPitch !== prev.rawPitch) {
      prev.rawPitch = next.rawPitch;
      setRawPitch(next.rawPitch);
      changed = true;
    }
    if (next.gForceLateral !== undefined && next.gForceLateral !== prev.gForceLateral) {
      prev.gForceLateral = next.gForceLateral;
      setGForceLateral(next.gForceLateral);
      changed = true;
    }
    if (next.isCalibrated !== undefined && next.isCalibrated !== prev.isCalibrated) {
      prev.isCalibrated = next.isCalibrated;
      setIsGyroCalibrated(next.isCalibrated);
      changed = true;
    }
    if (changed) {
      prev.ts = now;
    }
  }, []);

  // Wall-clock timing refs to survive phone pocket sleep and tab backgrounding
  const startTimeRef = useRef<number | null>(null);
  const pausedDurationRef = useRef<number>(0);
  const pauseStartRef = useRef<number | null>(null);
  const lastTimerTickRef = useRef<number>(Date.now());
  const elapsedSecondsRef = useRef<number>(0);
  const movingSecondsRef = useRef<number>(0);
  const stoppedSecondsRef = useRef<number>(0);
  const totalDistanceMetersRef = useRef<number>(0);
  const markedWaypointsRef = useRef<Array<{ name: string; lat: number; lon: number; ele: number | null }>>([]);
  const voiceFeedbackEnabledRef = useRef<boolean>(voiceFeedbackEnabled);
  const unitSystemRef = useRef<UnitSystem>(unitSystem);
  const isRecordingRef = useRef<boolean>(isRecording);
  const isPausedRef = useRef<boolean>(isPaused);
  const mountModeRef = useRef<'handlebar' | 'pocket'>(mountMode);
  const lastStorageSnapshotTsRef = useRef<number>(0);
  const lastFlushedPointCountRef = useRef<number>(0);
  const recoveryEpochRef = useRef<number>(0);

  const flushRecoveryDelta = useCallback((overrideWaypoints?: any[], forceReset: boolean = false) => {
    const pts = recordedPointsRef.current;
    if (pts.length === 0 && !forceReset) return;

    const epoch = recoveryEpochRef.current;
    const startIdx = forceReset ? 0 : Math.min(lastFlushedPointCountRef.current, pts.length);
    const newPoints: Array<{ idx: number; point: LiveGpsPoint }> = [];
    for (let i = startIdx; i < pts.length; i++) {
      newPoints.push({ idx: i, point: pts[i] });
    }
    lastFlushedPointCountRef.current = pts.length;

    saveRecoveryDelta({
      newPoints,
      totalPointsCount: pts.length,
      resetPoints: forceReset,
      fallbackTailPoints: pts.slice(-120),
      metadata: {
        elapsedSeconds: elapsedSecondsRef.current,
        movingSeconds: movingSecondsRef.current,
        stoppedSeconds: stoppedSecondsRef.current,
        totalDistanceMeters: totalDistanceMetersRef.current,
        waypoints: overrideWaypoints ?? markedWaypointsRef.current,
        timestamp: Date.now(),
        mountMode: mountModeRef.current,
      },
    }).then(idbSaved => {
      if (epoch !== recoveryEpochRef.current) {
        clearRecoverySnapshot().catch(() => {});
        return;
      }
      if (!idbSaved) {
        lastFlushedPointCountRef.current = Math.min(lastFlushedPointCountRef.current, startIdx);
      }
    }).catch(() => {
      lastFlushedPointCountRef.current = Math.min(lastFlushedPointCountRef.current, startIdx);
    });
  }, []);

  isRecordingRef.current = isRecording;
  isPausedRef.current = isPaused;
  currentSpeedRef.current = currentSpeedKmh;
  voiceFeedbackEnabledRef.current = voiceFeedbackEnabled;
  unitSystemRef.current = unitSystem;
  markedWaypointsRef.current = markedWaypoints;
  mountModeRef.current = mountMode;

  // Release GPS keep-alive audio lease on unmount
  useEffect(() => {
    return () => {
      disableBackgroundKeepAlive('gps-tracking');
    };
  }, []);

  // Sync Voice Distance Callouts preference live from Settings modal
  const resetAddedSpeedVolume = useCallback(() => {
    const added = speedVolumeStepsRef.current;
    if (added <= 0) return;
    speedVolumeStepsRef.current = 0;
    speedVolumeInFlightRef.current = true;
    adjustNativeMediaVolumeStep(false, added)
      .catch(() => 0)
      .finally(() => {
        speedVolumeInFlightRef.current = false;
      });
  }, []);

  useEffect(() => {
    const onPrefsUpdate = () => {
      setVoiceFeedbackEnabled(getVoiceCalloutsEnabled());
      if (getSpeedVolumeMode() === 'off') {
        resetAddedSpeedVolume();
      }
    };
    window.addEventListener('throttlelog-hud-prefs', onPrefsUpdate);
    return () => {
      window.removeEventListener('throttlelog-hud-prefs', onPrefsUpdate);
      resetAddedSpeedVolume();
    };
  }, [resetAddedSpeedVolume]);

  // ── Wall-Clock Accurate Timer (survives phone pocket / sleep throttling) ──
  useEffect(() => {
    let timer: any = null;
    if (isRecording && !isPaused) {
      lastTimerTickRef.current = Date.now();
      timer = setInterval(() => {
        const now = Date.now();
        const dtSec = Math.max(0, Math.round((now - lastTimerTickRef.current) / 1000));
        lastTimerTickRef.current = now;
        const start = startTimeRef.current || now;
        const currentPauseOffset = pauseStartRef.current ? now - pauseStartRef.current : 0;
        const realElapsed = Math.max(
          0,
          Math.floor((now - start - pausedDurationRef.current - currentPauseOffset) / 1000)
        );
        setElapsedSeconds(realElapsed);
        elapsedSecondsRef.current = realElapsed;

        if (dtSec > 0) {
          // Only attribute long background-sleep gaps (>5s) to movingSeconds when live GPS fixes kept arriving
          const hasRecentGpsFix =
            lastFixTimestampRef.current !== null && (now - lastFixTimestampRef.current) <= 10000;
          const isActivelyMoving = currentSpeedRef.current >= 2.5 && (dtSec <= 5 || hasRecentGpsFix);
          if (isActivelyMoving) {
            movingSecondsRef.current += dtSec;
            setMovingSeconds(movingSecondsRef.current);
          } else {
            stoppedSecondsRef.current += dtSec;
            setStoppedSeconds(stoppedSecondsRef.current);
          }
        }
      }, 1000);
    }
    return () => {
      if (timer) clearInterval(timer);
    };
  }, [isRecording, isPaused]);

  // ── Accidental Navigation / Close Protection & Synchronous Flush ──
  useEffect(() => {
    if (!isRecording) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      try {
        if (recordedPointsRef.current.length > 0) {
          flushRecoveryDelta();
        }
      } catch {}
      e.preventDefault();
      e.returnValue = 'A ride recording is currently active. Are you sure you want to leave?';
      return e.returnValue;
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isRecording, flushRecoveryDelta]);

  // ── Crash-recovery check (using persistent IndexedDB + localStorage fallback) ──
  useEffect(() => {
    if (!enabled) return;
    loadRecoverySnapshot().then(data => {
      if (data && data.points && data.points.length >= 2 && Date.now() - data.timestamp < 1000 * 60 * 60 * 24) {
        setHasRecoverableRide(true);
        setRecoverableData(data);
        if (data.mountMode) {
          setMountModeState(data.mountMode);
        }
      }
    }).catch(() => {});
  }, [enabled]);

  // ── Wake-lock (only active in Handlebar Mount mode, disabled in Pocket mode) ──
  useEffect(() => {
    const unsubscribe = subscribeWakeLockStatus(setWakeLockActive);
    if (isRecording && !isPaused && mountMode !== 'pocket') {
      acquireScreenWakeLock('gps-recording').catch(() => {});
    } else {
      releaseScreenWakeLock('gps-recording').catch(() => {});
    }
    return () => {
      unsubscribe();
      releaseScreenWakeLock('gps-recording').catch(() => {});
    };
  }, [isRecording, isPaused, mountMode]);

  // ── iOS DeviceOrientation permission ──
  const requestDeviceOrientationPermission = useCallback(async () => {
    if (typeof window !== 'undefined' && typeof (DeviceOrientationEvent as any)?.requestPermission === 'function') {
      try {
        const state = await (DeviceOrientationEvent as any).requestPermission();
        return state === 'granted';
      } catch {
        return false;
      }
    }
    return true;
  }, []);

  // Helper to determine screen orientation angle
  const getScreenAngle = useCallback((): number => {
    if (typeof window === 'undefined') return 0;
    if (window.screen?.orientation?.angle !== undefined) {
      return window.screen.orientation.angle;
    }
    if (typeof (window as any).orientation === 'number') {
      return (window as any).orientation;
    }
    if (window.innerWidth > window.innerHeight) {
      return 90;
    }
    return 0;
  }, []);

  // ── Orientation listener (3D Vector Gyroscope Engine) ──
  useEffect(() => {
    if (!enabled) return;
    const handleOrientation = (e: DeviceOrientationEvent) => {
      const beta = e.beta ?? 0;
      const gamma = e.gamma ?? 0;
      const rawAlpha = typeof e.alpha === 'number' && Number.isFinite(e.alpha) ? e.alpha : null;
      const alpha = rawAlpha ?? 0;
      lastOrientationEventRef.current = { beta, gamma, alpha: rawAlpha };

      // Real-time stationary compass orientation (updates blue beam / chevron instantly at red lights)
      if (currentSpeedRef.current < 2.5) {
        let compassHeading: number | null = null;
        const screenAngle = getScreenAngle();
        const webkitHeading = (e as any).webkitCompassHeading;
        if (typeof webkitHeading === 'number' && !isNaN(webkitHeading)) {
          compassHeading = (webkitHeading + screenAngle + 360) % 360;
        } else if (rawAlpha !== null) {
          // Standard W3C azimuth correction: subtract screenAngle when rotating into landscape
          compassHeading = (360 - rawAlpha - screenAngle + 360) % 360;
        }
        if (compassHeading !== null) {
          commitHeadingUi(compassHeading);
        }
      }

      if (mountMode === 'handlebar') {
        const angle = getScreenAngle();
        const now = Date.now();
        const headingSample =
          now - lastHeadingDeltaRef.current.updatedAt < 3000 ? lastHeadingDeltaRef.current.deg : null;
        const autoCal = autoCalibratorRef.current.pushSample(
          {
            beta,
            gamma,
            alpha,
            screenAngle: angle,
            totalRotRateDegSec: now - lastRotationRateEventTsRef.current < 500 ? lastTotalRotRateRef.current : 0,
            speedKmh: currentSpeedRef.current,
            headingDeltaDeg: headingSample,
            nowMs: now,
          },
          calibrationRef.current
        );
        if (autoCal) {
          calibrationRef.current = autoCal;
          setIsGyroCalibrated(true);
        }

        const reading = calculate3DOrientation(
          beta,
          gamma,
          angle,
          calibrationRef.current,
          mountOrientation
        );
        lastGravityLeanRef.current = reading.leanAngle;

        const hasRecentRotationRate = now - lastRotationRateEventTsRef.current < 300;
        const anchor = gpsCentrifugalAnchorRef.current;
        const hasActiveCornerAnchor = anchor !== null && (now - anchor.updatedAt) < 2500 && currentSpeedRef.current >= 12;

        // Do not overwrite GPS centrifugal + rotationRate complementary lean during coordinated turns
        if (!hasRecentRotationRate && !hasActiveCornerAnchor) {
          dynamicLeanRef.current = reading.leanAngle;
          leanAngleRef.current = reading.leanAngle;
          syncGyroUi({
            leanAngle: reading.leanAngle,
            gForceLateral: reading.gForceLateral,
            pitchAngle: reading.pitchAngle,
            rawRoll: reading.rawRoll,
            rawPitch: reading.rawPitch,
            isCalibrated: reading.isCalibrated,
          });
        } else {
          syncGyroUi({
            pitchAngle: reading.pitchAngle,
            rawRoll: reading.rawRoll,
            rawPitch: reading.rawPitch,
            isCalibrated: reading.isCalibrated,
          });
        }
      } else {
        leanAngleRef.current = 0;
        dynamicLeanRef.current = 0;
        syncGyroUi({
          leanAngle: 0,
          pitchAngle: 0,
          gForceLateral: 0,
          rawRoll: Math.round(gamma),
          rawPitch: Math.round(beta),
        });
      }
    };

    const handleMotion = (e: DeviceMotionEvent) => {
      if (mountMode !== 'handlebar' || !e.rotationRate) return;
      const rBeta = e.rotationRate.beta ?? 0;
      const rGamma = e.rotationRate.gamma ?? 0;
      const rAlpha = e.rotationRate.alpha ?? 0;
      lastTotalRotRateRef.current = Math.abs(rAlpha) + Math.abs(rBeta) + Math.abs(rGamma);
      if (rBeta === 0 && rGamma === 0 && rAlpha === 0) return;

      const now = Date.now();
      lastRotationRateEventTsRef.current = now;
      const prevTs = lastMotionStepTsRef.current || now - 20;
      lastMotionStepTsRef.current = now;
      const dtSec = Math.max(0.005, Math.min(0.1, (now - prevTs) / 1000));

      const screenAngle = getScreenAngle();
      const rollRate = projectRollRateDegPerSec(
        rAlpha,
        rBeta,
        rGamma,
        screenAngle,
        calibrationRef.current
      );

      // Integrate roll gyro angular velocity, anchored via complementary filter to GPS centrifugal lean when moving >= 12 km/h
      const anchor = gpsCentrifugalAnchorRef.current;
      const useGpsTarget = anchor !== null && (now - anchor.updatedAt) < 2500 && currentSpeedRef.current >= 12;
      const referenceDeg = useGpsTarget ? anchor!.deg : lastGravityLeanRef.current;
      const alpha = dtSec / (1.2 + dtSec);
      const next = (dynamicLeanRef.current + rollRate * dtSec) * (1 - alpha) + referenceDeg * alpha;
      const clamped = Math.max(-65, Math.min(65, Math.round(next)));

      dynamicLeanRef.current = Math.max(-65, Math.min(65, next));
      leanAngleRef.current = clamped;
      syncGyroUi({
        leanAngle: clamped,
        gForceLateral: parseFloat(Math.tan((Math.abs(clamped) * Math.PI) / 180).toFixed(2)),
      });
    };

    if (typeof window !== 'undefined') {
      const win = window as any;
      if ('ondeviceorientationabsolute' in win) {
        win.addEventListener('deviceorientationabsolute', handleOrientation);
      } else if (win.DeviceOrientationEvent) {
        win.addEventListener('deviceorientation', handleOrientation);
      }
      if (win.DeviceMotionEvent) {
        win.addEventListener('devicemotion', handleMotion, { passive: true });
      }
    }
    return () => {
      if (typeof window !== 'undefined') {
        const win = window as any;
        win.removeEventListener('deviceorientationabsolute', handleOrientation);
        win.removeEventListener('deviceorientation', handleOrientation);
        win.removeEventListener('devicemotion', handleMotion);
      }
    };
  }, [enabled, mountMode, mountOrientation, getScreenAngle, commitHeadingUi, syncGyroUi]);

  // ── Cleanup GPS watcher ──
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, []);

  const lastNativeFixTsRef = useRef<number>(0);

  // ── Shared GPS Fix Processing Engine (Native Android GNSS + Browser Geolocation) ──
  const processLocationFix = useCallback((coords: {
    latitude: number;
    longitude: number;
    speed: number | null;
    heading: number | null;
    altitude: number | null;
    accuracy: number | null;
    timestamp?: number | null;
    isNative?: boolean;
  }) => {
    const { latitude, longitude, speed, heading, altitude, accuracy, timestamp, isNative } = coords;
    const nowWall = Date.now();
    const fixTimestamp =
      typeof timestamp === 'number' && !isNaN(timestamp) && Math.abs(nowWall - timestamp) < 86400000
        ? timestamp
        : nowWall;

    if (isNative) {
      lastNativeFixTsRef.current = nowWall;
      // Pause redundant Chromium watchPosition once native Android hardware GNSS stream is active
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    } else {
      // Prioritize hardware-level native Android fix if received recently (< 4000ms)
      if (nowWall - lastNativeFixTsRef.current < 4000) {
        return;
      }
    }

    // Clear or update transient GPS error based on signal accuracy
    if (accuracy && accuracy > 45) {
      setGpsError(`Weak satellite lock (±${Math.round(accuracy)}m). Searching for precise GNSS...`);
    } else {
      setGpsError(null);
    }

    // 1. Accuracy filter:
    // Drop coarse network fixes (> 65m) if we already have an established accurate lock,
    // preventing false cell-tower jumps whether recording or browsing live map.
    if (lastFixCoordsRef.current && accuracy && accuracy > 65) {
      return;
    }
    if (isRecordingRef.current && recordedPointsRef.current.length > 3 && accuracy && accuracy > 45) {
      return;
    }

    // 2. Speed calculation & acceleration anomaly filter (fallback to coordinate delta when Doppler speed is null)
    let rawSpeedKmh = speed !== null && speed >= 0 && !isNaN(speed) ? speed * 3.6 : -1;
    if (rawSpeedKmh < 0 && lastFixCoordsRef.current && lastFixTimestampRef.current !== null) {
      const dtFixSec = (fixTimestamp - lastFixTimestampRef.current) / 1000;
      if (dtFixSec >= 0.4 && dtFixSec <= 15) {
        const distFixM = haversineDistance(
          lastFixCoordsRef.current.lat,
          lastFixCoordsRef.current.lon,
          latitude,
          longitude
        );
        rawSpeedKmh = distFixM >= 2.0 ? (distFixM / dtFixSec) * 3.6 : 0;
      } else {
        rawSpeedKmh = 0;
      }
    }
    let kmh = rawSpeedKmh >= 0 ? rawSpeedKmh : 0;
    const lastPt = recordedPointsRef.current[recordedPointsRef.current.length - 1];
    if (isRecordingRef.current && lastPt) {
      const dtSec = Math.max(0.3, (fixTimestamp - lastPt.timestamp) / 1000);
      const maxDeltaKmh = 14 * 3.6 * dtSec;
      if (kmh - lastPt.speedKmh > maxDeltaKmh) {
        kmh = lastPt.speedKmh + maxDeltaKmh;
      } else if (lastPt.speedKmh - kmh > maxDeltaKmh * 1.5) {
        kmh = Math.max(0, lastPt.speedKmh - maxDeltaKmh * 1.5);
      }
    }

    setCurrentCoords(prev => {
      if (prev && prev.lat === latitude && prev.lon === longitude) return prev;
      return { lat: latitude, lon: longitude };
    });
    currentSpeedRef.current = kmh;
    setCurrentSpeedKmh(kmh);
    // Directly feed crash detector sensor fusion pipeline at hardware fix rate
    crashDetector.updateGpsSpeed(kmh);

    // 3. Multi-tier heading determination:
    // Tier 1: Hardware GNSS reported heading (if moving >= 2.0 km/h)
    let effectiveHeading: number | null = (heading !== null && !isNaN(heading)) ? heading : null;

    // Tier 2: Calculated forward bearing from consecutive GPS points (if moving >= 2.0 km/h)
    // Works ALWAYS, whether recording or riding freely on live map!
    if (effectiveHeading === null && lastFixCoordsRef.current && kmh >= 2.0) {
      const dMeters = haversineDistance(lastFixCoordsRef.current.lat, lastFixCoordsRef.current.lon, latitude, longitude);
      if (dMeters >= 2.0) {
        effectiveHeading = calculateForwardBearing(lastFixCoordsRef.current.lat, lastFixCoordsRef.current.lon, latitude, longitude);
      }
    }

    // Always keep lastFixCoordsRef updated on every fix with movement >= 2m (and track timestamp for fallback speed)
    if (!lastFixCoordsRef.current || haversineDistance(lastFixCoordsRef.current.lat, lastFixCoordsRef.current.lon, latitude, longitude) >= 2.0) {
      lastFixCoordsRef.current = { lat: latitude, lon: longitude };
      lastFixTimestampRef.current = fixTimestamp;
    } else if (lastFixTimestampRef.current === null) {
      lastFixTimestampRef.current = fixTimestamp;
    }

    // Tier 3: Stationary compass orientation (alpha) from device magnetometer
    if (effectiveHeading === null && kmh < 2.0 && lastOrientationEventRef.current) {
      const alpha = lastOrientationEventRef.current.alpha;
      if (alpha !== null && Number.isFinite(alpha)) {
        const screenAngle = getScreenAngle();
        effectiveHeading = (360 - alpha - screenAngle + 360) % 360;
      }
    }

    if (effectiveHeading !== null) {
      commitHeadingUi(effectiveHeading, true);
      if (kmh >= 2.5) {
        if (lastGpsHeadingRef.current !== null) {
          let dHeading = effectiveHeading - lastGpsHeadingRef.current;
          if (dHeading > 180) dHeading -= 360;
          if (dHeading < -180) dHeading += 360;
          const dtSec = (fixTimestamp - lastGpsPointTimeRef.current) / 1000;
          if (dtSec >= 0.2 && dtSec <= 3.0) {
            lastHeadingDeltaRef.current = { deg: dHeading / Math.max(dtSec, 0.5), updatedAt: Date.now() };
            if (kmh >= 12 && mountModeRef.current === 'handlebar') {
              const centrifugalDeg = computeGpsCentrifugalLeanDeg(kmh, dHeading, dtSec);
              if (centrifugalDeg !== null) {
                gpsCentrifugalAnchorRef.current = { deg: centrifugalDeg, updatedAt: Date.now() };
              }
              const fused = blendGpsCentrifugalLean(leanAngleRef.current, kmh, dHeading, dtSec);
              dynamicLeanRef.current = fused;
              leanAngleRef.current = fused;
              syncGyroUi({ leanAngle: fused }, true);
            }
          }
        }
        lastGpsHeadingRef.current = effectiveHeading;
        lastGpsPointTimeRef.current = fixTimestamp;
      }
    }
    if (typeof altitude === 'number' && Number.isFinite(altitude)) setCurrentAltitude(altitude);
    setGpsAccuracy(accuracy);

    // 4. Speed-dependent media/PTT volume ramp (1 step max per fix, hysteresis & in-flight guarded)
    if (isRecordingRef.current && !isPausedRef.current && !speedVolumeInFlightRef.current) {
      const volMode = getSpeedVolumeMode();
      if (volMode !== 'off') {
        const target = computeTargetSpeedVolumeSteps(volMode, kmh, speedVolumeStepsRef.current);
        if (target !== speedVolumeStepsRef.current) {
          const raise = target > speedVolumeStepsRef.current;
          speedVolumeInFlightRef.current = true;
          adjustNativeMediaVolumeStep(raise, 1)
            .then((deltaApplied) => {
              if (deltaApplied > 0) {
                speedVolumeStepsRef.current = Math.max(0, speedVolumeStepsRef.current + (raise ? deltaApplied : -deltaApplied));
              }
            })
            .catch(() => {})
            .finally(() => {
              speedVolumeInFlightRef.current = false;
            });
        }
      }
    }

    // 5. Distance accumulation & point recording only active when recording and not paused
    if (isRecordingRef.current && !isPausedRef.current) {
      setMaxRecordedSpeed(prev => Math.max(prev, kmh));

      if (lastPositionRef.current) {
        const dMeters = haversineDistance(
          lastPositionRef.current.lat,
          lastPositionRef.current.lon,
          latitude,
          longitude,
        );
        // Move deadband: only accumulate if moved > 1.5m to avoid GPS jitter when parked.
        if (dMeters > 1.5) {
          if (dMeters < 1500) {
            totalDistanceMetersRef.current += dMeters;
            setTotalDistanceMeters(totalDistanceMetersRef.current);
          }
          lastPositionRef.current = { lat: latitude, lon: longitude };
        }
      } else {
        lastPositionRef.current = { lat: latitude, lon: longitude };
      }

      // Stationary point throttling: if moving slower than 1.2 km/h and last point was saved < 5s ago,
      // skip pushing duplicate stationary points to prevent inflating GPX size during red lights or long stops
      const lastRecordedPt = recordedPointsRef.current[recordedPointsRef.current.length - 1];
      if (kmh < 1.2 && lastRecordedPt && (fixTimestamp - lastRecordedPt.timestamp) < 5000) {
        return;
      }

      const pt: LiveGpsPoint = {
        lat: latitude,
        lon: longitude,
        accuracy: accuracy || 0,
        speed: speed !== null && speed >= 0 && Number.isFinite(speed) ? speed : null,
        speedKmh: kmh,
        heading: heading !== null && heading !== undefined && Number.isFinite(heading) ? heading : null,
        altitude: typeof altitude === 'number' && Number.isFinite(altitude) ? altitude : null,
        timestamp: fixTimestamp,
        leanAngle: leanAngleRef.current,
      };

      recordedPointsRef.current.push(pt);
      const count = recordedPointsRef.current.length;
      setPointsCount(count);

      // Throttled incremental recovery delta: every 15 seconds (or during initial 3 points)
      // Appends only newly recorded trackpoints to IndexedDB instead of re-serializing hours of GPS history
      if (count <= 3 || nowWall - lastStorageSnapshotTsRef.current >= 15000) {
        lastStorageSnapshotTsRef.current = nowWall;
        flushRecoveryDelta();
      }

      // Voice milestones using universal TTS engine (Native Android + Web fallback)
      if (voiceFeedbackEnabledRef.current) {
        const totalKm = totalDistanceMetersRef.current / 1000;
        const uSys = unitSystemRef.current;
        const milestone =
          uSys === 'imperial'
            ? Math.floor((totalKm * 0.621371) / 5) * 5
            : Math.floor(totalKm / 5) * 5;
        if (milestone > 0 && milestone > lastSpokenKmRef.current) {
          lastSpokenKmRef.current = milestone;
          const distUnit = uSys === 'imperial' ? 'miles' : 'kilometers';
          const spdUnit = uSys === 'imperial' ? 'miles per hour' : 'kilometers per hour';
          const spd = uSys === 'imperial' ? Math.round(kmh * 0.621371) : Math.round(kmh);
          const text = `${milestone} ${distUnit} completed. Current speed ${spd} ${spdUnit}.`;
          speakAlert(text, { rate: 1.05 });
        }
      }
    }
  }, [getScreenAngle, commitHeadingUi, syncGyroUi]);

  // ── Native Android Hardware Location Listener (Foreground Service Bridge) ──
  useEffect(() => {
    if (!enabled || !isTrackingActive) return;
    let cancelled = false;
    let cleanupFn: (() => void) | null = null;
    addNativeLocationListener((data: NativeLocationData) => {
      processLocationFix({
        latitude: data.latitude,
        longitude: data.longitude,
        speed: data.speed,
        heading: data.bearing,
        altitude: data.altitude,
        accuracy: data.accuracy,
        timestamp: data.time,
        isNative: true,
      });
    }).then(cleanup => {
      if (cancelled) {
        if (cleanup) cleanup();
      } else if (cleanup) {
        cleanupFn = cleanup;
      }
    });

    return () => {
      cancelled = true;
      if (cleanupFn) cleanupFn();
    };
  }, [enabled, isTrackingActive, processLocationFix]);

  // ── Standby / Live Web GPS Watcher (Browser Fallback) ──
  const startGpsWatch = useCallback(() => {
    if (Capacitor.isNativePlatform()) return;
    if (!enabled || !isTrackingActive) return;
    if (watchIdRef.current !== null) return;
    if (!navigator.geolocation) {
      setGpsError('Geolocation is not supported by your browser.');
      return;
    }
    setGpsError(null);

    watchIdRef.current = navigator.geolocation.watchPosition(
      position => {
        const { latitude, longitude, speed, heading, altitude, accuracy } = position.coords;
        processLocationFix({
          latitude,
          longitude,
          speed,
          heading,
          altitude,
          accuracy,
          timestamp: position.timestamp,
          isNative: false,
        });
      },
      error => {
        console.warn('Geolocation watch error:', error);
        let userMsg = 'GPS location acquisition failed.';
        if (error.code === 1) {
          userMsg = 'Location permission denied. Please allow location permissions in your browser site settings and ensure you are using HTTPS.';
          setGpsError(userMsg);
          playChime('warning');
        } else if (error.code === 2) {
          userMsg = 'No GPS satellite fix available. Please move outdoors with a clear sky view and verify Location is turned on.';
          setGpsError(userMsg);
          if (isRecordingRef.current) playChime('warning');
        } else if (error.code === 3) {
          userMsg = 'GPS acquisition timed out. Searching for satellite lock outdoors...';
          setGpsError(userMsg);
          // Do not play warning chime on normal standby timeouts
        } else if (error.message) {
          userMsg = error.message;
          setGpsError(userMsg);
        }
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 },
    );
  }, [enabled, isTrackingActive, processLocationFix]);

  // Auto-start standby GPS fix on mount so satellite lock & accuracy are ready before user hits start
  useEffect(() => {
    if (Capacitor.isNativePlatform()) return;
    if (!enabled || !isTrackingActive) {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.geolocation) {
      startGpsWatch();
    }
    return () => {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, [enabled, isTrackingActive, startGpsWatch]);

  const playSilentAudio = useCallback(() => {
    enableBackgroundKeepAlive('gps-tracking');
  }, []);

  const pauseSilentAudio = useCallback(() => {
    disableBackgroundKeepAlive('gps-tracking');
  }, []);

  const stopGpsTracking = useCallback(() => {
    setIsTrackingActive(false);
    try {
      localStorage.setItem('throttlelog_gps_tracking_enabled', 'false');
      localStorage.setItem('sasta_gps_tracking_enabled', 'false');
    } catch {}
    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    pauseSilentAudio();
    stopNativeRadarKeepAlive().catch(() => {});
    lastFixCoordsRef.current = null;
    lastFixTimestampRef.current = null;
    lastGpsHeadingRef.current = null;
    setCurrentCoords(null);
    setCurrentSpeedKmh(0);
    setCurrentHeading(null);
    setGpsAccuracy(null);
  }, [pauseSilentAudio]);

  const startGpsTracking = useCallback(() => {
    setIsTrackingActive(true);
    try {
      localStorage.setItem('throttlelog_gps_tracking_enabled', 'true');
      localStorage.setItem('sasta_gps_tracking_enabled', 'true');
    } catch {}
    startNativeRadarKeepAlive(mountModeRef.current === 'pocket').catch(() => {});
  }, []);

  const toggleGpsTracking = useCallback((enable?: boolean) => {
    if (enable === undefined ? !isTrackingActive : enable) {
      startGpsTracking();
    } else {
      stopGpsTracking();
    }
  }, [isTrackingActive, startGpsTracking, stopGpsTracking]);

  // Lightweight GPS watch restart without wiping coords, localStorage tracking pref, or foreground service
  const retryGpsWatch = useCallback(() => {
    setGpsError(null);
    if (!isTrackingActive) {
      startGpsTracking();
      return;
    }
    if (!Capacitor.isNativePlatform() && typeof navigator !== 'undefined' && navigator.geolocation) {
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      startGpsWatch();
    } else if (Capacitor.isNativePlatform()) {
      startNativeRadarKeepAlive(mountModeRef.current === 'pocket').catch(() => {});
    }
  }, [isTrackingActive, startGpsTracking, startGpsWatch]);

  // ── Public controls ──
  const startNewRecording = useCallback(() => {
    recoveryEpochRef.current += 1;
    recordedPointsRef.current = [];
    lastFlushedPointCountRef.current = 0;
    lastStorageSnapshotTsRef.current = 0;
    setPointsCount(0);
    setTotalDistanceMeters(0);
    setElapsedSeconds(0);
    setMovingSeconds(0);
    setStoppedSeconds(0);
    setMaxRecordedSpeed(0);
    startTimeRef.current = Date.now();
    lastTimerTickRef.current = Date.now();
    pausedDurationRef.current = 0;
    pauseStartRef.current = null;
    elapsedSecondsRef.current = 0;
    movingSecondsRef.current = 0;
    stoppedSecondsRef.current = 0;
    totalDistanceMetersRef.current = 0;
    lastPositionRef.current = null;
    lastSpokenKmRef.current = 0;
    lastGyroUiRef.current.maxLeftLean = 0;
    lastGyroUiRef.current.maxRightLean = 0;
    setMaxLeftLean(0);
    setMaxRightLean(0);
    setMarkedWaypoints([]);
    markedWaypointsRef.current = [];
    setHasRecoverableRide(false);
    setRecoverableData(null);
    clearRecoverySnapshot().catch(() => {});
    isRecordingRef.current = true;
    isPausedRef.current = false;
    setIsRecording(true);
    setIsPaused(false);
    playSilentAudio();
    playChime('start');
    if (!isTrackingActive) {
      startGpsTracking();
    }
    startNativeRadarKeepAlive(mountModeRef.current === 'pocket', true).catch(() => {});
    startGpsWatch();
  }, [startGpsWatch, playSilentAudio, isTrackingActive, startGpsTracking]);

  const pauseRecording = useCallback(() => {
    isPausedRef.current = true;
    setIsPaused(true);
    resetAddedSpeedVolume();
    pauseStartRef.current = Date.now();
    lastPositionRef.current = null;
    pauseSilentAudio();
    try {
      if (recordedPointsRef.current.length > 0) {
        flushRecoveryDelta();
      }
    } catch {}
    playChime('pause');
  }, [pauseSilentAudio, flushRecoveryDelta, resetAddedSpeedVolume]);

  const resumeRecording = useCallback(() => {
    isPausedRef.current = false;
    setIsPaused(false);
    lastTimerTickRef.current = Date.now();
    if (pauseStartRef.current) {
      pausedDurationRef.current += Date.now() - pauseStartRef.current;
      pauseStartRef.current = null;
    }
    playSilentAudio();
    playChime('resume');
    startGpsWatch();
  }, [startGpsWatch, playSilentAudio]);

  const stopAndGetPoints = useCallback((): LiveGpsPoint[] => {
    recoveryEpochRef.current += 1;
    resetAddedSpeedVolume();
    pauseSilentAudio();
    isRecordingRef.current = false;
    isPausedRef.current = false;
    setIsRecording(false);
    setIsPaused(false);
    pauseStartRef.current = null;
    startTimeRef.current = null;

    const pts = [...recordedPointsRef.current];
    recordedPointsRef.current = [];
    lastFlushedPointCountRef.current = 0;
    setPointsCount(0);

    // Clear recovery data from IndexedDB and storage
    clearRecoverySnapshot().catch(() => {});

    return pts;
  }, [pauseSilentAudio]);

  const markWaypointFn = useCallback((label: string): boolean => {
    const pos = lastPositionRef.current || currentCoords;
    if (!pos) return false;
    playChime('waypoint');
    const wp = {
      name: `${label} @ ${formatTimerClock(elapsedSecondsRef.current)}`,
      lat: pos.lat,
      lon: pos.lon,
      ele: currentAltitude,
    };
    const next = [...markedWaypointsRef.current, wp];
    markedWaypointsRef.current = next;
    setMarkedWaypoints(next);
    flushRecoveryDelta(next);
    return true;
  }, [currentAltitude, currentCoords, flushRecoveryDelta]);

  const handleTareAngle = useCallback(async () => {
    await requestDeviceOrientationPermission();
    const last = lastOrientationEventRef.current;
    const beta = last?.beta ?? 0;
    const gamma = last?.gamma ?? 0;
    const alpha = last?.alpha ?? 0;
    const screenAngle = getScreenAngle();
    const cal = createZeroCalibration(beta, gamma, alpha, screenAngle);
    calibrationRef.current = cal;
    setTareOffset(0);
    leanAngleRef.current = 0;
    syncGyroUi({
      leanAngle: 0,
      pitchAngle: 0,
      gForceLateral: 0,
      isCalibrated: true,
    }, true);
  }, [requestDeviceOrientationPermission, getScreenAngle, syncGyroUi]);

  const handleResetTare = useCallback(() => {
    clearSavedCalibration();
    autoCalibratorRef.current.reset();
    calibrationRef.current = null;
    lastGyroUiRef.current.isCalibrated = false;
    setIsGyroCalibrated(false);
    setTareOffset(0);
  }, []);

  const setMountMode = useCallback(async (mode: 'handlebar' | 'pocket') => {
    mountModeRef.current = mode;
    setMountModeState(mode);
    setNativeScreenKeepOn(mode !== 'pocket');
    if (mode === 'handlebar') {
      await requestDeviceOrientationPermission();
      await crashDetector.requestMotionPermission();
    }
  }, [requestDeviceOrientationPermission]);

  const setMountOrientation = useCallback((orientation: 'auto' | 'portrait' | 'landscape') => {
    setMountOrientationState(orientation);
    try {
      localStorage.setItem('throttlelog_mount_orientation', orientation);
      localStorage.setItem('sasta_mount_orientation', orientation);
    } catch {}
  }, []);

  const handleResumeSession = useCallback(() => {
    if (!recoverableData) return;
    const pts = recoverableData.points || [];
    recordedPointsRef.current = pts;
    setPointsCount(pts.length);
    const el = recoverableData.elapsedSeconds || 0;
    const mv = recoverableData.movingSeconds || 0;
    const st = recoverableData.stoppedSeconds || 0;
    const dist = recoverableData.totalDistanceMeters || 0;
    setElapsedSeconds(el);
    setMovingSeconds(mv);
    setStoppedSeconds(st);
    setTotalDistanceMeters(dist);

    elapsedSecondsRef.current = el;
    movingSecondsRef.current = mv;
    stoppedSecondsRef.current = st;
    totalDistanceMetersRef.current = dist;
    startTimeRef.current = Date.now() - el * 1000;
    lastTimerTickRef.current = Date.now();
    pausedDurationRef.current = 0;
    pauseStartRef.current = null;
    const distKm = dist / 1000;
    const uSys = unitSystemRef.current;
    lastSpokenKmRef.current =
      uSys === 'imperial'
        ? Math.floor((distKm * 0.621371) / 5) * 5
        : Math.floor(distKm / 5) * 5;

    setMarkedWaypoints(recoverableData.waypoints || []);
    markedWaypointsRef.current = recoverableData.waypoints || [];
    lastFlushedPointCountRef.current = pts.length;
    const restoredMax = pts.reduce((max: number, p: any) => Math.max(max, p?.speedKmh || 0), 0);
    setMaxRecordedSpeed(restoredMax);
    if (pts.length > 0) {
      const last = pts[pts.length - 1];
      lastPositionRef.current = { lat: last.lat, lon: last.lon };
      lastFixCoordsRef.current = { lat: last.lat, lon: last.lon };
    }
    setHasRecoverableRide(false);
    setRecoverableData(null);
    flushRecoveryDelta(recoverableData.waypoints || [], true);
    setIsRecording(true);
    setIsPaused(false);
    isRecordingRef.current = true;
    isPausedRef.current = false;
    playSilentAudio();
    playChime('resume');
    if (!isTrackingActive) {
      startGpsTracking();
    }
    startNativeRadarKeepAlive(mountModeRef.current === 'pocket', false).catch(() => {});
    startGpsWatch();
  }, [recoverableData, startGpsWatch, playSilentAudio, isTrackingActive, startGpsTracking, flushRecoveryDelta]);

  const handleDiscardSession = useCallback(() => {
    recoveryEpochRef.current += 1;
    pauseSilentAudio();
    lastFlushedPointCountRef.current = 0;
    clearRecoverySnapshot().catch(() => {});
    setHasRecoverableRide(false);
    setRecoverableData(null);
  }, [pauseSilentAudio]);

  const state: GPSState = {
    currentCoords,
    currentSpeedKmh,
    maxRecordedSpeed,
    currentHeading,
    currentAltitude,
    gpsAccuracy,
    leanAngle,
    pitchAngle,
    rawRoll,
    rawPitch,
    gForceLateral,
    maxLeftLean,
    maxRightLean,
    isGyroCalibrated,
    elapsedSeconds,
    movingSeconds,
    stoppedSeconds,
    totalDistanceMeters,
    pointsCount,
    markedWaypoints,
    isRecording,
    isPaused,
    gpsError,
    wakeLockActive,
    isTrackingActive,
    tareOffset,
    mountMode,
    mountOrientation,
  };

  const controls: GPSControls = {
    startNewRecording,
    pauseRecording,
    resumeRecording,
    stopAndGetPoints,
    markWaypoint: markWaypointFn,
    handleTareAngle,
    handleResetTare,
    setMountMode,
    setMountOrientation,
    setIsRecording,
    hasRecoverableRide,
    recoverableData,
    handleResumeSession,
    handleDiscardSession,
    voiceFeedbackEnabled,
    setVoiceFeedbackEnabled,
    getCurrentPoints: () => [...recordedPointsRef.current],
    startGpsTracking,
    stopGpsTracking,
    toggleGpsTracking,
    retryGpsWatch,
  };

  return [state, controls];
}
