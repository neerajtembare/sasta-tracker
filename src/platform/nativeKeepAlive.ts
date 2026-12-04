import { registerPlugin, Capacitor } from '@capacitor/core';

export interface NativeLocationData {
  latitude: number;
  longitude: number;
  speed: number | null;
  speedKmh: number;
  altitude: number | null;
  bearing: number | null;
  accuracy: number;
  time: number;
  totalDistanceMeters: number;
}

export interface NativeCrashData {
  peakG: number;
  preImpactSpeedKmh: number;
  timestamp: number;
}

export interface NativeNetworkState {
  connected: boolean;
  validated: boolean;
  transport: 'wifi' | 'cellular' | 'ethernet' | 'other' | 'none';
}

export interface NativeHardwareTriggerEvent {
  kind: 'power' | 'bluetooth';
  connected: boolean;
  label?: string;
}

export type NativeAutomationAction =
  | 'com.throttlelog.app.ACTION_START_RIDE'
  | 'com.throttlelog.app.ACTION_STOP_RIDE'
  | 'com.throttlelog.app.ACTION_PTT_TRIGGER'
  | 'com.throttlelog.app.ACTION_SOS_CANCEL';

interface ThrottleLogNativePlugin {
  startKeepAlive(options?: { resetOdometer?: boolean; crashDetectionEnabled?: boolean }): Promise<void>;
  stopKeepAlive(): Promise<void>;
  setCrashDetectionEnabled(options: { enabled: boolean }): Promise<void>;
  setKeepScreenOn(options: { enabled: boolean }): Promise<void>;
  isBatteryOptimizationIgnored(): Promise<{ isIgnored: boolean }>;
  requestBatteryOptimizationExemption(): Promise<void>;
  speak(options: { text: string; rate?: number; pitch?: number; queue?: 'flush' | 'add' }): Promise<{ utteranceId?: string }>;
  stopSpeaking(): Promise<void>;
  requestAudioFocus(): Promise<void>;
  abandonAudioFocus(): Promise<void>;
  requestMicrophonePermission(): Promise<{ granted: boolean }>;
  checkLocationPermission(): Promise<{ fine: boolean; coarse: boolean; granted: boolean }>;
  requestLocationPermission(): Promise<{ granted: boolean }>;
  openAppSettings(): Promise<void>;
  openLocationSettings(): Promise<void>;
  getLastSharedText(): Promise<{ text: string | null }>;
  clearLastSharedText(): Promise<void>;
  unshortenUrl(options: { url: string }): Promise<{ resolvedUrl: string }>;
  saveLocalVault(options: { payload: string }): Promise<{ saved: boolean }>;
  loadLocalVault(): Promise<{ payload: string | null; source: 'internal' | 'documents' | 'none' }>;
  pickLocalVaultBackup(): Promise<{ payload: string | null; cancelled: boolean }>;
  getNetworkState(): Promise<NativeNetworkState>;
  setShowWhenLocked(options: { enabled: boolean }): Promise<void>;
  adjustMediaVolumeStep(options: { raise: boolean; steps?: number }): Promise<{ applied: boolean; deltaApplied?: number; currentVolume?: number; maxVolume?: number }>;
  getPendingAutomationAction(): Promise<{ action: string | null }>;
  addListener(
    eventName:
      | 'onNativeLocation'
      | 'onNativeCrashDetected'
      | 'onSharedTextReceived'
      | 'onTtsDone'
      | 'onNetworkStateChanged'
      | 'onHardwareTrigger'
      | 'onAutomationCommand',
    listenerFunc: (data: any) => void
  ): Promise<any>;
}

let webWakeLockSentinel: any = null;
let nativeKeepOnActive = false;
let webVisibilityBound = false;
const activeWakeLockSources = new Set<string>();
const wakeLockListeners = new Set<(active: boolean) => void>();

function notifyWakeLockListeners(active: boolean) {
  wakeLockListeners.forEach(fn => {
    try {
      fn(active);
    } catch {}
  });
}

function detachWebWakeLockReleaseListener() {
  if (webWakeLockSentinel && (webWakeLockSentinel as any).__tlReleaseHandler) {
    try {
      webWakeLockSentinel.removeEventListener('release', (webWakeLockSentinel as any).__tlReleaseHandler);
    } catch {}
    delete (webWakeLockSentinel as any).__tlReleaseHandler;
  }
}

async function syncScreenWakeLock(): Promise<boolean> {
  const shouldKeepOn = activeWakeLockSources.size > 0;

  if (Capacitor.isNativePlatform()) {
    if (nativeKeepOnActive !== shouldKeepOn) {
      nativeKeepOnActive = shouldKeepOn;
      try {
        await NativeBridge.setKeepScreenOn({ enabled: shouldKeepOn });
      } catch (e) {
        console.warn('Set keep screen on warning:', e);
      }
    }
    notifyWakeLockListeners(shouldKeepOn);
    return shouldKeepOn;
  }

  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) {
    notifyWakeLockListeners(false);
    return false;
  }

  if (shouldKeepOn) {
    if (!webWakeLockSentinel || webWakeLockSentinel.released) {
      try {
        const sentinel = await (navigator as any).wakeLock.request('screen');
        // Handle lease being released while wakeLock.request was still resolving
        if (activeWakeLockSources.size === 0) {
          try {
            await sentinel.release();
          } catch {}
          notifyWakeLockListeners(false);
          return false;
        }
        detachWebWakeLockReleaseListener();
        const onRelease = () => {
          if (webWakeLockSentinel === sentinel) {
            webWakeLockSentinel = null;
          }
          notifyWakeLockListeners(false);
        };
        (sentinel as any).__tlReleaseHandler = onRelease;
        sentinel.addEventListener('release', onRelease);
        webWakeLockSentinel = sentinel;
      } catch {
        notifyWakeLockListeners(false);
        return false;
      }
    }
    notifyWakeLockListeners(true);
    return true;
  }

  if (webWakeLockSentinel) {
    const sentinel = webWakeLockSentinel;
    webWakeLockSentinel = null;
    detachWebWakeLockReleaseListener();
    try {
      await sentinel.release();
    } catch {}
  }
  notifyWakeLockListeners(false);
  return false;
}

function ensureWebVisibilityListener() {
  if (webVisibilityBound || typeof document === 'undefined' || Capacitor.isNativePlatform()) return;
  webVisibilityBound = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && activeWakeLockSources.size > 0) {
      syncScreenWakeLock().catch(() => {});
    }
  });
}

/**
 * Acquires a leased screen WakeLock for a specific source ID (e.g. 'gps-recording', 'crew-map').
 * Screen stays awake as long as at least one lease remains active.
 */
export async function acquireScreenWakeLock(sourceId: string): Promise<boolean> {
  ensureWebVisibilityListener();
  activeWakeLockSources.add(sourceId);
  return await syncScreenWakeLock();
}

/**
 * Releases the screen WakeLock lease for `sourceId`; only turns off when all leases are released.
 */
export async function releaseScreenWakeLock(sourceId: string): Promise<void> {
  activeWakeLockSources.delete(sourceId);
  await syncScreenWakeLock();
}

export function isScreenWakeLockActive(): boolean {
  if (Capacitor.isNativePlatform()) return nativeKeepOnActive;
  return Boolean(webWakeLockSentinel && !webWakeLockSentinel.released);
}

export function subscribeWakeLockStatus(listener: (active: boolean) => void): () => void {
  wakeLockListeners.add(listener);
  listener(isScreenWakeLockActive());
  return () => {
    wakeLockListeners.delete(listener);
  };
}

const NativeBridge = registerPlugin<ThrottleLogNativePlugin>('ThrottleLogNative', {
  web: {
    startKeepAlive: async () => {},
    stopKeepAlive: async () => {},
    setCrashDetectionEnabled: async () => {},
    setKeepScreenOn: async (options: { enabled: boolean }) => {
      if (options.enabled) {
        await acquireScreenWakeLock('native-bridge');
      } else {
        await releaseScreenWakeLock('native-bridge');
      }
    },
    isBatteryOptimizationIgnored: async () => ({ isIgnored: true }),
    requestBatteryOptimizationExemption: async () => {},
    speak: async () => ({ utteranceId: '' }),
    stopSpeaking: async () => {},
    requestAudioFocus: async () => {},
    abandonAudioFocus: async () => {},
    requestMicrophonePermission: async () => ({ granted: true }),
    checkLocationPermission: async () => ({ fine: true, coarse: true, granted: true }),
    requestLocationPermission: async () => ({ granted: true }),
    openAppSettings: async () => {},
    openLocationSettings: async () => {},
    getLastSharedText: async () => ({ text: null }),
    clearLastSharedText: async () => {},
    unshortenUrl: async (options: { url: string }) => ({ resolvedUrl: options.url }),
    addListener: async () => ({ remove: () => {} }),
  },
});

export async function getNativeLastSharedText(): Promise<string | null> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await NativeBridge.getLastSharedText();
      return res.text || null;
    } catch {
      return null;
    }
  }
  return null;
}

export async function clearNativeLastSharedText(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      await NativeBridge.clearLastSharedText();
    } catch {}
  }
}

export async function addNativeSharedTextListener(
  callback: (text: string) => void
): Promise<(() => void) | null> {
  if (Capacitor.isNativePlatform()) {
    try {
      const handle = await NativeBridge.addListener('onSharedTextReceived', (data: { text?: string }) => {
        if (data?.text && data.text.trim()) {
          callback(data.text.trim());
        }
      });
      return () => {
        if (handle && typeof handle.remove === 'function') {
          handle.remove();
        }
      };
    } catch {
      return null;
    }
  }
  return null;
}

function isShortGoogleMapsUrl(u: string): boolean {
  return /(maps\.app\.goo\.gl|goo\.gl\/maps|g\.co\/|share\.google)/i.test(u);
}

async function resolveViaVercelApi(url: string): Promise<string> {
  const encoded = encodeURIComponent(url);
  const endpoints: string[] = [];
  if (Capacitor.isNativePlatform()) {
    endpoints.push(`https://throttlelog.vercel.app/api/unshorten?url=${encoded}`);
  } else if (typeof window !== 'undefined' && window.location?.origin?.includes('vercel.app')) {
    endpoints.push(`/api/unshorten?url=${encoded}`);
  } else {
    endpoints.push(`/api/unshorten?url=${encoded}`, `https://throttlelog.vercel.app/api/unshorten?url=${encoded}`);
  }

  for (const endpoint of endpoints) {
    try {
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 6500);
      const resp = await fetch(endpoint, { signal: controller.signal });
      clearTimeout(t);
      if (resp.ok) {
        const ct = resp.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
          const data = await resp.json();
          if (data?.resolvedUrl && data.resolvedUrl !== url) {
            return data.resolvedUrl;
          }
        }
      }
    } catch {
      // Try next fallback endpoint
    }
  }
  return url;
}

export async function nativeUnshortenUrl(url: string): Promise<string> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await NativeBridge.unshortenUrl({ url });
      if (res?.resolvedUrl && !isShortGoogleMapsUrl(res.resolvedUrl)) {
        return res.resolvedUrl;
      }
      // Fallback to Vercel serverless unshortener if Android HttpURLConnection got stuck on a short link
      if (res?.resolvedUrl) {
        const viaApi = await resolveViaVercelApi(res.resolvedUrl);
        return viaApi || res.resolvedUrl;
      }
    } catch {
      // Fall through to Vercel unshortener API
    }
  }
  return await resolveViaVercelApi(url);
}

export async function startNativeRadarKeepAlive(pocketMode: boolean = false, resetOdometer: boolean = false) {
  let crashDetectionEnabled = true;
  try {
    const saved = localStorage.getItem('throttlelog_crash_detection_v1') ?? localStorage.getItem('sasta_crash_detection_v1');
    crashDetectionEnabled = saved !== 'false';
  } catch {}

  if (Capacitor.isNativePlatform()) {
    try {
      await NativeBridge.startKeepAlive({ resetOdometer, crashDetectionEnabled });
    } catch (e) {
      console.warn('Native keep-alive start warning:', e);
    }
  }
  if (!pocketMode) {
    await acquireScreenWakeLock('native-radar');
  } else {
    await releaseScreenWakeLock('native-radar');
  }
}

export async function setNativeCrashDetectionEnabled(enabled: boolean): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      await NativeBridge.setCrashDetectionEnabled({ enabled });
    } catch (e) {
      console.warn('Native crash toggle sync warning:', e);
    }
  }
}

export async function setNativeScreenKeepOn(enabled: boolean) {
  if (enabled) {
    await acquireScreenWakeLock('manual-keep-on');
  } else {
    activeWakeLockSources.delete('manual-keep-on');
    activeWakeLockSources.delete('native-radar');
    await syncScreenWakeLock();
  }
}

export async function stopNativeRadarKeepAlive() {
  if (Capacitor.isNativePlatform()) {
    try {
      await NativeBridge.stopKeepAlive();
    } catch (e) {
      console.warn('Native keep-alive stop warning:', e);
    }
  }
  await releaseScreenWakeLock('native-radar');
}

export async function checkBatteryOptimizationStatus(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await NativeBridge.isBatteryOptimizationIgnored();
      return !!res.isIgnored;
    } catch {
      return true;
    }
  }
  return true;
}

export async function requestBatteryOptimizationExemption(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      await NativeBridge.requestBatteryOptimizationExemption();
    } catch (e) {
      console.warn('Battery exemption request warning:', e);
    }
  }
}

export async function addNativeLocationListener(
  callback: (data: NativeLocationData) => void
): Promise<(() => void) | null> {
  if (Capacitor.isNativePlatform()) {
    try {
      const handle = await NativeBridge.addListener('onNativeLocation', callback);
      return () => {
        if (handle && typeof handle.remove === 'function') {
          handle.remove();
        }
      };
    } catch (e) {
      console.warn('Could not register native location listener:', e);
      return null;
    }
  }
  return null;
}

export async function addNativeCrashListener(
  callback: (data: NativeCrashData) => void
): Promise<(() => void) | null> {
  if (Capacitor.isNativePlatform()) {
    try {
      const handle = await NativeBridge.addListener('onNativeCrashDetected', callback);
      return () => {
        if (handle && typeof handle.remove === 'function') {
          handle.remove();
        }
      };
    } catch (e) {
      console.warn('Could not register native crash listener:', e);
      return null;
    }
  }
  return null;
}

interface PendingTtsCallback {
  done: () => void;
  cancel: () => void;
}

const pendingTtsCallbacks = new Map<string, PendingTtsCallback>();
let ttsListenerRegistered = false;

async function ensureNativeTtsListener(): Promise<void> {
  if (ttsListenerRegistered || !Capacitor.isNativePlatform()) return;
  ttsListenerRegistered = true;
  try {
    await NativeBridge.addListener('onTtsDone', (data: { utteranceId?: string }) => {
      const id = data?.utteranceId;
      if (id && pendingTtsCallbacks.has(id)) {
        const entry = pendingTtsCallbacks.get(id)!;
        pendingTtsCallbacks.delete(id);
        entry.done();
      }
    });
  } catch {
    ttsListenerRegistered = false;
  }
}

export async function nativeSpeak(
  text: string, 
  rate: number = 1.05, 
  pitch: number = 1.0,
  queue: 'flush' | 'add' = 'flush',
  onEnd?: () => void
): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      if (onEnd) {
        await ensureNativeTtsListener();
      }
      const res = await NativeBridge.speak({ text, rate, pitch, queue });
      const utteranceId = res?.utteranceId;
      if (onEnd) {
        if (utteranceId) {
          let finished = false;
          const finish = () => {
            if (!finished) {
              finished = true;
              clearTimeout(safetyTimer);
              pendingTtsCallbacks.delete(utteranceId);
              onEnd();
            }
          };
          const safetyTimer = setTimeout(finish, 15000);

          pendingTtsCallbacks.set(utteranceId, {
            done: finish,
            cancel: () => {
              if (!finished) {
                finished = true;
                clearTimeout(safetyTimer);
                pendingTtsCallbacks.delete(utteranceId);
              }
            },
          });
        } else {
          onEnd();
        }
      }
    } catch (e) {
      console.warn('Native TTS speak warning:', e);
      onEnd?.();
    }
  }
}

export async function nativeStopSpeaking(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      const pending = Array.from(pendingTtsCallbacks.values());
      pendingTtsCallbacks.clear();
      for (const entry of pending) {
        entry.cancel();
      }
      await NativeBridge.stopSpeaking();
    } catch (e) {
      console.warn('Native TTS stop warning:', e);
    }
  }
}

export async function requestNativeMicrophonePermission(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await NativeBridge.requestMicrophonePermission();
      return !!res.granted;
    } catch (e) {
      return false;
    }
  }
  return true;
}

export async function nativeRequestAudioFocus(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      await NativeBridge.requestAudioFocus();
    } catch (e) {
      console.warn('Native request audio focus warning:', e);
    }
  }
}

export async function nativeAbandonAudioFocus(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      await NativeBridge.abandonAudioFocus();
    } catch (e) {
      console.warn('Native abandon audio focus warning:', e);
    }
  }
}

export async function checkNativeLocationPermission(): Promise<{ fine: boolean; coarse: boolean; granted: boolean }> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await NativeBridge.checkLocationPermission();
      return {
        fine: !!res.fine,
        coarse: !!res.coarse,
        granted: !!res.granted,
      };
    } catch {
      return { fine: false, coarse: false, granted: false };
    }
  }
  return { fine: true, coarse: true, granted: true };
}

export async function requestNativeLocationPermission(): Promise<boolean> {
  if (Capacitor.isNativePlatform()) {
    try {
      const res = await NativeBridge.requestLocationPermission();
      return !!res.granted;
    } catch {
      return false;
    }
  }
  return true;
}

export async function openNativeAppSettings(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      await NativeBridge.openAppSettings();
    } catch (e) {
      console.warn('Open app settings error:', e);
    }
  }
}

export async function openNativeLocationSettings(): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    try {
      await NativeBridge.openLocationSettings();
    } catch (e) {
      console.warn('Open location settings error:', e);
    }
  }
}

export async function saveNativeLocalVault(payload: string): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    const res = await NativeBridge.saveLocalVault({ payload });
    return !!res?.saved;
  } catch (e) {
    console.warn('Native local vault save warning:', e);
    return false;
  }
}

export async function loadNativeLocalVault(): Promise<{ payload: string | null; source: 'internal' | 'documents' | 'none' }> {
  if (!Capacitor.isNativePlatform()) return { payload: null, source: 'none' };
  try {
    const res = await NativeBridge.loadLocalVault();
    return {
      payload: typeof res?.payload === 'string' && res.payload.length > 0 ? res.payload : null,
      source: res?.source === 'internal' || res?.source === 'documents' ? res.source : 'none',
    };
  } catch (e) {
    console.warn('Native local vault load warning:', e);
    return { payload: null, source: 'none' };
  }
}

export async function pickNativeLocalVaultBackup(): Promise<{ payload: string | null; cancelled: boolean }> {
  if (!Capacitor.isNativePlatform()) return { payload: null, cancelled: true };
  const res = await NativeBridge.pickLocalVaultBackup();
  return {
    payload: typeof res?.payload === 'string' && res.payload.length > 0 ? res.payload : null,
    cancelled: !!res?.cancelled,
  };
}

export async function getNativeNetworkState(): Promise<NativeNetworkState> {
  if (!Capacitor.isNativePlatform()) {
    const online = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
    return { connected: online, validated: online, transport: online ? 'other' : 'none' };
  }
  try {
    return await NativeBridge.getNetworkState();
  } catch {
    const online = typeof navigator !== 'undefined' ? navigator.onLine !== false : true;
    return { connected: online, validated: online, transport: online ? 'other' : 'none' };
  }
}

export async function addNativeNetworkListener(
  callback: (state: NativeNetworkState) => void
): Promise<() => void> {
  if (!Capacitor.isNativePlatform()) {
    return () => {};
  }
  try {
    const handle = await NativeBridge.addListener('onNetworkStateChanged', (data: NativeNetworkState) => {
      if (data) callback(data);
    });
    return () => {
      try {
        handle.remove();
      } catch {}
    };
  } catch {
    return () => {};
  }
}

export async function setNativeShowWhenLocked(enabled: boolean): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await NativeBridge.setShowWhenLocked({ enabled });
  } catch (e) {
    console.warn('setShowWhenLocked warning:', e);
  }
}

export async function adjustNativeMediaVolumeStep(raise: boolean, steps: number = 1): Promise<number> {
  if (!Capacitor.isNativePlatform()) return 0;
  try {
    const safeSteps = Math.max(1, Math.min(10, Math.round(steps)));
    const res = await NativeBridge.adjustMediaVolumeStep({ raise, steps: safeSteps });
    if (typeof res?.deltaApplied === 'number') return res.deltaApplied;
    return res?.applied ? 1 : 0;
  } catch {
    return 0;
  }
}

export async function getPendingNativeAutomationAction(): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const res = await NativeBridge.getPendingAutomationAction();
    return typeof res?.action === 'string' && res.action ? res.action : null;
  } catch {
    return null;
  }
}

export async function addNativeHardwareTriggerListener(
  callback: (event: NativeHardwareTriggerEvent) => void
): Promise<() => void> {
  if (!Capacitor.isNativePlatform()) return () => {};
  try {
    const handle = await NativeBridge.addListener('onHardwareTrigger', (data: NativeHardwareTriggerEvent) => {
      if (data) callback(data);
    });
    return () => {
      try { handle.remove(); } catch {}
    };
  } catch {
    return () => {};
  }
}

export async function addNativeAutomationListener(
  callback: (action: string) => void
): Promise<() => void> {
  if (!Capacitor.isNativePlatform()) return () => {};
  try {
    const handle = await NativeBridge.addListener('onAutomationCommand', (data: { action?: string }) => {
      if (data?.action) callback(data.action);
    });
    return () => {
      try { handle.remove(); } catch {}
    };
  } catch {
    return () => {};
  }
}

