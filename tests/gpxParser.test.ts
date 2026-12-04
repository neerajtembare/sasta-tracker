import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomShim } from './domShim.ts';

installDomShim();

import {
  haversineDistance,
  calculateForwardBearing,
  calculateHysteresisElevation,
  parseGPX,
  guessActivity,
} from '../src/features/routes/gpxParser.ts';
import { exportAnalysisToGPX } from '../src/features/routes/gpxExporter.ts';

test('haversineDistance and calculateForwardBearing compute expected geometry', () => {
  // ~111.19 km per degree latitude
  const distM = haversineDistance(18.0, 73.0, 19.0, 73.0);
  assert.ok(distM > 111000 && distM < 111400, `Unexpected lat distance: ${distM}`);

  assert.equal(haversineDistance(18.5, 73.8, 18.5, 73.8), 0);

  const dueNorth = calculateForwardBearing(18.0, 73.0, 19.0, 73.0);
  assert.ok(dueNorth < 0.5 || dueNorth > 359.5, `Expected ~0 deg North, got ${dueNorth}`);

  const dueEast = calculateForwardBearing(0, 0, 0, 1);
  assert.ok(Math.abs(dueEast - 90) < 0.5, `Expected ~90 deg East, got ${dueEast}`);
});

test('calculateHysteresisElevation suppresses jitter below threshold and sums real climbs', () => {
  // +/- 2m jitter stays below 4m hysteresis threshold -> 0 gain & 0 loss
  const noisy = [500, 502, 500, 501.5, 499.5, 501, 500];
  const jitterRes = calculateHysteresisElevation(noisy, 4.0);
  assert.equal(jitterRes.gain, 0);
  assert.equal(jitterRes.loss, 0);

  // +100m plateau climb followed by -60m plateau descent (accounts for 3-point smoothing & 4m hysteresis flip point)
  const climb = [500, 500, 500, 550, 600, 600, 600, 600, 570, 540, 540, 540];
  const climbRes = calculateHysteresisElevation(climb, 4.0);
  assert.equal(Math.round(climbRes.gain), 100);
  assert.equal(Math.round(climbRes.loss), 53);
});

test('parseGPX rejects malformed XML and null-island-only tracks', () => {
  assert.throws(() => parseGPX('<gpx><trk></gpx>'));

  const nullIslandGpx = `<?xml version="1.0"?>
  <gpx version="1.1">
    <trk><name>Null</name><trkseg>
      <trkpt lat="0" lon="0"><ele>10</ele><time>2026-09-19T01:00:00Z</time></trkpt>
      <trkpt lat="999" lon="73.8"><ele>10</ele><time>2026-09-19T01:00:05Z</time></trkpt>
    </trkseg></trk>
  </gpx>`;
  assert.throws(() => parseGPX(nullIslandGpx));
});

test('parseGPX clamps >65 m/s GPS teleport spikes and parses speeds, stops, and waypoints', () => {
  // Segment with: moving start, 1s teleport spike (>1000km away), stationary stop (>130s with minor jitter), moving end, + explicit waypoint
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2">
    <wpt lat="18.5005" lon="73.8000"><name>Chai Tapri Stop</name><desc>Hot tea</desc><ele>560</ele></wpt>
    <trk><name>Test Ghat Ride</name><trkseg>
      <trkpt lat="18.5000" lon="73.8000"><ele>550</ele><time>2026-09-19T06:00:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>12.0</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>
      <trkpt lat="18.5002" lon="73.8000"><ele>552</ele><time>2026-09-19T06:00:02Z</time></trkpt>
      <trkpt lat="18.5004" lon="73.8000"><ele>555</ele><time>2026-09-19T06:00:04Z</time></trkpt>
      <trkpt lat="28.5000" lon="77.2000"><ele>556</ele><time>2026-09-19T06:00:05Z</time></trkpt>
      <trkpt lat="28.50001" lon="77.20001"><ele>556</ele><time>2026-09-19T06:01:15Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>0.3</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>
      <trkpt lat="28.50002" lon="77.20002"><ele>556</ele><time>2026-09-19T06:03:20Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>0.2</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>
      <trkpt lat="28.5015" lon="77.2000"><ele>580</ele><time>2026-09-19T06:03:35Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>11.0</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>
    </trkseg></trk>
  </gpx>`;

  const analysis = parseGPX(gpx, 90);
  assert.equal(analysis.name, 'Test Ghat Ride');
  assert.equal(analysis.points.length, 7);
  // Teleport jump (~1170 km in 1s) must be rejected/clamped well below 5 km total distance
  assert.ok(analysis.totalDistanceKm < 5, `Expected clamped distance < 5 km, got ${analysis.totalDistanceKm}`);
  // Outlier clamp caps 1-second teleport spike at prevSpeed + 12 m/s (~83 km/h) instead of unphysical thousands of km/h
  assert.ok(analysis.maxSpeedKmh > 35 && analysis.maxSpeedKmh < 100, `Unexpected maxSpeedKmh: ${analysis.maxSpeedKmh}`);
  // Explicit <wpt> preserved with auto-detected chai category + clustered stationary stop
  assert.ok(analysis.pitStops.some(s => s.category === 'chai' && s.name === 'Chai Tapri Stop'));
  assert.ok(analysis.pitStops.some(s => s.isAutoDetected && s.durationSeconds >= 90));
});

test('guessActivity identifies slow technical ADV/mountain motorcycling properly', () => {
  assert.equal(guessActivity(85, 145, 50).category, 'racing');
  assert.equal(guessActivity(19, 38, 42).category, 'motorbike');
  assert.equal(guessActivity(16, 28, 12).category, 'cycling');
  assert.equal(guessActivity(5, 7, 4).category, 'walking');
});

test('multi-segment GPX does not inflate movingAvgSpeedKmh above maxSpeedKmh via disconnected bridge gaps', () => {
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2">
    <trk><name>Two Leg Ride</name>
      <trkseg>
        <trkpt lat="18.5000" lon="73.8000"><ele>550</ele><time>2026-09-19T06:00:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>15.0</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>
        <trkpt lat="18.5050" lon="73.8000"><ele>555</ele><time>2026-09-19T06:00:37Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>15.0</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>
        <trkpt lat="18.5100" lon="73.8000"><ele>560</ele><time>2026-09-19T06:01:14Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>15.0</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>
      </trkseg>
      <trkseg>
        <trkpt lat="19.0000" lon="73.8000"><ele>600</ele><time>2026-09-19T07:35:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>15.0</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>
        <trkpt lat="19.0050" lon="73.8000"><ele>605</ele><time>2026-09-19T07:35:37Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>15.0</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>
        <trkpt lat="19.0100" lon="73.8000"><ele>610</ele><time>2026-09-19T07:36:14Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>15.0</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>
      </trkseg>
    </trk>
  </gpx>`;

  const analysis = parseGPX(gpx, 90);
  // 2 continuous legs (~1.11km each = ~2.22km total), must not add the ~54 km unrecorded inter-segment gap
  assert.ok(analysis.totalDistanceKm > 2.0 && analysis.totalDistanceKm < 3.0, `Expected ~2.22 km, got ${analysis.totalDistanceKm}`);
  assert.ok(
    analysis.movingAvgSpeedKmh <= analysis.maxSpeedKmh + 0.01,
    `Moving avg (${analysis.movingAvgSpeedKmh}) must never exceed max speed (${analysis.maxSpeedKmh})`
  );
  assert.ok(analysis.movingAvgSpeedKmh > 45 && analysis.movingAvgSpeedKmh < 60, `Expected ~54 km/h avg, got ${analysis.movingAvgSpeedKmh}`);
});

test('exportAnalysisToGPX preserves recorded <gpxtpx:lean> angles across Garage re-saves', () => {
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2">
    <trk><name>Twisties Test</name><trkseg>
      <trkpt lat="18.5000" lon="73.8000"><ele>550</ele><time>2026-09-19T06:00:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>14.0</gpxtpx:speed><gpxtpx:lean>-26.0</gpxtpx:lean></gpxtpx:TrackPointExtension></extensions></trkpt>
      <trkpt lat="18.5002" lon="73.8000"><ele>550</ele><time>2026-09-19T06:00:02Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>14.0</gpxtpx:speed><gpxtpx:lean>-28.0</gpxtpx:lean></gpxtpx:TrackPointExtension></extensions></trkpt>
      <trkpt lat="18.5004" lon="73.8000"><ele>550</ele><time>2026-09-19T06:00:04Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>14.0</gpxtpx:speed><gpxtpx:lean>-30.0</gpxtpx:lean></gpxtpx:TrackPointExtension></extensions></trkpt>
      <trkpt lat="18.5006" lon="73.8000"><ele>550</ele><time>2026-09-19T06:00:06Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>14.0</gpxtpx:speed><gpxtpx:lean>-28.0</gpxtpx:lean></gpxtpx:TrackPointExtension></extensions></trkpt>
      <trkpt lat="18.5008" lon="73.8000"><ele>550</ele><time>2026-09-19T06:00:08Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>14.0</gpxtpx:speed><gpxtpx:lean>-24.0</gpxtpx:lean></gpxtpx:TrackPointExtension></extensions></trkpt>
    </trkseg></trk>
  </gpx>`;

  const first = parseGPX(gpx);
  const reExported = exportAnalysisToGPX(first);
  assert.ok(reExported.includes('<gpxtpx:lean>'), 'Exported GPX must include <gpxtpx:lean>');
  const reParsed = parseGPX(reExported);
  assert.ok(reParsed.maxEstimatedLean >= 25, `Expected preserved lean >= 25 deg, got ${reParsed.maxEstimatedLean}`);
});

test('calculateHysteresisElevation does not bridge null gaps into phantom climbs', () => {
  // Flat stretch at 100m, missing barometer/DEM data (null), then flat stretch at 500m -> 0 gain/loss
  const gapped = [100, 100, 100, null, null, 500, 500, 500];
  const res = calculateHysteresisElevation(gapped, 2.5);
  assert.equal(res.gain, 0);
  assert.equal(res.loss, 0);
});

test('parseGPX excludes isolated 1-point speed spikes from top speedTraps', () => {
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2">
    <trk><name>Spike Trap Filter</name><trkseg>
      <trkpt lat="18.5000" lon="73.8000"><ele>550</ele><time>2026-09-19T06:00:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>15.0</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>
      <trkpt lat="18.5002" lon="73.8000"><ele>550</ele><time>2026-09-19T06:00:02Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>15.0</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>
      <trkpt lat="18.5004" lon="73.8000"><ele>550</ele><time>2026-09-19T06:00:04Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>45.0</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>
      <trkpt lat="18.5006" lon="73.8000"><ele>550</ele><time>2026-09-19T06:00:06Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>16.0</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>
      <trkpt lat="18.5008" lon="73.8000"><ele>550</ele><time>2026-09-19T06:00:08Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>20.0</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>
      <trkpt lat="18.5010" lon="73.8000"><ele>550</ele><time>2026-09-19T06:00:10Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>21.0</gpxtpx:speed></gpxtpx:TrackPointExtension></extensions></trkpt>
    </trkseg></trk>
  </gpx>`;

  const analysis = parseGPX(gpx);
  assert.ok(analysis.speedTraps.length >= 1);
  // Real sustained ~75.6 km/h run should beat the isolated 162 km/h 1-point glitch
  assert.ok(analysis.speedTraps[0].speedKmh < 90, `Isolated spike should not top speedTraps: ${analysis.speedTraps[0].speedKmh}`);
});

test('parseGPX skips invalid initial trackpoints without crashing on missing previous point', () => {
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1">
    <trk><name>Null Island First Point</name><trkseg>
      <trkpt lat="0" lon="0"><ele>100</ele><time>2026-09-19T06:00:00Z</time></trkpt>
      <trkpt lat="18.5000" lon="73.8000"><ele>550</ele><time>2026-09-19T06:00:02Z</time></trkpt>
      <trkpt lat="18.5005" lon="73.8000"><ele>555</ele><time>2026-09-19T06:00:04Z</time></trkpt>
    </trkseg></trk>
  </gpx>`;

  const analysis = parseGPX(gpx);
  assert.equal(analysis.points.length, 2);
  assert.ok(analysis.totalDistanceKm > 0.04 && analysis.totalDistanceKm < 0.07);
});

test('parseGPX sanitizes NaN/negative/non-finite tags and preserves first-point recorded lean', () => {
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>
  <gpx version="1.1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v2">
    <trk><name>Sanitized Tags</name><trkseg>
      <trkpt lat="18.5000" lon="73.8000"><ele>abc</ele><sat>bad</sat><hdop>NaN</hdop><time>2026-09-19T06:00:00Z</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:speed>-5</gpxtpx:speed><gpxtpx:bearing>450</gpxtpx:bearing><gpxtpx:lean>-18.4</gpxtpx:lean></gpxtpx:TrackPointExtension></extensions></trkpt>
      <trkpt lat="18.5003" lon="73.8000"><ele>560</ele><sat>9</sat><hdop>1.2</hdop><time>2026-09-19T06:00:02Z</time></trkpt>
    </trkseg></trk>
  </gpx>`;

  const analysis = parseGPX(gpx);
  assert.equal(analysis.points.length, 2);
  assert.equal(analysis.points[0].ele, null);
  assert.equal(analysis.points[0].sat, null);
  assert.equal(analysis.points[0].hdop, null);
  assert.equal(analysis.points[0].speed, 0);
  assert.equal(analysis.points[0].bearing, 90);
  assert.equal(analysis.points[0].estimatedLeanAngle, -18);
  assert.equal(analysis.elevMinM, 560);
  assert.equal(analysis.elevMaxM, 560);
});

import { exportPointsToGPX } from '../src/features/routes/gpxExporter.ts';

test('exportPointsToGPX handles non-finite telemetry fields without throwing and skips invalid coordinates', () => {
  const xml = exportPointsToGPX(
    'Recovered & Rough <Ride>',
    [
      {
        lat: 18.52,
        lon: 73.85,
        accuracy: 5,
        speed: undefined as any,
        speedKmh: 0,
        heading: NaN as any,
        altitude: Infinity as any,
        timestamp: NaN as any,
        leanAngle: Infinity as any,
      },
      {
        lat: NaN,
        lon: 73.86,
        accuracy: 5,
        speed: 10,
        speedKmh: 36,
        heading: 90,
        altitude: 0,
        timestamp: 1700000000000,
      },
      {
        lat: 18.53,
        lon: 73.86,
        accuracy: 4,
        speed: 12.5,
        speedKmh: 45,
        heading: 180,
        altitude: 0,
        timestamp: 1700000005000,
        leanAngle: -14.2,
      },
    ],
    [{ name: 'Chai & Halt', lat: 18.53, lon: 73.86, ele: NaN as any }]
  );

  assert.ok(xml.includes('Recovered &amp; Rough &lt;Ride&gt;'));
  assert.ok(!xml.includes('NaN'));
  assert.ok(!xml.includes('Infinity'));
  assert.equal((xml.match(/<trkpt /g) || []).length, 2);
  assert.ok(xml.includes('<ele>0.00</ele>'), 'Coastal 0m elevation should be preserved');

  // exportAnalysisToGPX escapes malformed pt.time strings
  const parsed = parseGPX(xml);
  parsed.points[0].time = '2026-09-19<bad>&time';
  const reExport = exportAnalysisToGPX(parsed);
  assert.ok(reExport.includes('2026-09-19&lt;bad&gt;&amp;time'));
});
