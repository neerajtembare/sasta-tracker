import { writeMigratedStorageKey } from '../shared/units';

export type SpeedVolumeMode = 'off' | 'low' | 'high';

const KEY_SPEED_VOLUME_MODE = 'throttlelog_speed_volume_mode';
const KEY_SHOW_OVER_LOCKSCREEN = 'throttlelog_show_over_lockscreen';
const KEY_NIGHT_DIMMER = 'throttlelog_night_dimmer';
const KEY_HARDWARE_AUTO_TRIGGER = 'throttlelog_hardware_auto_trigger';

export const SPEED_VOLUME_HYSTERESIS_KMH = 5;

const MODE_CONFIG: Record<SpeedVolumeMode, { kmhPerStep: number; maxSteps: number }> = {
  off: { kmhPerStep: 0, maxSteps: 0 },
  low: { kmhPerStep: 30, maxSteps: 3 },
  high: { kmhPerStep: 20, maxSteps: 5 },
};

/**
 * Computes desired speed-adaptive media volume offset steps above the rider's baseline,
 * using 5 km/h hysteresis so steady cruising at a threshold never pumps volume up and down.
 */
export function computeTargetSpeedVolumeSteps(
  mode: SpeedVolumeMode,
  speedKmh: number,
  currentSteps: number
): number {
  if (mode === 'off' || !Number.isFinite(speedKmh) || speedKmh <= 0) {
    return 0;
  }
  const cfg = MODE_CONFIG[mode];
  if (!cfg || cfg.kmhPerStep <= 0 || cfg.maxSteps <= 0) {
    return 0;
  }

  const up = Math.floor(speedKmh / cfg.kmhPerStep);
  const down = Math.floor((speedKmh + SPEED_VOLUME_HYSTERESIS_KMH) / cfg.kmhPerStep);

  let target = currentSteps;
  if (up > currentSteps) {
    target = up;
  } else if (down < currentSteps) {
    target = down;
  }

  return Math.max(0, Math.min(cfg.maxSteps, target));
}

export function getSpeedVolumeMode(): SpeedVolumeMode {
  if (typeof localStorage === 'undefined') return 'off';
  try {
    const val = localStorage.getItem(KEY_SPEED_VOLUME_MODE);
    return val === 'low' || val === 'high' ? val : 'off';
  } catch {
    return 'off';
  }
}

function notifyVaultOfPrefChange(): void {
  if (typeof window !== 'undefined') {
    import('../features/garage/persistentVault')
      .then(m => m.schedulePersistentVaultSync())
      .catch(() => {});
  }
}

export function setSpeedVolumeMode(mode: SpeedVolumeMode): void {
  writeMigratedStorageKey({ key: KEY_SPEED_VOLUME_MODE, value: mode });
  notifyVaultOfPrefChange();
}

export function getShowOverLockScreenPref(): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    return localStorage.getItem(KEY_SHOW_OVER_LOCKSCREEN) === 'true';
  } catch {
    return false;
  }
}

export function setShowOverLockScreenPref(enabled: boolean): void {
  writeMigratedStorageKey({ key: KEY_SHOW_OVER_LOCKSCREEN, value: String(enabled) });
  notifyVaultOfPrefChange();
}

export function getNightDimmerPref(): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    return localStorage.getItem(KEY_NIGHT_DIMMER) === 'true';
  } catch {
    return false;
  }
}

export function setNightDimmerPref(enabled: boolean): void {
  writeMigratedStorageKey({ key: KEY_NIGHT_DIMMER, value: String(enabled) });
  notifyVaultOfPrefChange();
}

export function getHardwareAutoTriggerPref(): boolean {
  if (typeof localStorage === 'undefined') return true;
  try {
    return localStorage.getItem(KEY_HARDWARE_AUTO_TRIGGER) !== 'false';
  } catch {
    return true;
  }
}

export function setHardwareAutoTriggerPref(enabled: boolean): void {
  writeMigratedStorageKey({ key: KEY_HARDWARE_AUTO_TRIGGER, value: String(enabled) });
  notifyVaultOfPrefChange();
}
