import {
  getGarageRides,
  importGarageBackup,
  initIndexedDB,
  SavedRide,
} from './storage';
import {
  getBackgroundTrackingMode,
  getRiderProfile,
  getStopIntentEnabled,
  getVoiceCalloutsEnabled,
  hasCompletedPermissionsSetup,
  markPermissionsSetupCompleted,
  RiderProfileData,
  saveRiderProfile,
  setBackgroundTrackingMode,
  setStopIntentEnabledPref,
  setVoiceCalloutsEnabledPref,
} from './riderProfile';
import {
  loadNativeLocalVault,
  pickNativeLocalVaultBackup,
  saveNativeLocalVault,
} from '../../platform/nativeKeepAlive';
import {
  SpeedVolumeMode,
  getSpeedVolumeMode,
  setSpeedVolumeMode,
  getShowOverLockScreenPref,
  setShowOverLockScreenPref,
  getNightDimmerPref,
  setNightDimmerPref,
  getHardwareAutoTriggerPref,
  setHardwareAutoTriggerPref,
} from '../../platform/speedVolume';
import { readMigratedStorageKey, writeMigratedStorageKey } from '../../shared/units';

export interface PersistentVaultSnapshot {
  version: number;
  updatedAt: number;
  rides: SavedRide[];
  profile: RiderProfileData;
  preferences: {
    theme?: 'dark' | 'light';
    voiceCallouts?: boolean;
    stopIntent?: boolean;
    backgroundMode?: 'keep_running' | 'stop_on_exit';
    permissionsSetupCompleted?: boolean;
    nameOnboarded?: boolean;
    speedVolumeMode?: SpeedVolumeMode;
    showOverLockScreen?: boolean;
    nightDimmer?: boolean;
    hardwareAutoTrigger?: boolean;
  };
}

let vaultSyncTimer: ReturnType<typeof setTimeout> | null = null;
let bootRestoreDone = false;
let isApplyingRestore = false;

export function buildPersistentVaultPayload(): string {
  const rides = getGarageRides();
  const profile = getRiderProfile();
  const themeRaw = readMigratedStorageKey('throttlelog_theme', 'sasta_theme');
  const snapshot: PersistentVaultSnapshot = {
    version: 1,
    updatedAt: Date.now(),
    rides,
    profile,
    preferences: {
      theme: themeRaw === 'light' || themeRaw === 'dark' ? themeRaw : 'dark',
      voiceCallouts: getVoiceCalloutsEnabled(),
      stopIntent: getStopIntentEnabled(),
      backgroundMode: getBackgroundTrackingMode(),
      permissionsSetupCompleted: hasCompletedPermissionsSetup(),
      nameOnboarded:
        readMigratedStorageKey('throttlelog_name_onboarded', 'sasta_name_onboarded') === 'true',
      speedVolumeMode: getSpeedVolumeMode(),
      showOverLockScreen: getShowOverLockScreenPref(),
      nightDimmer: getNightDimmerPref(),
      hardwareAutoTrigger: getHardwareAutoTriggerPref(),
    },
  };
  return JSON.stringify(snapshot);
}

/**
 * Restores Garage rides, rider profile, and preferences from a vault JSON string.
 * Non-destructive by default: merges backup rides with existing local rides and only fills
 * default/unset profile settings unless `forceProfileOverwrite` is true.
 */
export function restoreVaultPayload(
  rawJson: string,
  options: { forceProfileOverwrite?: boolean } = {}
): { restoredRides: number; restoredProfile: boolean } {
  let parsed: any;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { restoredRides: 0, restoredProfile: false };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { restoredRides: 0, restoredProfile: false };
  }

  isApplyingRestore = true;
  try {
    let restoredRides = 0;
    const incomingRides = Array.isArray(parsed.rides) ? parsed.rides : [];
    if (incomingRides.length > 0) {
      const existingIds = new Set(getGarageRides().map(r => r.id));
      const missingOrNew = incomingRides.filter((r: any) => r?.id && r?.name && r?.gpxContent && !existingIds.has(r.id));
      if (missingOrNew.length > 0) {
        try {
          importGarageBackup(missingOrNew);
          restoredRides = missingOrNew.length;
        } catch {
          restoredRides = 0;
        }
      }
    }

    let restoredProfile = false;
    const currentProfile = getRiderProfile();
    const isFreshProfile =
      (!currentProfile.callsign || currentProfile.callsign === 'Rider' || currentProfile.callsign === 'Solo Rider') &&
      (!currentProfile.bikeModel || currentProfile.bikeModel === 'Motorcycle');

    if (parsed.profile && typeof parsed.profile === 'object' && (options.forceProfileOverwrite || isFreshProfile)) {
      const p = parsed.profile as Partial<RiderProfileData>;
      const validStartup =
        p.defaultStartupScreen === 'dashboard' || p.defaultStartupScreen === 'cockpit' || p.defaultStartupScreen === 'map'
          ? p.defaultStartupScreen
          : currentProfile.defaultStartupScreen;
      const validMount =
        p.defaultMountMode === 'handlebar' || p.defaultMountMode === 'pocket'
          ? p.defaultMountMode
          : currentProfile.defaultMountMode;
      const validOrient =
        p.mountOrientation === 'auto' || p.mountOrientation === 'portrait' || p.mountOrientation === 'landscape'
          ? p.mountOrientation
          : currentProfile.mountOrientation;
      const validLayer =
        p.defaultMapLayer === 'dark' || p.defaultMapLayer === 'streets' || p.defaultMapLayer === 'satellite' || p.defaultMapLayer === 'sunlight'
          ? p.defaultMapLayer
          : currentProfile.defaultMapLayer;
      const validMapOrient =
        p.defaultMapOrientation === 'course' || p.defaultMapOrientation === 'north'
          ? p.defaultMapOrientation
          : currentProfile.defaultMapOrientation;
      saveRiderProfile({
        callsign: typeof p.callsign === 'string' && p.callsign.trim() ? p.callsign.trim() : currentProfile.callsign,
        bikeModel: typeof p.bikeModel === 'string' && p.bikeModel.trim() ? p.bikeModel.trim() : currentProfile.bikeModel,
        color: typeof p.color === 'string' && p.color.trim() ? p.color.trim() : currentProfile.color,
        initialOdoKm: typeof p.initialOdoKm === 'number' && Number.isFinite(p.initialOdoKm) ? p.initialOdoKm : currentProfile.initialOdoKm,
        defaultStartupScreen: validStartup,
        defaultMountMode: validMount,
        mountOrientation: validOrient,
        defaultMapLayer: validLayer,
        defaultMapOrientation: validMapOrient,
        fuelMileageKmpl: typeof p.fuelMileageKmpl === 'number' && Number.isFinite(p.fuelMileageKmpl) ? p.fuelMileageKmpl : currentProfile.fuelMileageKmpl,
        fuelPricePerLiter: typeof p.fuelPricePerLiter === 'number' && Number.isFinite(p.fuelPricePerLiter) ? p.fuelPricePerLiter : currentProfile.fuelPricePerLiter,
        currencySymbol: typeof p.currencySymbol === 'string' ? p.currencySymbol : currentProfile.currencySymbol,
      });
      restoredProfile = true;
    }

    if (parsed.preferences && typeof parsed.preferences === 'object' && (options.forceProfileOverwrite || isFreshProfile)) {
      const prefs = parsed.preferences;
      if (prefs.theme === 'light' || prefs.theme === 'dark') {
        writeMigratedStorageKey({ key: 'throttlelog_theme', value: prefs.theme, legacyKey: 'sasta_theme' });
      }
      if (typeof prefs.voiceCallouts === 'boolean') {
        setVoiceCalloutsEnabledPref(prefs.voiceCallouts);
      }
      if (typeof prefs.stopIntent === 'boolean') {
        setStopIntentEnabledPref(prefs.stopIntent);
      }
      if (prefs.backgroundMode === 'keep_running' || prefs.backgroundMode === 'stop_on_exit') {
        setBackgroundTrackingMode(prefs.backgroundMode);
      }
      if (prefs.permissionsSetupCompleted) {
        markPermissionsSetupCompleted();
      }
      if (prefs.nameOnboarded || (parsed.profile?.callsign && parsed.profile.callsign !== 'Rider')) {
        writeMigratedStorageKey({ key: 'throttlelog_name_onboarded', value: 'true', legacyKey: 'sasta_name_onboarded' });
      }
      if (prefs.speedVolumeMode === 'off' || prefs.speedVolumeMode === 'low' || prefs.speedVolumeMode === 'high') {
        setSpeedVolumeMode(prefs.speedVolumeMode);
      }
      if (typeof prefs.showOverLockScreen === 'boolean') {
        setShowOverLockScreenPref(prefs.showOverLockScreen);
      }
      if (typeof prefs.nightDimmer === 'boolean') {
        setNightDimmerPref(prefs.nightDimmer);
      }
      if (typeof prefs.hardwareAutoTrigger === 'boolean') {
        setHardwareAutoTriggerPref(prefs.hardwareAutoTrigger);
      }
    }

    return { restoredRides, restoredProfile };
  } finally {
    isApplyingRestore = false;
  }
}

export function schedulePersistentVaultSync(): void {
  if (typeof window === 'undefined' || isApplyingRestore) return;
  if (vaultSyncTimer) clearTimeout(vaultSyncTimer);
  vaultSyncTimer = setTimeout(() => {
    vaultSyncTimer = null;
    try {
      const payload = buildPersistentVaultPayload();
      saveNativeLocalVault(payload).catch(() => {});
    } catch {}
  }, 550);
}

export async function restorePersistentVaultOnBoot(): Promise<{
  restoredRides: number;
  restoredProfile: boolean;
  source: 'internal' | 'documents' | 'none';
}> {
  if (bootRestoreDone) {
    return { restoredRides: 0, restoredProfile: false, source: 'none' };
  }
  bootRestoreDone = true;

  await initIndexedDB().catch(() => []);
  const vault = await loadNativeLocalVault();
  if (!vault.payload) {
    return { restoredRides: 0, restoredProfile: false, source: 'none' };
  }
  const result = restoreVaultPayload(vault.payload, { forceProfileOverwrite: false });
  return { ...result, source: vault.source };
}

export async function restoreVaultFromPickedDocument(): Promise<{
  cancelled: boolean;
  restoredRides: number;
  restoredProfile: boolean;
}> {
  const picked = await pickNativeLocalVaultBackup();
  if (picked.cancelled || !picked.payload) {
    return { cancelled: true, restoredRides: 0, restoredProfile: false };
  }
  const result = restoreVaultPayload(picked.payload, { forceProfileOverwrite: true });
  schedulePersistentVaultSync();
  return { cancelled: false, ...result };
}
