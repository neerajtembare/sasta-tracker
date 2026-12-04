import test from 'node:test';
import assert from 'node:assert/strict';
import { installDomShim, resetTestEnvironment } from './domShim.ts';

installDomShim();

import { formatManeuverInstruction, generateRoadRoute } from '../src/features/routes/routeGenerator.ts';
import {
  advanceTurnNavigation,
  createInitialTurnNavigatorState,
  formatEtaCompact,
  formatTurnDistanceCompact,
  getInitialTargetStepIndex,
  getNavVoiceMutedPref,
  setNavVoiceMutedPref,
} from '../src/features/routes/turnNavigator.ts';
import type { RideAnalysis, RouteTurnStep } from '../src/shared/types.ts';

function makeTurnRoute(): RideAnalysis {
  // Straight east road segments near Pune:
  // Origin: (18.5200, 73.8500) -> Turn1 (+0.008 deg lon ≈ 793 m east) -> Dest (+0.005 deg north ≈ 556 m)
  const turnSteps: RouteTurnStep[] = [
    {
      instruction: 'Head out on Paud Road',
      distanceMeters: 793,
      durationSeconds: 60,
      name: 'Paud Road',
      type: 'depart',
      location: [73.8500, 18.5200],
      cumulativeDistanceKm: 0,
    },
    {
      instruction: 'Turn left onto Senapati Bapat Rd',
      distanceMeters: 556,
      durationSeconds: 45,
      name: 'Senapati Bapat Rd',
      type: 'turn',
      modifier: 'left',
      location: [73.8580, 18.5200],
      cumulativeDistanceKm: 0.793,
    },
    {
      instruction: 'Arrive at destination',
      distanceMeters: 0,
      durationSeconds: 0,
      name: '',
      type: 'arrive',
      location: [73.8580, 18.5250],
      cumulativeDistanceKm: 1.349,
    },
  ];

  return {
    name: 'SB Road Loop',
    points: [
      {
        lat: 18.5200, lon: 73.8500, ele: 560, time: '2026-04-01T06:00:00Z',
        speed: 0, speedKmh: 0, bearing: 90, sat: 12, hdop: 1, vdop: 1, pdop: 1,
        geoidheight: null, segmentIndex: 0, distanceFromStartKm: 0,
      },
      {
        lat: 18.5200, lon: 73.8580, ele: 560, time: '2026-04-01T06:01:00Z',
        speed: 0, speedKmh: 0, bearing: 0, sat: 12, hdop: 1, vdop: 1, pdop: 1,
        geoidheight: null, segmentIndex: 0, distanceFromStartKm: 0.793,
      },
      {
        lat: 18.5250, lon: 73.8580, ele: 560, time: '2026-04-01T06:01:45Z',
        speed: 0, speedKmh: 0, bearing: 0, sat: 12, hdop: 1, vdop: 1, pdop: 1,
        geoidheight: null, segmentIndex: 0, distanceFromStartKm: 1.349,
      },
    ],
    segments: [],
    totalDistanceKm: 1.35,
    totalDurationSeconds: 105,
    movingTimeSeconds: 105,
    stoppedTimeSeconds: 0,
    overallAvgSpeedKmh: 46,
    movingAvgSpeedKmh: 46,
    maxSpeedKmh: 0,
    elevGainM: 0,
    elevLossM: 0,
    elevMinM: 0,
    elevMaxM: 0,
    elevStartM: 0,
    elevEndM: 0,
    startTime: '2026-04-01T06:00:00Z',
    endTime: '2026-04-01T06:01:45Z',
    avgSatellites: 12,
    maxSatellites: 12,
    bestHdop: 1.0,
    maxEstimatedLean: 0,
    pitStops: [],
    speedTraps: [],
    turnSteps,
    isFallbackStraightLine: false,
  };
}

test('formatManeuverInstruction formats OSRM maneuvers and roundabouts clearly', () => {
  assert.equal(formatManeuverInstruction('depart', undefined, 'MG Road'), 'Head out on MG Road');
  assert.equal(formatManeuverInstruction('turn', 'right', 'Paud Rd'), 'Turn right onto Paud Rd');
  assert.equal(
    formatManeuverInstruction('roundabout', 'right', 'NH48', 2),
    'Take exit 2 at roundabout onto NH48'
  );
  assert.equal(formatManeuverInstruction('fork', 'slight left', 'Bypass'), 'Keep left at fork onto Bypass');
  assert.equal(formatManeuverInstruction('arrive', undefined, ''), 'Arrive at destination');
});

test('generateRoadRoute preserves turnSteps across OSRM legs and straight-line fallback avoids double distance', async () => {
  const origFetch = globalThis.fetch;
  try {
    (globalThis as any).fetch = async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        code: 'Ok',
        distance: 1349,
        duration: 105,
        routes: [
          {
            distance: 1349,
            duration: 105,
            geometry: {
              coordinates: [
                [73.8500, 18.5200],
                [73.8580, 18.5200],
                [73.8580, 18.5250],
              ],
            },
            legs: [
              {
                steps: [
                  {
                    distance: 793,
                    duration: 60,
                    name: 'Paud Road',
                    maneuver: { type: 'depart', location: [73.8500, 18.5200] },
                  },
                  {
                    distance: 556,
                    duration: 45,
                    name: 'Senapati Bapat Rd',
                    maneuver: { type: 'turn', modifier: 'left', location: [73.8580, 18.5200] },
                  },
                  {
                    distance: 0,
                    duration: 0,
                    name: '',
                    maneuver: { type: 'arrive', location: [73.8580, 18.5250] },
                  },
                ],
              },
            ],
          },
        ],
      }),
    });

    const res = await generateRoadRoute(
      { lat: 18.5200, lon: 73.8500 },
      { lat: 18.5250, lon: 73.8580, name: 'Finish Pin' }
    );
    assert.equal(res.isFallbackStraightLine, false);
    assert.equal(res.analysis.turnSteps?.length, 3);
    assert.equal(res.analysis.turnSteps?.[1].instruction, 'Turn left onto Senapati Bapat Rd');
    assert.equal(res.analysis.turnSteps?.[2].cumulativeDistanceKm, 1.349);

    // Offline straight-line fallback must not double remaining distance when single arrive step is targeted
    (globalThis as any).fetch = async () => {
      throw new Error('offline');
    };
    const fallback = await generateRoadRoute(
      { lat: 18.5200, lon: 73.8500 },
      { lat: 18.5250, lon: 73.8580, name: 'Finish Pin' }
    );
    assert.equal(fallback.isFallbackStraightLine, true);
    assert.equal(fallback.analysis.turnSteps?.length, 1);
    const navRes = advanceTurnNavigation(
      createInitialTurnNavigatorState(fallback.analysis),
      fallback.analysis,
      { lat: 18.5200, lon: 73.8500, speedKmh: 40, accuracy: 5 }
    );
    assert.ok(navRes.guidance);
    assert.ok(
      Math.abs(navRes.guidance.remainingRouteKm - fallback.analysis.totalDistanceKm) <= 0.15,
      `Expected ~${fallback.analysis.totalDistanceKm} km remaining, got ${navRes.guidance.remainingRouteKm}`
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('advanceTurnNavigation skips depart, deduplicates TTS cues, advances turns, and requires sustained off-route fixes', () => {
  const route = makeTurnRoute();
  assert.equal(getInitialTargetStepIndex(route.turnSteps!), 1);

  let state = createInitialTurnNavigatorState(route);

  // 1. At origin (~793 m from turn 1), before approach threshold -> no speech yet
  let step = advanceTurnNavigation(state, route, {
    lat: 18.5200, lon: 73.8500, speedKmh: 40, accuracy: 8,
  });
  state = step.state;
  assert.equal(step.guidance?.targetStepIndex, 1);
  assert.equal(step.guidance?.spokenCue, null);
  assert.equal(step.guidance?.isOffRoute, false);

  // 2. Approaching turn 1 (~295 m away) -> fires approach TTS once
  step = advanceTurnNavigation(state, route, {
    lat: 18.5200, lon: 73.8552, speedKmh: 40, accuracy: 8,
  });
  state = step.state;
  assert.ok(step.guidance?.spokenCue?.startsWith('In '), `Expected approach cue, got: ${step.guidance?.spokenCue}`);

  // Subsequent tick still in approach range must not repeat approach cue
  step = advanceTurnNavigation(state, route, {
    lat: 18.5200, lon: 73.8556, speedKmh: 40, accuracy: 8,
  });
  state = step.state;
  assert.equal(step.guidance?.spokenCue, null);

  // 3. Inside action zone (~60 m before turn 1) -> fires action TTS
  step = advanceTurnNavigation(state, route, {
    lat: 18.5200, lon: 73.8574, speedKmh: 40, accuracy: 8,
  });
  state = step.state;
  assert.equal(step.guidance?.spokenCue, 'Turn left onto Senapati Bapat Rd');

  // 4. Inaccurate fix (>65 m) off to the side should NOT skip steps or trigger off-route
  step = advanceTurnNavigation(state, route, {
    lat: 18.5250, lon: 73.8500, speedKmh: 40, accuracy: 120,
  });
  state = step.state;
  assert.equal(step.guidance?.targetStepIndex, 1);
  assert.equal(step.guidance?.isOffRoute, false);

  // 5. Completing turn 1 (~15 m from corner) advances to step 2 (arrive)
  step = advanceTurnNavigation(state, route, {
    lat: 18.5201, lon: 73.8580, speedKmh: 35, accuracy: 6,
  });
  state = step.state;
  assert.equal(step.guidance?.targetStepIndex, 2);
  assert.equal(step.guidance?.currentStep.type, 'arrive');

  // 6. Off-route needs 3 consecutive fixes >120 m off polyline
  const offPt = { lat: 18.5220, lon: 73.8620, speedKmh: 40, accuracy: 6 }; // ~420 m east of polyline
  step = advanceTurnNavigation(state, route, offPt);
  state = step.state;
  assert.equal(step.guidance?.isOffRoute, false);
  step = advanceTurnNavigation(state, route, offPt);
  state = step.state;
  assert.equal(step.guidance?.isOffRoute, false);
  step = advanceTurnNavigation(state, route, offPt);
  state = step.state;
  assert.equal(step.guidance?.isOffRoute, true);
  assert.ok((step.guidance?.offRouteMeters || 0) > 120);

  // Returning onto polyline clears off-route and arriving finishes route once
  step = advanceTurnNavigation(state, route, {
    lat: 18.5249, lon: 73.8580, speedKmh: 15, accuracy: 5,
  });
  state = step.state;
  assert.equal(step.guidance?.isOffRoute, false);
  assert.equal(step.guidance?.arrived, true);
  assert.equal(step.guidance?.spokenCue, 'You have arrived at your destination.');

  // Repeating at destination does not re-announce arrival
  step = advanceTurnNavigation(state, route, {
    lat: 18.5250, lon: 73.8580, speedKmh: 0, accuracy: 5,
  });
  assert.equal(step.guidance?.spokenCue, null);
});

test('distance/ETA formatting and nav voice mute preference persist safely', () => {
  resetTestEnvironment();
  assert.equal(getNavVoiceMutedPref(), false);
  setNavVoiceMutedPref(true);
  assert.equal(getNavVoiceMutedPref(), true);

  assert.equal(formatTurnDistanceCompact(348, 'metric'), '350 m');
  assert.equal(formatTurnDistanceCompact(1460, 'metric'), '1.5 km');
  assert.equal(formatTurnDistanceCompact(160, 'imperial'), '525 ft');
  assert.equal(formatTurnDistanceCompact(3219, 'imperial'), '2.0 mi');
  assert.equal(formatEtaCompact(45), '1 min');
  assert.equal(formatEtaCompact(4500), '1h 15m');
});
