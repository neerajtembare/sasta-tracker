import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  ShieldCheck,
  MapPin,
  Activity,
  Mic,
  BatteryCharging,
  CheckCircle2,
  AlertCircle,
  ChevronRight,
  Sparkles,
  Settings,
  ExternalLink,
  Info,
  X
} from 'lucide-react';
import { triggerHaptic } from '../../platform/audioChimes';
import { AppTheme } from '../../shared/types';
import {
  checkBatteryOptimizationStatus,
  requestBatteryOptimizationExemption,
  requestNativeMicrophonePermission,
  requestNativeLocationPermission,
  checkNativeLocationPermission,
  openNativeAppSettings,
} from '../../platform/nativeKeepAlive';
import {
  BackgroundTrackingMode,
  getBackgroundTrackingMode,
  setBackgroundTrackingMode,
  markPermissionsSetupCompleted,
} from '../garage/riderProfile';

interface PermissionsModalProps {
  isOpen: boolean;
  onClose: () => void;
  theme?: AppTheme;
  onApplyBackgroundMode?: (mode: 'keep_running' | 'stop_on_exit') => void;
}

export type { BackgroundTrackingMode };

export const PermissionsModal: React.FC<PermissionsModalProps> = ({
  isOpen,
  onClose,
  theme = 'dark',
  onApplyBackgroundMode,
}) => {
  const isLight = theme === 'light';

  // Permission states
  const [hasFineLocation, setHasFineLocation] = useState<boolean | null>(null);
  const [hasCoarseLocation, setHasCoarseLocation] = useState<boolean | null>(null);
  const [hasMotion, setHasMotion] = useState<boolean | null>(null);
  const [hasMic, setHasMic] = useState<boolean | null>(null);
  const [isBatteryExempt, setIsBatteryExempt] = useState<boolean>(true);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Background tracking choice
  const [backgroundMode, setBackgroundMode] = useState<BackgroundTrackingMode>(getBackgroundTrackingMode);

  const [isRequesting, setIsRequesting] = useState<boolean>(false);
  const permissionStatusesRef = useRef<any[]>([]);
  const statusNoticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);

  const clearPermissionListeners = useCallback(() => {
    for (const statusObj of permissionStatusesRef.current) {
      try {
        statusObj.onchange = null;
      } catch {}
    }
    permissionStatusesRef.current = [];
  }, []);

  const scheduleStatusNoticeClear = useCallback((delayMs: number = 3000) => {
    if (statusNoticeTimerRef.current) {
      clearTimeout(statusNoticeTimerRef.current);
    }
    statusNoticeTimerRef.current = setTimeout(() => {
      statusNoticeTimerRef.current = null;
      if (isMountedRef.current) {
        setStatusNotice(null);
      }
    }, delayMs);
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      clearPermissionListeners();
      if (statusNoticeTimerRef.current) {
        clearTimeout(statusNoticeTimerRef.current);
        statusNoticeTimerRef.current = null;
      }
    };
  }, [clearPermissionListeners]);

  // Probe permissions
  const refreshPermissionStates = useCallback(async () => {
    clearPermissionListeners();

    // 1. Native Location Probe
    try {
      const locStatus = await checkNativeLocationPermission();
      if (!isMountedRef.current) return;
      setHasFineLocation(locStatus.fine);
      setHasCoarseLocation(locStatus.coarse);
    } catch {
      // Web fallback
      if (typeof navigator !== 'undefined' && 'permissions' in navigator) {
        navigator.permissions.query({ name: 'geolocation' as PermissionName }).then(res => {
          if (!isMountedRef.current) return;
          setHasFineLocation(res.state === 'granted');
          setHasCoarseLocation(res.state === 'granted');
          res.onchange = () => {
            if (!isMountedRef.current) return;
            setHasFineLocation(res.state === 'granted');
            setHasCoarseLocation(res.state === 'granted');
          };
          permissionStatusesRef.current.push(res);
        }).catch(() => {
          if (isMountedRef.current) {
            setHasFineLocation(null);
            setHasCoarseLocation(null);
          }
        });
      }
    }

    // 2. Microphone Probe
    if (typeof navigator !== 'undefined' && 'permissions' in navigator) {
      navigator.permissions.query({ name: 'microphone' as PermissionName }).then(res => {
        if (!isMountedRef.current) return;
        setHasMic(res.state === 'granted');
        res.onchange = () => {
          if (isMountedRef.current) {
            setHasMic(res.state === 'granted');
          }
        };
        permissionStatusesRef.current.push(res);
      }).catch(() => {
        if (isMountedRef.current) setHasMic(null);
      });
    }

    // 3. Battery Optimization
    checkBatteryOptimizationStatus().then(exempt => {
      if (isMountedRef.current) setIsBatteryExempt(exempt);
    }).catch(() => { });

    // 4. Motion permission
    if (typeof window !== 'undefined' && 'DeviceOrientationEvent' in window) {
      if (typeof (DeviceOrientationEvent as any).requestPermission === 'function') {
        setHasMotion(false);
      } else {
        setHasMotion(true);
      }
    }
  }, [clearPermissionListeners]);

  useEffect(() => {
    if (!isOpen) {
      clearPermissionListeners();
      return;
    }
    refreshPermissionStates();

    // Re-check permissions when user switches back from Phone Settings
    const handleFocus = () => {
      refreshPermissionStates();
    };
    window.addEventListener('focus', handleFocus);
    return () => {
      window.removeEventListener('focus', handleFocus);
      clearPermissionListeners();
    };
  }, [isOpen, refreshPermissionStates, clearPermissionListeners]);

  if (!isOpen) return null;

  // Handler for Location card click
  const handleLocationCardClick = async () => {
    triggerHaptic(30);
    setStatusNotice('Requesting GPS hardware access...');

    // First trigger native permission prompt
    const granted = await requestNativeLocationPermission();
    await refreshPermissionStates();

    if (!granted) {
      setStatusNotice('Opening Phone Settings: Please tap Permissions → Location → Turn ON "Use precise location" & select "Allow all the time".');
      await openNativeAppSettings();
    } else {
      setStatusNotice('Precise GPS permission granted!');
      scheduleStatusNoticeClear(3000);
    }
  };

  // Handler for Microphone card click
  const handleMicCardClick = async () => {
    triggerHaptic(30);
    setStatusNotice('Requesting Walkie-Talkie microphone access...');
    try {
      const granted = await requestNativeMicrophonePermission();
      if (granted && navigator.mediaDevices?.getUserMedia) {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach(t => t.stop());
        setHasMic(true);
        setStatusNotice('Microphone access granted!');
      } else {
        await openNativeAppSettings();
      }
    } catch {
      await openNativeAppSettings();
    }
    scheduleStatusNoticeClear(3000);
  };

  // Handler for Battery Optimization card click
  const handleBatteryCardClick = async () => {
    triggerHaptic(30);
    setStatusNotice('Opening Battery Optimization prompt...');
    await requestBatteryOptimizationExemption();
    const exempt = await checkBatteryOptimizationStatus();
    setIsBatteryExempt(exempt);
    scheduleStatusNoticeClear(3000);
  };

  // Open App Settings directly
  const handleOpenAppSettings = async () => {
    triggerHaptic(35);
    setStatusNotice('Opening Phone App Settings... Tap Permissions → Location → Turn ON "Use Precise Location".');
    await openNativeAppSettings();
  };

  const handleGrantPermissions = async () => {
    triggerHaptic(40);
    setIsRequesting(true);

    try {
      // 1. Request Native Location
      const locGranted = await requestNativeLocationPermission();
      let webGeoGranted = false;

      // Also request browser Geolocation to ensure Chromium WebView allows GPS watch
      if (typeof navigator !== 'undefined' && navigator.geolocation) {
        try {
          await new Promise<GeolocationPosition>((resolve, reject) => {
            navigator.geolocation.getCurrentPosition(resolve, reject, {
              enableHighAccuracy: true,
              timeout: 6000,
              maximumAge: 0,
            });
          });
          webGeoGranted = true;
          setHasFineLocation(true);
        } catch { }
      }

      // 2. Request Native Microphone
      try {
        const micGranted = await requestNativeMicrophonePermission();
        if (micGranted && navigator.mediaDevices?.getUserMedia) {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          stream.getTracks().forEach(t => t.stop());
          setHasMic(true);
        }
      } catch { }

      // 3. Request Motion Sensors (iOS)
      if (typeof window !== 'undefined' && typeof (DeviceOrientationEvent as any)?.requestPermission === 'function') {
        try {
          const res = await (DeviceOrientationEvent as any).requestPermission();
          setHasMotion(res === 'granted');
        } catch { }
      } else {
        setHasMotion(true);
      }

      // 4. Request Battery Optimization Exemption if keep_running is selected
      if (backgroundMode === 'keep_running' && !isBatteryExempt) {
        try {
          await requestBatteryOptimizationExemption();
          const exempt = await checkBatteryOptimizationStatus();
          setIsBatteryExempt(exempt);
        } catch { }
      }

      // Save preferences
      setBackgroundTrackingMode(backgroundMode);
      markPermissionsSetupCompleted();

      if (onApplyBackgroundMode) {
        onApplyBackgroundMode(backgroundMode);
      }

      // If location is still not granted, guide the user to settings instead of leaving them stranded
      if (!locGranted && !webGeoGranted && !hasFineLocation) {
        setStatusNotice('Location is still restricted. Opening Settings to enable "Use precise location"...');
        await openNativeAppSettings();
        return;
      }

      onClose();
    } finally {
      setIsRequesting(false);
    }
  };

  const handleSkip = () => {
    triggerHaptic(20);
    setBackgroundTrackingMode(backgroundMode);
    markPermissionsSetupCompleted();
    if (onApplyBackgroundMode) {
      onApplyBackgroundMode(backgroundMode);
    }
    onClose();
  };

  return (
    <div
      style={{
        paddingTop: 'max(0.75rem, var(--safe-top, 0px))',
        paddingBottom: 'max(0.75rem, var(--safe-bottom, 0px))',
      }}
      onClick={e => { if (e.target === e.currentTarget) onClose(); }}
      className="fixed inset-0 z-[9000] flex items-center justify-center p-3 sm:p-4 bg-black/85 backdrop-blur-md animate-in fade-in duration-200"
    >
      <div
        onClick={e => e.stopPropagation()}
        className={`w-full max-w-lg rounded-3xl p-5 sm:p-6 border shadow-2xl font-sans space-y-4 max-h-[90dvh] overflow-y-auto ${isLight ? 'bg-white border-slate-300 text-slate-800' : 'bg-[#0b1016] border-cyan-500/40 text-white'
          }`}
      >
        {/* Modal Header */}
        <div className={`flex items-start justify-between gap-3 pb-3 border-b ${isLight ? 'border-slate-200' : 'border-slate-800'}`}>
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-2xl border flex items-center justify-center shrink-0 ${isLight ? 'bg-cyan-50 border-cyan-300 text-cyan-700' : 'bg-cyan-500/20 border-cyan-500/40 text-cyan-400'
              }`}>
              <ShieldCheck className="w-5 h-5 stroke-[2.2]" />
            </div>
            <div>
              <h2 className={`font-heading font-black text-sm sm:text-base tracking-wider uppercase flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                <span>Rider Permissions &amp; GPS Setup</span>
                <Sparkles className={`w-4 h-4 shrink-0 ${isLight ? 'text-cyan-700' : 'text-cyan-400'}`} />
              </h2>
              <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                Tap each permission to configure, or open phone settings directly
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Permissions Setup"
            className={`p-1.5 rounded-xl transition-colors cursor-pointer ${isLight ? 'bg-slate-100 hover:bg-slate-200 text-slate-600' : 'bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white'
              }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* ─────────────────────────────────────────────────────────────
            PROMINENT BACKGROUND LOCATION DISCLOSURE (GOOGLE PLAY COMPLIANCE)
            Placed above permission triggers so it is always immediately visible.
        ───────────────────────────────────────────────────────────── */}
        <div className={`p-3 rounded-2xl border space-y-1.5 ${isLight ? 'bg-amber-50 border-amber-300' : 'bg-amber-950/25 border-amber-500/35'
          }`}>
          <div className={`text-[11px] font-black uppercase flex items-center gap-1.5 ${isLight ? 'text-amber-900' : 'text-amber-300'}`}>
            <Info className="w-3.5 h-3.5 shrink-0" />
            <span>Background Location Disclosure</span>
          </div>
          <p className={`text-[11px] font-sans leading-relaxed ${isLight ? 'text-slate-800' : 'text-slate-200'}`}>
            ThrottleLog collects location data when <strong className={isLight ? 'text-slate-950' : 'text-white'}>Keep Running</strong> is selected—even when minimized or screen-locked during an active ride—solely to record your route GPX track, power Crash SOS detection, and update your Crew Radar pin while Crew Live is enabled. Solo rides stay offline on your device; selecting <strong className={isLight ? 'text-slate-950' : 'text-white'}>Stop on Exit</strong> disables all background location access.
          </p>
        </div>

        {/* Status Notice Toast */}
        {statusNotice && (
          <div className={`p-2.5 rounded-xl border text-xs flex items-center gap-2 animate-in fade-in duration-150 ${isLight ? 'bg-cyan-50 border-cyan-300 text-cyan-900' : 'bg-cyan-950/80 border-cyan-500/60 text-cyan-200'
            }`}>
            <Info className={`w-4 h-4 shrink-0 ${isLight ? 'text-cyan-700' : 'text-cyan-400'}`} />
            <span className="font-sans font-medium text-[11px] leading-tight">{statusNotice}</span>
          </div>
        )}

        {/* 4 Interactive Permission Cards */}
        <div className="space-y-2">
          {/* 1. GPS Location */}
          <button
            type="button"
            onClick={handleLocationCardClick}
            className={`w-full text-left p-3 rounded-2xl border flex items-center justify-between gap-3 transition-all cursor-pointer active:scale-[0.98] ${hasFineLocation
              ? (isLight ? 'bg-emerald-50 border-emerald-300 hover:border-emerald-500' : 'bg-[#121922] border-emerald-500/40 hover:border-emerald-500/70')
              : hasCoarseLocation
                ? (isLight ? 'bg-amber-50 border-amber-300 hover:border-amber-500' : 'bg-amber-950/20 border-amber-500/50 hover:border-amber-400')
                : (isLight ? 'bg-rose-50 border-rose-300 hover:border-rose-500' : 'bg-rose-950/20 border-rose-500/50 hover:border-rose-400')
              }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${hasFineLocation
                ? (isLight ? 'bg-emerald-100 border-emerald-300 text-emerald-700' : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400')
                : (isLight ? 'bg-cyan-100 border-cyan-300 text-cyan-700' : 'bg-cyan-500/15 border-cyan-500/30 text-cyan-400')
                }`}>
                <MapPin className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className={`font-bold text-xs flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  <span>Precise Satellite GPS</span>
                  <span className={`text-[10px] font-normal ${isLight ? 'text-cyan-700' : 'text-cyan-400'}`}>High Accuracy</span>
                </div>
                <div className={`text-[10px] truncate ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                  {hasFineLocation
                    ? 'Precise satellite GPS accuracy active'
                    : hasCoarseLocation
                      ? 'Approximate location only (~1 km error). Tap to enable Precise.'
                      : 'Required for speedometer, odometer & live crew radar'}
                </div>
              </div>
            </div>
            <div className="shrink-0 font-mono text-[10px] font-bold flex items-center gap-1.5">
              {hasFineLocation ? (
                <span className={`flex items-center gap-1 px-2 py-0.5 rounded-lg border ${isLight ? 'text-emerald-700 bg-emerald-100 border-emerald-300' : 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30'
                  }`}>
                  <CheckCircle2 className="w-3.5 h-3.5" /> Precise Active
                </span>
              ) : hasCoarseLocation ? (
                <span className={`flex items-center gap-1 px-2 py-0.5 rounded-lg border ${isLight ? 'text-amber-800 bg-amber-100 border-amber-300' : 'text-amber-400 bg-amber-500/10 border-amber-500/30'
                  }`}>
                  <AlertCircle className="w-3.5 h-3.5" /> Enable Precise
                </span>
              ) : (
                <span className={`flex items-center gap-1 px-2 py-0.5 rounded-lg border ${isLight ? 'text-rose-700 bg-rose-100 border-rose-300' : 'text-rose-400 bg-rose-500/10 border-rose-500/30'
                  }`}>
                  <AlertCircle className="w-3.5 h-3.5" /> Tap to Grant
                </span>
              )}
              <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
            </div>
          </button>

          {/* 2. Motion Sensors */}
          <div className={`p-3 rounded-2xl border flex items-center justify-between gap-3 transition-colors ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#121922] border-[#1e2a38]'
            }`}>
            <div className="flex items-center gap-2.5 min-w-0">
              <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${isLight ? 'bg-emerald-100 border-emerald-300 text-emerald-700' : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                }`}>
                <Activity className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className={`font-bold text-xs flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  <span>Motion & Accelerometer</span>
                  <span className={`text-[10px] font-normal ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>(Lean & Crash)</span>
                </div>
                <div className={`text-[10px] font-sans truncate ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                  Cornering lean angles & automatic high-G crash detection
                </div>
              </div>
            </div>
            <div className="shrink-0 font-mono text-[10px] font-bold">
              {hasMotion ? (
                <span className={`flex items-center gap-1 px-2 py-0.5 rounded-lg border ${isLight ? 'text-emerald-700 bg-emerald-100 border-emerald-300' : 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30'
                  }`}>
                  <CheckCircle2 className="w-3.5 h-3.5" /> Active
                </span>
              ) : (
                <span className={`px-2 py-0.5 rounded-lg border ${isLight ? 'bg-slate-100 border-slate-200 text-slate-600' : 'bg-slate-800/70 border-slate-700 text-slate-300'}`}>Auto</span>
              )}
            </div>
          </div>

          {/* 3. Walkie-Talkie Microphone */}
          <button
            type="button"
            onClick={handleMicCardClick}
            className={`w-full text-left p-3 rounded-2xl border flex items-center justify-between gap-3 transition-all cursor-pointer active:scale-[0.98] ${hasMic
              ? (isLight ? 'bg-emerald-50 border-emerald-300 hover:border-emerald-500' : 'bg-[#121922] border-emerald-500/40 hover:border-emerald-500/70')
              : (isLight ? 'bg-slate-50 border-slate-200 hover:border-amber-400' : 'bg-[#121922] border-[#1e2a38] hover:border-amber-500/50')
              }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${isLight ? 'bg-amber-100 border-amber-300 text-amber-700' : 'bg-amber-500/15 border-amber-500/30 text-amber-400'
                }`}>
                <Mic className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className={`font-bold text-xs flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  <span>Microphone (PTT Walkie-Talkie)</span>
                </div>
                <div className={`text-[10px] font-sans truncate ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                  1-tap voice blasts into buddies' helmet intercoms
                </div>
              </div>
            </div>
            <div className="shrink-0 font-mono text-[10px] font-bold flex items-center gap-1.5">
              {hasMic ? (
                <span className={`flex items-center gap-1 px-2 py-0.5 rounded-lg border ${isLight ? 'text-emerald-700 bg-emerald-100 border-emerald-300' : 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30'
                  }`}>
                  <CheckCircle2 className="w-3.5 h-3.5" /> Granted
                </span>
              ) : (
                <span className={`flex items-center gap-1 px-2 py-0.5 rounded-lg border ${isLight ? 'text-amber-800 bg-amber-100 border-amber-300' : 'text-amber-400 bg-amber-500/10 border-amber-500/30'
                  }`}>
                  <AlertCircle className="w-3.5 h-3.5" /> Tap to Grant
                </span>
              )}
              <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
            </div>
          </button>

          {/* 4. Battery Saver Exemption */}
          <button
            type="button"
            onClick={handleBatteryCardClick}
            className={`w-full text-left p-3 rounded-2xl border flex items-center justify-between gap-3 transition-all cursor-pointer active:scale-[0.98] ${isBatteryExempt
              ? (isLight ? 'bg-emerald-50 border-emerald-300 hover:border-emerald-500' : 'bg-[#121922] border-emerald-500/40 hover:border-emerald-500/70')
              : (isLight ? 'bg-slate-50 border-slate-200 hover:border-purple-400' : 'bg-[#121922] border-[#1e2a38] hover:border-purple-500/50')
              }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${isLight ? 'bg-purple-100 border-purple-300 text-purple-700' : 'bg-purple-500/15 border-purple-500/30 text-purple-400'
                }`}>
                <BatteryCharging className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className={`font-bold text-xs flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  <span>Battery Saver Exemption</span>
                </div>
                <div className={`text-[10px] font-sans truncate ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                  Prevents Android OS from killing GPS service when screen is locked
                </div>
              </div>
            </div>
            <div className="shrink-0 font-mono text-[10px] font-bold flex items-center gap-1.5">
              {isBatteryExempt ? (
                <span className={`flex items-center gap-1 px-2 py-0.5 rounded-lg border ${isLight ? 'text-emerald-700 bg-emerald-100 border-emerald-300' : 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30'
                  }`}>
                  <CheckCircle2 className="w-3.5 h-3.5" /> Unrestricted
                </span>
              ) : (
                <span className={`flex items-center gap-1 px-2 py-0.5 rounded-lg border ${isLight ? 'text-purple-700 bg-purple-100 border-purple-300' : 'text-purple-400 bg-purple-500/10 border-purple-500/30'
                  }`}>
                  <AlertCircle className="w-3.5 h-3.5" /> Tap to Allow
                </span>
              )}
              <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
            </div>
          </button>
        </div>

        {/* ─────────────────────────────────────────────────────────────
            DIRECT ANDROID SETTINGS SHORTCUT BUTTON & EXPLANATION
        ───────────────────────────────────────────────────────────── */}
        <div className={`p-3 rounded-2xl border space-y-2 ${isLight ? 'bg-cyan-50 border-cyan-200' : 'bg-cyan-950/30 border-cyan-500/30'
          }`}>
          <div className="flex items-center justify-between">
            <div className={`text-[11px] font-black uppercase flex items-center gap-1.5 ${isLight ? 'text-cyan-800' : 'text-cyan-400'}`}>
              <Settings className="w-3.5 h-3.5" />
              <span>Android Settings Guide</span>
            </div>
            <button
              type="button"
              onClick={handleOpenAppSettings}
              className="px-2.5 py-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black text-[10px] flex items-center gap-1 shadow-md transition-all active:scale-95 cursor-pointer"
            >
              <span>Open Phone Settings</span>
              <ExternalLink className="w-3 h-3 stroke-[2.5]" />
            </button>
          </div>
          <p className={`text-[10px] font-sans leading-relaxed ${isLight ? 'text-slate-700' : 'text-slate-300'}`}>
            On Android 12+, if GPS is inaccurate or shows the wrong town, tap <strong className={isLight ? 'text-slate-900' : 'text-white'}>Open Phone Settings</strong> above, tap <strong className={isLight ? 'text-slate-900' : 'text-white'}>Permissions → Location</strong>, and make sure <strong className={isLight ? 'text-cyan-800' : 'text-cyan-300'}>"Use precise location"</strong> is turned <strong className={isLight ? 'text-emerald-700' : 'text-emerald-400'}>ON</strong>.
          </p>
        </div>

        {/* ─────────────────────────────────────────────────────────────
            BACKGROUND TRACKING PREFERENCE SELECTOR
        ───────────────────────────────────────────────────────────── */}
        <div className={`pt-1 border-t space-y-2 ${isLight ? 'border-slate-200' : 'border-slate-800'}`}>
          <label className={`text-[11px] font-bold uppercase tracking-wider block ${isLight ? 'text-slate-700' : 'text-slate-300'}`}>
            Background Tracking Behavior:
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {/* Option A: Keep Running in Background */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic(20);
                setBackgroundMode('keep_running');
              }}
              className={`p-3 rounded-2xl border cursor-pointer transition-all flex flex-col justify-between space-y-1.5 text-left ${backgroundMode === 'keep_running'
                ? (isLight ? 'bg-cyan-50 border-cyan-500 shadow-sm ring-1 ring-cyan-400/40' : 'bg-cyan-500/15 border-cyan-400 shadow-md ring-1 ring-cyan-400/40')
                : (isLight ? 'bg-slate-50 border-slate-200 opacity-85 hover:opacity-100' : 'bg-[#121922] border-slate-800 opacity-70 hover:opacity-100')
                }`}
            >
              <div className="flex items-center justify-between w-full">
                <span className={`font-bold text-xs flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  <span>Keep Running</span>
                </span>
                <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider border ${isLight ? 'bg-cyan-100 text-cyan-800 border-cyan-300' : 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                  }`}>
                  Recommended
                </span>
              </div>
              <p className={`text-[10px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-slate-300'}`}>
                Satellite GPS stays active in pocket/tank bag or while switching to Google Maps.
              </p>
            </button>

            {/* Option B: Stop on Exit / Minimize */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic(20);
                setBackgroundMode('stop_on_exit');
              }}
              className={`p-3 rounded-2xl border cursor-pointer transition-all flex flex-col justify-between space-y-1.5 text-left ${backgroundMode === 'stop_on_exit'
                ? (isLight ? 'bg-amber-50 border-amber-500 shadow-sm ring-1 ring-amber-400/40' : 'bg-amber-500/15 border-amber-400 shadow-md ring-1 ring-amber-400/40')
                : (isLight ? 'bg-slate-50 border-slate-200 opacity-85 hover:opacity-100' : 'bg-[#121922] border-slate-800 opacity-70 hover:opacity-100')
                }`}
            >
              <div className="flex items-center justify-between w-full">
                <span className={`font-bold text-xs flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                  <span>Stop on Exit</span>
                </span>
                <span className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider border ${isLight ? 'bg-slate-200 text-slate-700 border-slate-300' : 'bg-slate-800 text-slate-300 border-slate-700'
                  }`}>
                  Privacy Saver
                </span>
              </div>
              <p className={`text-[10px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-slate-300'}`}>
                Stops GPS hardware immediately when you minimize or close ThrottleLog. Zero background battery usage.
              </p>
            </button>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="pt-2 flex items-center gap-2 font-mono">
          <button
            type="button"
            onClick={handleSkip}
            className={`py-2.5 px-4 rounded-xl border font-bold text-xs cursor-pointer transition-colors ${isLight ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700' : 'border-slate-700 hover:bg-slate-800 text-slate-300'
              }`}
          >
            Later
          </button>
          <button
            type="button"
            disabled={isRequesting}
            onClick={handleGrantPermissions}
            className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-cyan-500 to-emerald-500 hover:from-cyan-400 hover:to-emerald-400 text-slate-950 font-black text-xs flex items-center justify-center gap-2 shadow-lg shadow-cyan-950/50 cursor-pointer transition-all active:scale-95 disabled:opacity-50"
          >
            <span>{isRequesting ? 'Requesting Access...' : 'Allow Permissions & Save'}</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
