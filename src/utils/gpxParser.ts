import { TrackPoint, Segment, PitStop, SpeedTrap, RideAnalysis, RideSplit } from '../types';
import { getSafeElapsedSeconds, parseSafeTimestampMs } from './units';

export function haversineDistance(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000; // Earth radius in meters
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function calculateForwardBearing(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLon = toRad(lon2 - lon1);
  const φ1 = toRad(lat1);
  const φ2 = toRad(lat2);
  const y = Math.sin(dLon) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(dLon);
  const brng = (Math.atan2(y, x) * 180) / Math.PI;
  return (brng + 360) % 360;
}

function accumulateRunHysteresis(
  validElevs: number[],
  thresholdM: number
): { gain: number; loss: number } {
  if (validElevs.length < 2) return { gain: 0, loss: 0 };

  // 3-point running weighted smoothing to filter out 1-second spike outliers
  const smoothed: number[] = [];
  for (let i = 0; i < validElevs.length; i++) {
    const prev = validElevs[Math.max(0, i - 1)];
    const curr = validElevs[i];
    const next = validElevs[Math.min(validElevs.length - 1, i + 1)];
    smoothed.push((prev + curr * 2 + next) / 4);
  }

  let gain = 0;
  let loss = 0;
  let anchor = smoothed[0];
  let peak = smoothed[0];
  let valley = smoothed[0];
  let trending: 'up' | 'down' | null = null;

  for (let i = 1; i < smoothed.length; i++) {
    const cur = smoothed[i];
    if (trending === 'up') {
      if (cur > peak) {
        peak = cur;
      } else if (peak - cur >= thresholdM) {
        gain += peak - valley;
        valley = cur;
        peak = cur;
        trending = 'down';
      }
    } else if (trending === 'down') {
      if (cur < valley) {
        valley = cur;
      } else if (cur - valley >= thresholdM) {
        loss += peak - valley;
        peak = cur;
        valley = cur;
        trending = 'up';
      }
    } else {
      if (cur - anchor >= thresholdM) {
        valley = anchor;
        peak = cur;
        trending = 'up';
      } else if (anchor - cur >= thresholdM) {
        peak = anchor;
        valley = cur;
        trending = 'down';
      }
    }
  }

  if (trending === 'up' && peak - valley >= thresholdM) {
    gain += peak - valley;
  } else if (trending === 'down' && peak - valley >= thresholdM) {
    loss += peak - valley;
  }

  return { gain, loss };
}

/**
 * Industry-standard Hysteresis Elevation Filter (2.5m deadband) with 3-point smoothing.
 * Preserves null/NaN elevation gaps as run boundaries so missing barometer/DEM data never
 * fabricates artificial elevation jumps between disconnected valid stretches.
 */
export function calculateHysteresisElevation(
  elevations: (number | null)[],
  thresholdM: number = 2.5
): { gain: number; loss: number } {
  let totalGain = 0;
  let totalLoss = 0;
  let currentRun: number[] = [];

  for (const ele of elevations) {
    if (ele !== null && Number.isFinite(ele)) {
      currentRun.push(ele);
    } else if (currentRun.length > 0) {
      const { gain, loss } = accumulateRunHysteresis(currentRun, thresholdM);
      totalGain += gain;
      totalLoss += loss;
      currentRun = [];
    }
  }

  if (currentRun.length > 0) {
    const { gain, loss } = accumulateRunHysteresis(currentRun, thresholdM);
    totalGain += gain;
    totalLoss += loss;
  }

  return { gain: Math.round(totalGain), loss: Math.round(totalLoss) };
}
export function parseGPX(xmlText: string, minStopSeconds: number = 300): RideAnalysis {
  if (!xmlText || typeof xmlText !== 'string' || xmlText.trim().length === 0) {
    throw new Error('GPX content is empty or unreadable.');
  }

  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');

  const parserError = doc.querySelector('parsererror');
  if (parserError) {
    throw new Error('Invalid GPX format: XML is malformed or unreadable.');
  }

  let trackName = 'Track Ride';
  const nameEl = doc.querySelector('trk > name') || doc.querySelector('name');
  if (nameEl && nameEl.textContent) {
    trackName = nameEl.textContent.trim();
  }

  const trksegs = Array.from(doc.querySelectorAll('trkseg'));
  const segmentsData: { ptsElements: Element[] }[] = [];

  if (trksegs.length > 0) {
    trksegs.forEach(seg => {
      const pts = Array.from(seg.querySelectorAll('trkpt'));
      if (pts.length > 0) {
        segmentsData.push({ ptsElements: pts });
      }
    });
  }

  if (segmentsData.length === 0) {
    const allPts = Array.from(doc.querySelectorAll('trkpt, rtept'));
    if (allPts.length > 0) {
      segmentsData.push({ ptsElements: allPts });
    }
  }

  const allPoints: TrackPoint[] = [];
  const segments: Segment[] = [];
  let cumulativeDistMeters = 0;
  let totalMovingDistMeters = 0;

  segmentsData.forEach((segData, segIndex) => {
    const segPoints: TrackPoint[] = [];
    let segDistM = 0;
    let segMovingDistM = 0;
    let segMovingTime = 0;

    segData.ptsElements.forEach((ptEl, i) => {
      const rawLat = ptEl.getAttribute('lat');
      const rawLon = ptEl.getAttribute('lon');
      if (rawLat === null || rawLon === null) return;
      const lat = parseFloat(rawLat);
      const lon = parseFloat(rawLon);
      if (isNaN(lat) || isNaN(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return;

      const eleEl = ptEl.querySelector('ele');
      const ele = eleEl && eleEl.textContent ? parseFloat(eleEl.textContent) : null;

      const timeEl = ptEl.querySelector('time');
      const time = timeEl && timeEl.textContent ? timeEl.textContent.trim() : null;

      const satEl = ptEl.querySelector('sat');
      const sat = satEl && satEl.textContent ? parseInt(satEl.textContent, 10) : null;

      const hdopEl = ptEl.querySelector('hdop');
      const hdop = hdopEl && hdopEl.textContent ? parseFloat(hdopEl.textContent) : null;

      const vdopEl = ptEl.querySelector('vdop');
      const vdop = vdopEl && vdopEl.textContent ? parseFloat(vdopEl.textContent) : null;

      const pdopEl = ptEl.querySelector('pdop');
      const pdop = pdopEl && pdopEl.textContent ? parseFloat(pdopEl.textContent) : null;

      const geoidEl = ptEl.querySelector('geoidheight');
      const geoidheight = geoidEl && geoidEl.textContent ? parseFloat(geoidEl.textContent) : null;

      // Extensions
      let speedMs: number | null = null;
      const speedEl = ptEl.querySelector('speed') || ptEl.querySelector('TrackPointExtension > speed');
      if (speedEl && speedEl.textContent) {
        speedMs = parseFloat(speedEl.textContent);
      }

      let bearingDeg: number | null = null;
      const bearingEl = ptEl.querySelector('bearing') || ptEl.querySelector('TrackPointExtension > bearing');
      if (bearingEl && bearingEl.textContent) {
        bearingDeg = parseFloat(bearingEl.textContent);
      }

      let recordedLean: number | null = null;
      const leanEl = ptEl.querySelector('lean') || ptEl.querySelector('TrackPointExtension > lean');
      if (leanEl && leanEl.textContent) {
        const val = parseFloat(leanEl.textContent);
        if (!isNaN(val)) recordedLean = val;
      }

      // Delta calculation with previous point
      if (i > 0) {
        const prev = segPoints[segPoints.length - 1];
        const stepDistM = haversineDistance(prev.lat, prev.lon, lat, lon);

        const dt = getSafeElapsedSeconds(prev.time, time) ?? 0;

        if (speedMs === null || isNaN(speedMs)) {
          speedMs = dt > 0 ? stepDistM / dt : 0;
        }

        // Outlier protection: reject extreme GPS multipath spikes (>65 m/s / ~234 km/h or unphysical acceleration jumps)
        if (speedMs > 65 || (prev.speed > 0 && dt > 0 && speedMs - prev.speed > 18 * Math.max(1, dt))) {
          speedMs = prev.speed > 0
            ? Math.min(62, Math.max(prev.speed * 1.25, prev.speed + 12 * Math.max(0.5, dt)))
            : 0;
        }

        // Stationary Noise Gate & Physical Teleport Guard:
        // Ignore GPS walk when stopped AND clamp physical displacement if coords teleported (>85 m/s / ~306 km/h)
        const isStationaryJitter = stepDistM < 2.5 && speedMs < 0.7;
        const isTeleportJump = dt > 0 && (stepDistM / dt) > 85;
        const effectiveStepDist = isStationaryJitter
          ? 0
          : isTeleportJump
            ? Math.min(stepDistM, Math.max(0, speedMs) * dt)
            : stepDistM;
        if (isStationaryJitter) {
          speedMs = 0;
        }

        segDistM += effectiveStepDist;
        cumulativeDistMeters += effectiveStepDist;

        if (bearingDeg === null) {
          if (stepDistM > 2.0) {
            bearingDeg = calculateForwardBearing(prev.lat, prev.lon, lat, lon);
          } else if (prev.bearing !== null) {
            bearingDeg = prev.bearing;
          }
        }

        if (speedMs >= 0.8) {
          const movingDt = dt > 300 ? Math.min(dt, effectiveStepDist / Math.max(speedMs, 1.2)) : dt;
          segMovingTime += movingDt;
          segMovingDistM += effectiveStepDist;
        }

        // Recorded gyroscope lean or physics-calculated cornering lean (speedMs >= 4.0 / ~14.4 km/h)
        let estLean = 0;
        if (recordedLean !== null && !isNaN(recordedLean)) {
          estLean = Math.round(recordedLean);
        } else if (bearingDeg !== null && prev.bearing !== null && dt > 0 && dt <= 5 && speedMs >= 4.0) {
          let diff = bearingDeg - prev.bearing;
          while (diff > 180) diff -= 360;
          while (diff < -180) diff += 360;
          const radPerSec = (diff * Math.PI) / (180 * dt);
          const lateralAcc = speedMs * radPerSec;
          const leanDeg = (Math.atan(lateralAcc / 9.81) * 180) / Math.PI;
          estLean = Math.max(-55, Math.min(55, Math.round(leanDeg)));
        }

        const point: TrackPoint = {
          lat,
          lon,
          ele,
          time,
          speed: speedMs,
          speedKmh: speedMs * 3.6,
          bearing: bearingDeg,
          sat,
          hdop,
          vdop,
          pdop,
          geoidheight,
          segmentIndex: segIndex,
          distanceFromStartKm: cumulativeDistMeters / 1000,
          estimatedLeanAngle: estLean,
        };
        segPoints.push(point);
        allPoints.push(point);
      } else {
        // First point in this segment: bridge only brief continuous interruptions (<= 500m & <= 120s),
        // preventing unrecorded multi-kilometer rest/transport gaps from inflating total distance and moving avg speed
        if (allPoints.length > 0) {
          const prevGlobal = allPoints[allPoints.length - 1];
          const bridgeDistM = haversineDistance(prevGlobal.lat, prevGlobal.lon, lat, lon);
          const bridgeDtSec = getSafeElapsedSeconds(prevGlobal.time, time) ?? 0;
          if (bridgeDistM <= 500 && bridgeDtSec <= 120) {
            cumulativeDistMeters += bridgeDistM;
          }
        }

        const point: TrackPoint = {
          lat,
          lon,
          ele,
          time,
          speed: speedMs || 0,
          speedKmh: (speedMs || 0) * 3.6,
          bearing: bearingDeg,
          sat,
          hdop,
          vdop,
          pdop,
          geoidheight,
          segmentIndex: segIndex,
          distanceFromStartKm: cumulativeDistMeters / 1000,
          estimatedLeanAngle: 0,
        };
        segPoints.push(point);
        allPoints.push(point);
      }
    });

    if (segPoints.length > 0) {
      const segStartTime = segPoints[0].time;
      const segEndTime = segPoints[segPoints.length - 1].time;
      const segDuration = getSafeElapsedSeconds(segStartTime, segEndTime) ?? 0;
      const speeds = segPoints.map(p => p.speedKmh);
      const rawAvgSpeed = segDuration > 0 ? (segDistM / segDuration) * 3.6 : 0;
      const { gain: segElevGain, loss: segElevLoss } = calculateHysteresisElevation(
        segPoints.map(p => p.ele),
        2.5
      );

      totalMovingDistMeters += segMovingDistM;

      segments.push({
        index: segIndex,
        points: segPoints,
        distanceKm: segDistM / 1000,
        durationSeconds: segDuration,
        movingTimeSeconds: segMovingTime,
        avgSpeedKmh: isNaN(rawAvgSpeed) ? 0 : rawAvgSpeed,
        maxSpeedKmh: speeds.length ? speeds.reduce((max, v) => (v > max ? v : max), 0) : 0,
        elevGain: segElevGain,
        elevLoss: segElevLoss,
      });
    }
  });

  if (allPoints.length < 2) {
    throw new Error('Not enough track points found in GPX file.');
  }

  // 5-point rolling Gaussian smoothing for lean angles across all points
  // Eliminates 1-point heading noise spikes while preserving true twisty apexes
  if (allPoints.length > 4) {
    const rawLeans = allPoints.map(p => p.estimatedLeanAngle || 0);
    for (let i = 2; i < allPoints.length - 2; i++) {
      if (allPoints[i].speedKmh < 14) {
        allPoints[i].estimatedLeanAngle = 0;
        continue;
      }
      const smoothed =
        rawLeans[i - 2] * 0.1 +
        rawLeans[i - 1] * 0.2 +
        rawLeans[i] * 0.4 +
        rawLeans[i + 1] * 0.2 +
        rawLeans[i + 2] * 0.1;
      allPoints[i].estimatedLeanAngle = Math.max(-52, Math.min(52, Math.round(smoothed)));
    }
  }

  // Calculate overall metrics
  const totalDistanceKm = cumulativeDistMeters / 1000;
  const startTime = allPoints[0].time;
  const endTime = allPoints[allPoints.length - 1].time;
  const totalDurationSeconds = getSafeElapsedSeconds(startTime, endTime) ?? 0;

  const movingTimeSeconds = segments.reduce((sum, s) => sum + s.movingTimeSeconds, 0);
  const stoppedTimeSeconds = Math.max(0, totalDurationSeconds - movingTimeSeconds);

  const maxSpeedKmh = allPoints.length ? allPoints.reduce((max, p) => (p.speedKmh > max ? p.speedKmh : max), 0) : 0;
  const rawOverallAvg = totalDurationSeconds > 0 ? (totalDistanceKm / (totalDurationSeconds / 3600)) : 0;
  const overallAvgSpeedKmh = isNaN(rawOverallAvg) ? 0 : rawOverallAvg;
  const movingDistKm = totalMovingDistMeters / 1000;
  const rawMovingAvg = movingTimeSeconds > 0 ? (movingDistKm / (movingTimeSeconds / 3600)) : overallAvgSpeedKmh;
  const boundedMovingAvg = isNaN(rawMovingAvg) ? 0 : (maxSpeedKmh > 0 ? Math.min(rawMovingAvg, maxSpeedKmh) : rawMovingAvg);
  const movingAvgSpeedKmh = boundedMovingAvg;

  const elevations = allPoints.map(p => p.ele).filter((e): e is number => e !== null);
  const elevMinM = elevations.length ? elevations.reduce((min, e) => (e < min ? e : min), elevations[0]) : null;
  const elevMaxM = elevations.length ? elevations.reduce((max, e) => (e > max ? e : max), elevations[0]) : null;
  const elevGainM = segments.reduce((sum, s) => sum + s.elevGain, 0);
  const elevLossM = segments.reduce((sum, s) => sum + s.elevLoss, 0);

  const satellites = allPoints.map(p => p.sat).filter((s): s is number => s !== null && s > 0);
  const avgSatellites = satellites.length ? Math.round(satellites.reduce((a, b) => a + b, 0) / satellites.length) : null;
  const maxSatellites = satellites.length ? satellites.reduce((max, s) => (s > max ? s : max), satellites[0]) : null;

  const hdops = allPoints.map(p => p.hdop).filter((h): h is number => h !== null && h > 0);
  const bestHdop = hdops.length ? hdops.reduce((min, h) => (h < min ? h : min), hdops[0]) : null;

  const leanAngles = allPoints.map(p => Math.abs(p.estimatedLeanAngle || 0));
  const maxEstimatedLean = leanAngles.length ? leanAngles.reduce((max, l) => (l > max ? l : max), 0) : 0;

  // Robust Automated Stop Detection Algorithm (> 5 minutes / 300 seconds)
  // Flags gaps in activity longer than 5 minutes for user review/categorization
  const rawStops: Array<{
    startTime: string | null;
    durationSeconds: number;
    lat: number;
    lon: number;
    ele: number | null;
    segmentIndex: number;
    distanceKm: number;
    isCluster: boolean;
  }> = [];

  // Pass A: Explicit timestamp gaps between consecutive points (>= minStopSeconds)
  for (let i = 1; i < allPoints.length; i++) {
    const prev = allPoints[i - 1];
    const curr = allPoints[i];
    const gapSec = getSafeElapsedSeconds(prev.time, curr.time);
    if (gapSec !== null && gapSec >= minStopSeconds) {
      rawStops.push({
        startTime: prev.time,
        durationSeconds: gapSec,
        lat: prev.lat,
        lon: prev.lon,
        ele: prev.ele,
        segmentIndex: prev.segmentIndex,
        distanceKm: prev.distanceFromStartKm,
        isCluster: false,
      });
    }
  }

  // Pass B: Continuous stationary clusters (< 2.5 km/h) lasting >= minStopSeconds
  // Allows brief 1-2 point GPS speed jitter spikes (<= 5.5 km/h within 35m) without shattering pit stops
  let clusterStartIndex = -1;
  let lastStationaryIndex = -1;
  let jitterStreak = 0;

  const finalizeCluster = (startIdx: number, endIdx: number) => {
    if (startIdx < 0 || endIdx <= startIdx) return;
    const pStart = allPoints[startIdx];
    const pEnd = allPoints[endIdx];
    const duration = getSafeElapsedSeconds(pStart.time, pEnd.time);
    if (duration !== null && duration >= minStopSeconds) {
      let sumLat = 0;
      let sumLon = 0;
      const count = endIdx - startIdx + 1;
      for (let c = startIdx; c <= endIdx; c++) {
        sumLat += allPoints[c].lat;
        sumLon += allPoints[c].lon;
      }
      rawStops.push({
        startTime: pStart.time,
        durationSeconds: duration,
        lat: sumLat / count,
        lon: sumLon / count,
        ele: pStart.ele,
        segmentIndex: pStart.segmentIndex,
        distanceKm: pStart.distanceFromStartKm,
        isCluster: true,
      });
    }
  };

  for (let i = 0; i < allPoints.length; i++) {
    const pt = allPoints[i];
    const isStationary = pt.speedKmh <= 2.5;

    if (isStationary) {
      if (clusterStartIndex === -1) {
        clusterStartIndex = i;
      }
      lastStationaryIndex = i;
      jitterStreak = 0;
    } else if (clusterStartIndex !== -1) {
      const anchor = allPoints[clusterStartIndex];
      const distFromAnchorM = haversineDistance(anchor.lat, anchor.lon, pt.lat, pt.lon);
      if (pt.speedKmh <= 5.5 && distFromAnchorM <= 35 && jitterStreak < 2) {
        jitterStreak++;
      } else {
        finalizeCluster(clusterStartIndex, lastStationaryIndex);
        clusterStartIndex = -1;
        lastStationaryIndex = -1;
        jitterStreak = 0;
      }
    }
  }

  // Check tail cluster if ride ended stationary
  if (clusterStartIndex !== -1) {
    finalizeCluster(clusterStartIndex, lastStationaryIndex >= clusterStartIndex ? lastStationaryIndex : allPoints.length - 1);
  }

  // Merge stops within 150m of each other ONLY if they are also close in route progress (< 2.5 km)
  // This preserves separate outbound and return stops at the same petrol station or food stall
  const mergedStops: typeof rawStops = [];
  rawStops.forEach(candidate => {
    const existing = mergedStops.find(
      s => haversineDistance(s.lat, s.lon, candidate.lat, candidate.lon) < 150 &&
           Math.abs(s.distanceKm - candidate.distanceKm) < 2.5
    );
    if (existing) {
      existing.durationSeconds = Math.max(existing.durationSeconds, candidate.durationSeconds);
    } else {
      mergedStops.push({ ...candidate });
    }
  });

  // Convert to formatted PitStops with clear categorization
  const pitStops: PitStop[] = mergedStops.map((stop, idx) => {
    let category: PitStop['category'] = 'rest';
    let label = 'Rest Break';

    if (stop.durationSeconds >= 1800) {
      category = 'dhaba';
      label = 'Meal / Extended Break';
    } else if (stop.durationSeconds >= 600) {
      category = 'rest';
      label = 'Stationary Halt';
    } else {
      category = 'rest';
      label = 'Quick Stop';
    }

    if (stop.ele !== null && elevMaxM !== null && stop.ele >= elevMaxM - 35) {
      category = 'scenic';
      label = 'Highpoint Stop';
    }

    const startMillis = parseSafeTimestampMs(stop.startTime);
    const endMillis =
      startMillis !== null && Number.isFinite(stop.durationSeconds)
        ? startMillis + stop.durationSeconds * 1000
        : null;
    const stopEndTime =
      endMillis !== null && Math.abs(endMillis) <= 8.64e15
        ? new Date(endMillis).toISOString()
        : null;

    return {
      id: `stop-${idx + 1}`,
      category,
      name: `${label} (${Math.round(stop.durationSeconds / 60)}m)`,
      notes: 'Auto-detected gap in activity (>5 min). Tap to categorize.',
      lat: stop.lat,
      lon: stop.lon,
      ele: stop.ele,
      startTime: stop.startTime,
      endTime: stopEndTime,
      durationSeconds: stop.durationSeconds,
      segmentIndex: stop.segmentIndex,
      distanceKm: stop.distanceKm,
      isAutoDetected: true,
    };
  });

  // Parse explicit GPX waypoints (<wpt>) so user-marked stops during live rides or imported files are never lost
  const wptEls = Array.from(doc.querySelectorAll('wpt'));
  const explicitWaypoints: PitStop[] = [];
  wptEls.forEach((wptEl, idx) => {
    const rawLat = wptEl.getAttribute('lat');
    const rawLon = wptEl.getAttribute('lon');
    if (rawLat === null || rawLon === null) return;
    const lat = parseFloat(rawLat);
    const lon = parseFloat(rawLon);
    if (isNaN(lat) || isNaN(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return;

    const nameEl = wptEl.querySelector('name');
    const name = nameEl?.textContent?.trim() || `Waypoint #${idx + 1}`;

    const descEl = wptEl.querySelector('desc') || wptEl.querySelector('cmt');
    const notes = descEl?.textContent?.trim() || '';

    const eleEl = wptEl.querySelector('ele');
    const ele = eleEl && eleEl.textContent ? parseFloat(eleEl.textContent) : null;

    const timeEl = wptEl.querySelector('time');
    const time = timeEl?.textContent?.trim() || null;

    // Detect category from name or desc
    const lower = (name + ' ' + notes).toLowerCase();
    let category: PitStop['category'] = 'other';
    if (lower.includes('chai') || lower.includes('tea') || lower.includes('coffee')) category = 'chai';
    else if (lower.includes('fuel') || lower.includes('petrol') || lower.includes('gas') || lower.includes('station')) category = 'fuel';
    else if (lower.includes('dhaba') || lower.includes('food') || lower.includes('lunch') || lower.includes('breakfast') || lower.includes('meal') || lower.includes('hotel') || lower.includes('restaurant')) category = 'dhaba';
    else if (lower.includes('photo') || lower.includes('view') || lower.includes('scenic') || lower.includes('camera') || lower.includes('ghat') || lower.includes('pass')) category = 'scenic';
    else if (lower.includes('mechanic') || lower.includes('puncture') || lower.includes('repair') || lower.includes('service')) category = 'mechanic';
    else if (lower.includes('rest') || lower.includes('break') || lower.includes('stop')) category = 'rest';
    else if (lower.includes('traffic') || lower.includes('toll')) category = 'traffic';

    // Find nearest track point to determine distance along route
    let minD = Infinity;
    let nearestDistKm = 0;
    let nearestSegIdx = 0;
    for (const p of allPoints) {
      const d = haversineDistance(lat, lon, p.lat, p.lon);
      if (d < minD) {
        minD = d;
        nearestDistKm = p.distanceFromStartKm;
        nearestSegIdx = p.segmentIndex;
      }
    }

    explicitWaypoints.push({
      id: `wpt-${idx + 1}-${Math.round(lat * 1000)}`,
      category,
      name,
      notes: notes || 'User tagged waypoint in GPX.',
      lat,
      lon,
      ele,
      startTime: time,
      durationSeconds: 0,
      segmentIndex: nearestSegIdx,
      distanceKm: Math.round(nearestDistKm * 10) / 10,
      isAutoDetected: false,
    });
  });

  // Merge explicit waypoints with auto-detected stops (prefer user waypoint label if within 250m)
  const combinedPitStops: PitStop[] = [...pitStops];
  explicitWaypoints.forEach(wpt => {
    const existing = combinedPitStops.find(
      s => haversineDistance(s.lat, s.lon, wpt.lat, wpt.lon) < 250
    );
    if (existing) {
      existing.name = wpt.name;
      existing.category = wpt.category;
      if (wpt.notes) existing.notes = wpt.notes;
      existing.isAutoDetected = false;
    } else {
      combinedPitStops.push(wpt);
    }
  });

  combinedPitStops.sort((a, b) => a.distanceKm - b.distanceKm);

  // Detect Peak Speed Zones, filtering isolated 1-point GPS multipath spikes
  const speedCandidates = allPoints
    .map((pt, idx) => ({ pt, idx }))
    .filter(({ pt, idx }) => {
      if (pt.speedKmh <= 20) return false;
      if (idx > 0 && idx < allPoints.length - 1) {
        const prev = allPoints[idx - 1];
        const next = allPoints[idx + 1];
        if (prev.segmentIndex === pt.segmentIndex && next.segmentIndex === pt.segmentIndex) {
          const maxNeighbor = Math.max(prev.speedKmh, next.speedKmh);
          if (maxNeighbor < pt.speedKmh * 0.55 && pt.speedKmh - maxNeighbor > 35) {
            return false;
          }
        }
      }
      return true;
    })
    .sort((a, b) => b.pt.speedKmh - a.pt.speedKmh);

  const speedTraps: SpeedTrap[] = [];
  for (const { pt } of speedCandidates) {
    if (speedTraps.length >= 5) break;
    // ensure at least 1.5km spacing between speed peaks
    const tooClose = speedTraps.some(
      trap => Math.abs(trap.distanceKm - pt.distanceFromStartKm) < 1.5
    );
    if (!tooClose) {
      const rank = `#${speedTraps.length + 1}`;
      speedTraps.push({
        position: rank,
        speedKmh: Math.round(pt.speedKmh * 10) / 10,
        lat: pt.lat,
        lon: pt.lon,
        ele: pt.ele,
        time: pt.time,
        distanceKm: Math.round(pt.distanceFromStartKm * 10) / 10,
        deltaLabel: speedTraps.length === 0 ? 'Peak Speed' : `-${(speedTraps[0].speedKmh - pt.speedKmh).toFixed(1)} km/h`,
      });
    }
  }

  // Generate Strava-style distance splits in a single O(N) pass (e.g. 25km intervals, or 10km if < 60km)
  const splitIntervalKm = totalDistanceKm > 60 ? 25 : 10;
  const splits: RideSplit[] = [];
  let splitStartKm = 0;
  let splitNum = 1;
  let splitCursorStart = 0;

  while (splitStartKm < totalDistanceKm) {
    const splitEndKm = Math.min(totalDistanceKm, splitStartKm + splitIntervalKm);
    while (splitCursorStart < allPoints.length && allPoints[splitCursorStart].distanceFromStartKm < splitStartKm) {
      splitCursorStart++;
    }
    let splitCursorEnd = splitCursorStart;
    while (splitCursorEnd < allPoints.length && allPoints[splitCursorEnd].distanceFromStartKm <= splitEndKm) {
      splitCursorEnd++;
    }

    if (splitCursorEnd - splitCursorStart >= 2) {
      let splitMovingSec = 0;
      let splitMovingDistKm = 0;
      const eleValues: Array<number | null> = [allPoints[splitCursorStart].ele];
      for (let s = splitCursorStart + 1; s < splitCursorEnd; s++) {
        const p1 = allPoints[s - 1];
        const p2 = allPoints[s];
        eleValues.push(p2.ele);
        if (p1.segmentIndex === p2.segmentIndex) {
          const segKm = Math.max(0, p2.distanceFromStartKm - p1.distanceFromStartKm);
          const dt = getSafeElapsedSeconds(p1.time, p2.time);
          if (dt !== null && p2.speedKmh > 2.5 && dt <= 300) {
            splitMovingSec += dt;
            splitMovingDistKm += segKm;
          }
        }
      }
      const { gain: splitGainM } = calculateHysteresisElevation(eleValues, 2.5);
      const actualDistKm = Math.max(
        0,
        allPoints[splitCursorEnd - 1].distanceFromStartKm - allPoints[splitCursorStart].distanceFromStartKm
      );
      const dist = actualDistKm > 0 ? actualDistKm : (splitEndKm - splitStartKm);
      const speedDistKm = splitMovingDistKm > 0 ? splitMovingDistKm : dist;
      const avgSpd = splitMovingSec > 0 ? speedDistKm / (splitMovingSec / 3600) : 0;

      splits.push({
        splitIndex: splitNum,
        label: `km ${splitStartKm.toFixed(0)} – ${splitEndKm.toFixed(0)}`,
        distanceKm: Math.round(dist * 10) / 10,
        movingTimeSeconds: Math.round(splitMovingSec),
        avgSpeedKmh: Math.round(avgSpd * 10) / 10,
        elevGainM: Math.round(splitGainM),
      });
      splitNum++;
    }
    splitStartKm = splitEndKm;
  }

  // Calculate bounding box safely
  let boundingBox: RideAnalysis['boundingBox'] = undefined;
  if (allPoints.length > 0) {
    let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
    for (const p of allPoints) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lon < minLon) minLon = p.lon;
      if (p.lon > maxLon) maxLon = p.lon;
    }
    boundingBox = { minLat, maxLat, minLon, maxLon };
  }

  const activityType = guessActivity(movingAvgSpeedKmh, maxSpeedKmh, totalDistanceKm);

  return {
    name: trackName,
    points: allPoints,
    segments,
    totalDistanceKm,
    totalDurationSeconds,
    movingTimeSeconds,
    stoppedTimeSeconds,
    overallAvgSpeedKmh,
    movingAvgSpeedKmh,
    maxSpeedKmh,
    elevGainM,
    elevLossM,
    elevMinM,
    elevMaxM,
    elevStartM: allPoints.length > 0 ? (allPoints[0].ele ?? null) : null,
    elevEndM: allPoints.length > 0 ? (allPoints[allPoints.length - 1].ele ?? null) : null,
    startTime,
    endTime,
    avgSatellites,
    maxSatellites,
    bestHdop,
    maxEstimatedLean,
    pitStops: combinedPitStops,
    speedTraps,
    splits,
    boundingBox,
    activityType,
  };
}

export function guessActivity(avgKmh: number, maxKmh: number, totalDistanceKm: number = 0): {
  label: string;
  emoji: string;
  category: 'walking' | 'cycling' | 'motorbike' | 'racing';
} {
  if (maxKmh > 130 || avgKmh > 75) {
    return { label: 'High-Speed Track', emoji: '🏎️', category: 'racing' };
  }
  // Account for slow technical ADV / mountain ghat motorcycling where avg < 24 km/h
  if (avgKmh >= 24 || maxKmh > 44 || (avgKmh >= 15 && totalDistanceKm >= 25)) {
    return { label: 'Motorbike / Vehicle', emoji: '🏍️', category: 'motorbike' };
  }
  if (avgKmh >= 8 || maxKmh > 16) {
    return { label: 'Cycling Ride', emoji: '🚴', category: 'cycling' };
  }
  return { label: 'Walking / Hike', emoji: '🚶', category: 'walking' };
}
