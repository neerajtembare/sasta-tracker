import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomShim, resetTestEnvironment } from './domShim.ts';

installDomShim();

import { saveRideToGarage, clearAllGarageRides, getGarageRides } from '../src/features/garage/storage.ts';
import { pushGarageToGist, mergeCloudAndLocalRides, pullGarageFromGist } from '../src/features/garage/cloudSync.ts';

test('mergeCloudAndLocalRides preserves remote-only rides and prefers local on overlapping IDs', () => {
  const local = [
    {
      id: 'local-1',
      name: 'Local Ride',
      date: '2026-11-27',
      gpxContent: '<gpx>local</gpx>',
      distanceKm: 25,
      maxSpeedKmh: 90,
      createdAt: 1700002000000,
    },
  ];
  const remote = [
    {
      id: 'local-1',
      name: 'Stale Cloud Title',
      date: '2026-11-26',
      gpxContent: '<gpx>old</gpx>',
      distanceKm: 25,
      maxSpeedKmh: 90,
      createdAt: 1700002000000,
    },
    {
      id: 'remote-2',
      name: 'Other Phone Ride',
      date: '2026-11-25',
      gpxContent: '<gpx>remote</gpx>',
      distanceKm: 60,
      maxSpeedKmh: 105,
      createdAt: 1700001000000,
    },
  ];

  const { merged, remoteOnlyRides } = mergeCloudAndLocalRides(local, remote);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, 'local-1');
  assert.equal(merged[0].name, 'Local Ride');
  assert.equal(merged[1].id, 'remote-2');
  assert.equal(remoteOnlyRides.length, 1);
  assert.equal(remoteOnlyRides[0].id, 'remote-2');
});

test('pushGarageToGist merges existing remote Gist rides instead of overwriting them and sends If-Match', async t => {
  resetTestEnvironment();
  clearAllGarageRides();

  saveRideToGarage({
    id: 'device-b-ride',
    name: 'Device B Morning Run',
    distanceKm: 32,
    maxSpeedKmh: 84,
    gpxContent: '<gpx>b</gpx>',
    createdAt: 1700005000000,
  });

  const calls: Array<{ method: string; url: string; headers: any; body?: any }> = [];
  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  (globalThis as any).fetch = async (url: string, init?: RequestInit) => {
    const method = init?.method || 'GET';
    calls.push({ method, url, headers: init?.headers || {}, body: init?.body });
    if (method === 'GET') {
      return {
        ok: true,
        status: 200,
        headers: { get: (k: string) => (k.toLowerCase() === 'etag' ? '"etag-123"' : null) },
        json: async () => ({
          files: {
            'throttlelog_garage.json': {
              content: JSON.stringify({
                rides: [
                  {
                    id: 'device-a-ride',
                    name: 'Device A Konkan Ride',
                    distanceKm: 140,
                    maxSpeedKmh: 112,
                    gpxContent: '<gpx>a</gpx>',
                    createdAt: 1700001000000,
                  },
                ],
              }),
            },
          },
        }),
      };
    }

    return {
      ok: true,
      status: 200,
      headers: { get: () => null },
      json: async () => ({ id: 'gist-xyz' }),
    };
  };

  const res = await pushGarageToGist('ghp_test_token', 'gist-xyz');
  assert.equal(res.success, true);
  assert.equal(res.count, 2);

  assert.equal(calls.length, 2);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[1].method, 'PATCH');
  assert.equal(calls[1].headers['If-Match'], '"etag-123"');

  const patchedPayload = JSON.parse(JSON.parse(calls[1].body).files['throttlelog_garage.json'].content);
  assert.equal(patchedPayload.rides.length, 2);
  assert.equal(getGarageRides().length, 2);
  clearAllGarageRides();
});

test('pullGarageFromGist fetches raw_url when GitHub Gist marks backup file truncated', async t => {
  resetTestEnvironment();
  clearAllGarageRides();

  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  (globalThis as any).fetch = async (url: string) => {
    if (url.includes('/raw/')) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            rides: [
              {
                id: 'large-ride-1',
                name: 'Cross-Country Tour',
                distanceKm: 420,
                maxSpeedKmh: 118,
                gpxContent: '<gpx>large</gpx>',
                createdAt: 1700010000000,
              },
            ],
          }),
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        files: {
          'throttlelog_garage.json': {
            truncated: true,
            raw_url: 'https://gist.githubusercontent.com/u/id/raw/throttlelog_garage.json',
            content: '{"rides": [',
          },
        },
      }),
    };
  };

  const res = await pullGarageFromGist('ghp_test_token', 'gist-large');
  assert.equal(res.success, true);
  assert.equal(res.count, 1);
  assert.equal(getGarageRides()[0].name, 'Cross-Country Tour');
  clearAllGarageRides();
});

test('pullGarageFromGist fails cleanly instead of using truncated JSON when raw_url fetch fails', async t => {
  resetTestEnvironment();
  clearAllGarageRides();

  const origFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = origFetch;
  });

  (globalThis as any).fetch = async (url: string) => {
    if (url.includes('/raw/')) {
      return {
        ok: false,
        status: 502,
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        files: {
          'throttlelog_garage.json': {
            truncated: true,
            raw_url: 'https://gist.githubusercontent.com/u/id/raw/throttlelog_garage.json',
            content: '{"rides":[]}',
          },
        },
      }),
    };
  };

  const res = await pullGarageFromGist('ghp_test_token', 'gist-large');
  assert.equal(res.success, false);
  assert.match(res.error || '', /502/);
});
