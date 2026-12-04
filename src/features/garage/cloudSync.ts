import { SavedRide, getGarageRides, importGarageBackup } from './storage';

export interface GistSyncConfig {
  enabled: boolean;
  token: string;
  gistId: string;
  autoSync: boolean;
  lastSyncTime: string | null;
  lastSyncStatus: 'success' | 'error' | null;
  lastSyncMessage?: string;
}

const CONFIG_STORAGE_KEY = 'throttlelog_cloud_sync_config_v2';
const LEGACY_CONFIG_STORAGE_KEY = 'sasta_cloud_sync_config_v1';
const SESSION_TOKEN_KEY = 'throttlelog_gh_pat_session';

// Hold GitHub PAT in memory / sessionStorage only (never persisted in plaintext localStorage)
let inMemoryPatToken = '';

function getSessionPatToken(): string {
  if (inMemoryPatToken) return inMemoryPatToken;
  try {
    const s = sessionStorage.getItem(SESSION_TOKEN_KEY);
    if (s) {
      inMemoryPatToken = s;
      return s;
    }
  } catch {}
  return '';
}

function setSessionPatToken(token: string): void {
  const clean = token.trim();
  inMemoryPatToken = clean;
  try {
    if (clean) {
      sessionStorage.setItem(SESSION_TOKEN_KEY, clean);
    } else {
      sessionStorage.removeItem(SESSION_TOKEN_KEY);
    }
  } catch {}
}

export function getCloudSyncConfig(): GistSyncConfig {
  try {
    const rawNew = localStorage.getItem(CONFIG_STORAGE_KEY);
    const rawLegacy = !rawNew ? localStorage.getItem(LEGACY_CONFIG_STORAGE_KEY) : null;
    const raw = rawNew || rawLegacy;
    if (!raw) {
      return {
        enabled: false,
        token: getSessionPatToken(),
        gistId: '',
        autoSync: false,
        lastSyncTime: null,
        lastSyncStatus: null,
      };
    }
    const parsed = JSON.parse(raw);

    // Strip any legacy plaintext PAT stored in localStorage on prior versions and move to session only
    if (parsed.token && typeof parsed.token === 'string' && parsed.token.trim()) {
      if (!getSessionPatToken()) {
        setSessionPatToken(parsed.token.trim());
      }
      const sanitized = { ...parsed };
      delete sanitized.token;
      try {
        localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(sanitized));
        if (rawLegacy) localStorage.removeItem(LEGACY_CONFIG_STORAGE_KEY);
      } catch {}
    } else if (rawLegacy) {
      try {
        localStorage.setItem(CONFIG_STORAGE_KEY, rawLegacy);
        localStorage.removeItem(LEGACY_CONFIG_STORAGE_KEY);
      } catch {}
    }

    return {
      enabled: Boolean(parsed.enabled),
      token: getSessionPatToken(),
      gistId: parsed.gistId || '',
      autoSync: Boolean(parsed.autoSync),
      lastSyncTime: parsed.lastSyncTime || null,
      lastSyncStatus: parsed.lastSyncStatus || null,
      lastSyncMessage: parsed.lastSyncMessage || '',
    };
  } catch {
    return {
      enabled: false,
      token: getSessionPatToken(),
      gistId: '',
      autoSync: false,
      lastSyncTime: null,
      lastSyncStatus: null,
    };
  }
}

export function saveCloudSyncConfig(config: Partial<GistSyncConfig>): GistSyncConfig {
  const current = getCloudSyncConfig();
  if (config.token !== undefined) {
    setSessionPatToken(config.token);
  }
  const updated: GistSyncConfig = {
    ...current,
    ...config,
    token: config.token !== undefined ? config.token.trim() : getSessionPatToken(),
  };
  try {
    // Strip raw PAT before saving non-sensitive metadata to localStorage
    const persisted = {
      enabled: updated.enabled,
      gistId: updated.gistId,
      autoSync: updated.autoSync,
      lastSyncTime: updated.lastSyncTime,
      lastSyncStatus: updated.lastSyncStatus,
      lastSyncMessage: updated.lastSyncMessage,
    };
    localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(persisted));
    localStorage.removeItem(LEGACY_CONFIG_STORAGE_KEY);
  } catch (err) {
    console.error('Failed to save cloud sync config:', err);
  }
  return updated;
}

/**
 * Extracts and parses the backup file from a GitHub Gist response, fetching `raw_url`
 * if GitHub truncated `content` (> ~1MB backup files).
 */
async function readRidesFromGistPayload(gistJson: any, token: string): Promise<any[] | null> {
  const backupFile =
    gistJson?.files &&
    (gistJson.files['throttlelog_garage.json'] || gistJson.files['sasta_tracker_garage.json']);
  if (!backupFile) return null;

  let rawContent: string = typeof backupFile.content === 'string' ? backupFile.content : '';
  if (backupFile.truncated) {
    if (!backupFile.raw_url) {
      throw new Error('Cloud backup file is truncated and missing a download URL.');
    }
    const rawRes = await fetch(backupFile.raw_url, {
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    if (!rawRes.ok) {
      throw new Error(`Failed to download full cloud backup (${rawRes.status})`);
    }
    rawContent = await rawRes.text();
  }
  if (!rawContent.trim()) return null;

  const parsed = JSON.parse(rawContent);
  const rides = Array.isArray(parsed) ? parsed : parsed?.rides;
  return Array.isArray(rides) ? rides : null;
}

/**
 * Merges remote cloud rides with local rides by `id`, preserving all unique rides from both sides
 * and preferring newer/local edits on overlapping IDs without wiping un-synced devices.
 */
export function mergeCloudAndLocalRides(localRides: SavedRide[], remoteRides: any[]): {
  merged: SavedRide[];
  remoteOnlyRides: any[];
} {
  const localIds = new Set(localRides.map(r => r.id));
  const remoteOnlyRides: any[] = [];
  const mergedMap = new Map<string, SavedRide>();

  for (const r of remoteRides) {
    if (!r || typeof r !== 'object' || !r.id || !r.name || !r.gpxContent) continue;
    if (!localIds.has(String(r.id))) {
      remoteOnlyRides.push(r);
    }
    mergedMap.set(String(r.id), r as SavedRide);
  }

  for (const local of localRides) {
    mergedMap.set(local.id, local);
  }

  const getSortTs = (ride: SavedRide) => {
    if (ride.createdAt && !isNaN(ride.createdAt)) return ride.createdAt;
    if (ride.date) {
      const parsed = Date.parse(ride.date);
      if (!isNaN(parsed)) return parsed;
    }
    return 0;
  };

  const merged = Array.from(mergedMap.values()).sort((a, b) => getSortTs(b) - getSortTs(a));
  return { merged, remoteOnlyRides };
}

let inFlightPushPromise: Promise<{ success: boolean; gistId: string; count: number; error?: string }> | null = null;
let autoSyncDebounceTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * Push current Garage rides to rider's private GitHub Gist after safely merging any remote rides
 * added by other devices. Serializes overlapping push requests so auto-sync bursts never race.
 */
export async function pushGarageToGist(
  customToken?: string,
  customGistId?: string
): Promise<{ success: boolean; gistId: string; count: number; error?: string }> {
  if (inFlightPushPromise) {
    await inFlightPushPromise.catch(() => {});
  }

  const runPush = async (): Promise<{ success: boolean; gistId: string; count: number; error?: string }> => {
    const config = getCloudSyncConfig();
    const token = (customToken || config.token).trim();
    const gistId = (customGistId || config.gistId).trim();

    if (!token) {
      return { success: false, gistId, count: 0, error: 'GitHub Personal Access Token is required.' };
    }

    let rides = getGarageRides();
    const nowFormatted = new Date().toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    try {
      if (gistId) {
        // Pull & union-merge existing remote Gist rides first so another device's rides are never wiped
        let remoteEtag: string | null = null;
        const preCheckRes = await fetch(`https://api.github.com/gists/${gistId}`, {
          method: 'GET',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28',
          },
        });

        if (!preCheckRes.ok) {
          const errJson = await preCheckRes.json().catch(() => ({}));
          throw new Error(errJson.message || `GitHub API error (${preCheckRes.status})`);
        }

        remoteEtag = preCheckRes.headers?.get?.('etag') || null;
        const remoteJson = await preCheckRes.json();
        const remoteRides = await readRidesFromGistPayload(remoteJson, token);
        if (remoteRides && remoteRides.length > 0) {
          const { merged, remoteOnlyRides } = mergeCloudAndLocalRides(rides, remoteRides);
          rides = merged;
          if (remoteOnlyRides.length > 0) {
            rides = importGarageBackup(remoteOnlyRides);
          }
        }

        const payload = {
          app: 'ThrottleLog',
          version: '1.0.0',
          exportTimestamp: new Date().toISOString(),
          rideCount: rides.length,
          rides,
        };

        const patchHeaders: Record<string, string> = {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        };
        if (remoteEtag) {
          patchHeaders['If-Match'] = remoteEtag;
        }

        const res = await fetch(`https://api.github.com/gists/${gistId}`, {
          method: 'PATCH',
          headers: patchHeaders,
          body: JSON.stringify({
            description: `ThrottleLog Motorcycle Garage Backup (${rides.length} rides) — ${nowFormatted}`,
            files: {
              'throttlelog_garage.json': {
                content: JSON.stringify(payload, null, 2),
              },
            },
          }),
        });

        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(
            res.status === 412
              ? 'Cloud Gist changed concurrently on another device. Please retry sync.'
              : errJson.message || `GitHub API error (${res.status})`
          );
        }

        saveCloudSyncConfig({
          enabled: true,
          token,
          gistId,
          lastSyncTime: nowFormatted,
          lastSyncStatus: 'success',
          lastSyncMessage: `Synced ${rides.length} rides to Gist`,
        });

        return { success: true, gistId, count: rides.length };
      } else {
        const payload = {
          app: 'ThrottleLog',
          version: '1.0.0',
          exportTimestamp: new Date().toISOString(),
          rideCount: rides.length,
          rides,
        };

        // Create new secret Gist
        const res = await fetch('https://api.github.com/gists', {
          method: 'POST',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${token}`,
            'X-GitHub-Api-Version': '2022-11-28',
          },
          body: JSON.stringify({
            description: `ThrottleLog Motorcycle Garage Backup (${rides.length} rides) — ${nowFormatted}`,
            public: false,
            files: {
              'throttlelog_garage.json': {
                content: JSON.stringify(payload, null, 2),
              },
            },
          }),
        });

        if (!res.ok) {
          const errJson = await res.json().catch(() => ({}));
          throw new Error(errJson.message || `GitHub API error (${res.status})`);
        }

        const json = await res.json();
        const createdId = json.id;

        saveCloudSyncConfig({
          enabled: true,
          token,
          gistId: createdId,
          lastSyncTime: nowFormatted,
          lastSyncStatus: 'success',
          lastSyncMessage: `Created backup Gist with ${rides.length} rides`,
        });

        return { success: true, gistId: createdId, count: rides.length };
      }
    } catch (err: any) {
      const errorMsg = err.message || 'Failed to sync with GitHub Gist';
      saveCloudSyncConfig({
        lastSyncStatus: 'error',
        lastSyncMessage: errorMsg,
      });
      return { success: false, gistId, count: 0, error: errorMsg };
    }
  };

  inFlightPushPromise = runPush();
  try {
    return await inFlightPushPromise;
  } finally {
    inFlightPushPromise = null;
  }
}

/**
 * Pull and merge rides from rider's private GitHub Gist into local Garage
 */
export async function pullGarageFromGist(
  customToken?: string,
  customGistId?: string
): Promise<{ success: boolean; count: number; error?: string }> {
  const config = getCloudSyncConfig();
  const token = (customToken || config.token).trim();
  const gistId = (customGistId || config.gistId).trim();

  if (!token) {
    return { success: false, count: 0, error: 'GitHub Personal Access Token is required.' };
  }
  if (!gistId) {
    return { success: false, count: 0, error: 'Gist ID is required to restore rides.' };
  }

  try {
    const res = await fetch(`https://api.github.com/gists/${gistId}`, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
      },
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      throw new Error(errJson.message || `GitHub API error (${res.status})`);
    }

    const json = await res.json();
    const ridesToImport = await readRidesFromGistPayload(json, token);

    if (!Array.isArray(ridesToImport) || ridesToImport.length === 0) {
      throw new Error('No valid ride records found inside the cloud backup.');
    }

    const merged = importGarageBackup(ridesToImport);
    const nowFormatted = new Date().toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });

    saveCloudSyncConfig({
      enabled: true,
      token,
      gistId,
      lastSyncTime: nowFormatted,
      lastSyncStatus: 'success',
      lastSyncMessage: `Restored ${ridesToImport.length} rides from Gist`,
    });

    return { success: true, count: merged.length };
  } catch (err: any) {
    const errorMsg = err.message || 'Failed to restore from GitHub Gist';
    saveCloudSyncConfig({
      lastSyncStatus: 'error',
      lastSyncMessage: errorMsg,
    });
    return { success: false, count: 0, error: errorMsg };
  }
}

/**
 * Trigger debounced background auto-sync if rider has enabled it
 */
export function triggerBackgroundAutoSync(): void {
  const config = getCloudSyncConfig();
  if (config.enabled && config.autoSync && config.token && config.gistId) {
    if (autoSyncDebounceTimer) {
      clearTimeout(autoSyncDebounceTimer);
    }
    autoSyncDebounceTimer = setTimeout(() => {
      autoSyncDebounceTimer = null;
      pushGarageToGist().catch(err => {
        console.warn('Background auto-sync notice:', err);
      });
    }, 1500);
  }
}

// ─── Optional Client-Side AES-GCM Encrypted Backup Export / Import ───
async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await window.crypto.subtle.importKey(
    'raw',
    enc.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return window.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as any,
      iterations: 100000,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function uint8ToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const slice = bytes.subarray(i, i + CHUNK_SIZE);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Encrypt Garage rides JSON with password
 */
export async function exportEncryptedGarage(password: string): Promise<string> {
  if (typeof window === 'undefined' || !window.crypto || !window.crypto.subtle) {
    throw new Error('Web Cryptography API is not supported in this browser.');
  }

  const rides = getGarageRides();
  const enc = new TextEncoder();
  const plaintext = enc.encode(JSON.stringify(rides));

  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt);

  const ciphertext = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    plaintext
  );

  const buffer = new Uint8Array(ciphertext);
  const payload = {
    app: 'ThrottleLog Encrypted Backup',
    version: 2,
    encoding: 'base64',
    salt: uint8ToBase64(salt),
    iv: uint8ToBase64(iv),
    data: uint8ToBase64(buffer),
    count: rides.length,
    timestamp: new Date().toISOString(),
  };

  return JSON.stringify(payload, null, 2);
}

/**
 * Decrypt password-protected Garage backup
 */
export async function importEncryptedGarage(jsonString: string, password: string): Promise<SavedRide[]> {
  if (typeof window === 'undefined' || !window.crypto || !window.crypto.subtle) {
    throw new Error('Web Cryptography API is not supported in this browser.');
  }

  let payload: any;
  try {
    payload = JSON.parse(jsonString);
  } catch {
    throw new Error('Invalid encrypted backup file format.');
  }
  if (!payload || !payload.salt || !payload.iv || !payload.data) {
    throw new Error('Invalid encrypted backup file format.');
  }

  const salt = typeof payload.salt === 'string' ? base64ToUint8(payload.salt) : new Uint8Array(payload.salt);
  const iv = typeof payload.iv === 'string' ? base64ToUint8(payload.iv) : new Uint8Array(payload.iv);
  const ciphertext = typeof payload.data === 'string' ? base64ToUint8(payload.data) : new Uint8Array(payload.data);

  const key = await deriveKey(password, salt);

  try {
    const decrypted = await window.crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as any },
      key,
      ciphertext as any
    );
    const dec = new TextDecoder();
    const jsonStr = dec.decode(decrypted);
    const rides = JSON.parse(jsonStr);
    return importGarageBackup(rides);
  } catch {
    throw new Error('Incorrect password or corrupted encrypted backup file.');
  }
}

/**
 * 1-Tap Direct Unencrypted Local JSON Vault Backup
 */
export function exportPlainGarageJson(): string {
  const rides = getGarageRides();
  const payload = {
    app: 'ThrottleLog',
    version: '1.0.0',
    exportTimestamp: new Date().toISOString(),
    rideCount: rides.length,
    rides,
  };
  return JSON.stringify(payload, null, 2);
}

/**
 * 1-Tap Direct Unencrypted Local JSON Vault Import
 */
export function importPlainGarageJson(jsonString: string): SavedRide[] {
  let parsed: any;
  try {
    parsed = JSON.parse(jsonString);
  } catch {
    throw new Error('Invalid JSON format.');
  }

  // Handle both { rides: [...] } wrap or direct array [...]
  const ridesArray = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.rides) ? parsed.rides : null);
  if (!ridesArray) {
    throw new Error('No valid ride records found in file.');
  }

  return importGarageBackup(ridesArray);
}
