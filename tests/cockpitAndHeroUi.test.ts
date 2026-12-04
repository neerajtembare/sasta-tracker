import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { installDomShim, resetTestEnvironment } from './domShim.ts';

installDomShim();

import { HeroTelemetry } from '../src/features/analysis/HeroTelemetry.tsx';
import { LiveCockpitLogger } from '../src/features/cockpit/LiveCockpitLogger.tsx';
import { ConvoyBottomStrip } from '../src/features/crew/ConvoyBottomStrip.tsx';
import { CalloutBanner } from '../src/features/crew/CalloutBanner.tsx';
import { AppDrawer } from '../src/features/crew/AppDrawer.tsx';
import { Navbar } from '../src/app/Navbar.tsx';
import { advanceTurnNavigation, createInitialTurnNavigatorState } from '../src/features/routes/turnNavigator.ts';
import type { RideAnalysis } from '../src/shared/types.ts';
import type { GPSControls, GPSState } from '../src/features/cockpit/useGPS.ts';

function makeSampleAnalysis(): RideAnalysis {
  return {
    name: 'Sunday Twisties',
    points: [
      {
        lat: 18.5204,
        lon: 73.8567,
        ele: 560,
        time: '2026-04-01T06:00:00.000Z',
        speed: 12,
        speedKmh: 43.2,
        bearing: 90,
        sat: 10,
        hdop: 1.0,
        vdop: 1.2,
        pdop: 1.4,
        geoidheight: null,
        segmentIndex: 0,
        distanceFromStartKm: 0,
        estimatedLeanAngle: 12,
      },
      {
        lat: 18.5304,
        lon: 73.8667,
        ele: 580,
        time: '2026-04-01T06:10:00.000Z',
        speed: 18,
        speedKmh: 64.8,
        bearing: 90,
        sat: 11,
        hdop: 0.9,
        vdop: 1.1,
        pdop: 1.3,
        geoidheight: null,
        segmentIndex: 0,
        distanceFromStartKm: 1.5,
        estimatedLeanAngle: 24,
      },
    ],
    segments: [],
    totalDistanceKm: 1.5,
    totalDurationSeconds: 600,
    movingTimeSeconds: 600,
    stoppedTimeSeconds: 0,
    overallAvgSpeedKmh: 9.0,
    movingAvgSpeedKmh: 54.0,
    maxSpeedKmh: 64.8,
    elevGainM: 20,
    elevLossM: 0,
    elevMinM: 560,
    elevMaxM: 580,
    elevStartM: 560,
    elevEndM: 580,
    startTime: '2026-04-01T06:00:00.000Z',
    endTime: '2026-04-01T06:10:00.000Z',
    avgSatellites: 10,
    maxSatellites: 11,
    bestHdop: 0.9,
    maxEstimatedLean: 24,
    pitStops: [],
    speedTraps: [],
  };
}

function makeStubGpsState(): GPSState {
  return {
    currentCoords: { lat: 18.5204, lon: 73.8567 },
    currentSpeedKmh: 48,
    maxRecordedSpeed: 72,
    currentHeading: 90,
    currentAltitude: 560,
    gpsAccuracy: 6,
    leanAngle: 5,
    pitchAngle: 1,
    rawRoll: 5,
    rawPitch: 1,
    gForceLateral: 0.1,
    maxLeftLean: 18,
    maxRightLean: 21,
    isGyroCalibrated: true,
    elapsedSeconds: 300,
    movingSeconds: 290,
    stoppedSeconds: 10,
    totalDistanceMeters: 3500,
    pointsCount: 45,
    markedWaypoints: [],
    isRecording: true,
    isPaused: false,
    gpsError: null,
    wakeLockActive: true,
    isTrackingActive: true,
    tareOffset: 0,
    mountMode: 'handlebar',
    mountOrientation: 'auto',
  };
}

function makeStubGpsControls(): GPSControls {
  return {
    startNewRecording: () => {},
    pauseRecording: () => {},
    resumeRecording: () => {},
    stopAndGetPoints: () => [],
    markWaypoint: () => true,
    handleTareAngle: async () => {},
    handleResetTare: () => {},
    setMountMode: async () => {},
    setMountOrientation: () => {},
    setIsRecording: () => {},
    hasRecoverableRide: false,
    recoverableData: null,
    handleResumeSession: () => {},
    handleDiscardSession: () => {},
    voiceFeedbackEnabled: true,
    setVoiceFeedbackEnabled: () => {},
    getCurrentPoints: () => [],
    startGpsTracking: () => {},
    stopGpsTracking: () => {},
    toggleGpsTracking: () => {},
    retryGpsWatch: () => {},
  };
}

test('HeroTelemetry renders Compare button visibly on mobile viewports without hidden sm:flex', () => {
  resetTestEnvironment();
  const html = renderToStaticMarkup(
    React.createElement(HeroTelemetry, {
      analysis: makeSampleAnalysis(),
      onOpenCompare: () => {},
      theme: 'dark',
    })
  );

  const compareMatch = html.match(/<button[^>]*id="btn-hero-compare"[^>]*>/);
  assert.ok(compareMatch, 'Expected #btn-hero-compare button to render');
  assert.ok(
    !compareMatch[0].includes('hidden sm:flex'),
    `Expected #btn-hero-compare to remain visible below sm breakpoint, got: ${compareMatch[0]}`
  );
  assert.ok(html.includes('Compare'), 'Expected Compare label inside HeroTelemetry');
});

test('LiveCockpitLogger allows setting and directly changing Google Maps destination mid-ride', () => {
  resetTestEnvironment();

  const htmlWithoutRoute = renderToStaticMarkup(
    React.createElement(LiveCockpitLogger, {
      onRideRecorded: () => {},
      isRecording: true,
      setIsRecording: () => {},
      gps: makeStubGpsState(),
      controls: makeStubGpsControls(),
      activeRoute: null,
      onClearActiveRoute: () => {},
      onOpenGoogleMapsImport: () => {},
    })
  );

  assert.ok(
    htmlWithoutRoute.includes('aria-label="Set Destination Target from Google Maps"'),
    'Expected Set Destination button when no route is active'
  );

  const htmlWithRoute = renderToStaticMarkup(
    React.createElement(LiveCockpitLogger, {
      onRideRecorded: () => {},
      isRecording: true,
      setIsRecording: () => {},
      gps: makeStubGpsState(),
      controls: makeStubGpsControls(),
      activeRoute: makeSampleAnalysis(),
      onClearActiveRoute: () => {},
      onOpenGoogleMapsImport: () => {},
    })
  );

  assert.ok(
    htmlWithRoute.includes('aria-label="Change Destination Target from Google Maps"'),
    'Expected Change Destination button even when activeRoute is already loaded'
  );
  assert.ok(
    htmlWithRoute.includes('aria-label="Cancel Route Target"'),
    'Expected Cancel Route Target button alongside Change Destination'
  );

  // Verify Turn-by-Turn banner renders when turnSteps are present on activeRoute
  const routeWithTurns: RideAnalysis = {
    ...makeSampleAnalysis(),
    turnSteps: [
      {
        instruction: 'Head out on Paud Rd',
        distanceMeters: 400,
        durationSeconds: 30,
        name: 'Paud Rd',
        type: 'depart',
        location: [73.8567, 18.5204],
      },
      {
        instruction: 'Turn right onto Mulshi Rd',
        distanceMeters: 1100,
        durationSeconds: 75,
        name: 'Mulshi Rd',
        type: 'turn',
        modifier: 'right',
        location: [73.8605, 18.5204],
      },
      {
        instruction: 'Arrive at destination',
        distanceMeters: 0,
        durationSeconds: 0,
        name: '',
        type: 'arrive',
        location: [73.8667, 18.5304],
      },
    ],
  };

  const navStep = advanceTurnNavigation(
    createInitialTurnNavigatorState(routeWithTurns),
    routeWithTurns,
    { lat: 18.5204, lon: 73.8567, speedKmh: 48, accuracy: 6 }
  );

  const htmlWithTurns = renderToStaticMarkup(
    React.createElement(LiveCockpitLogger, {
      onRideRecorded: () => {},
      isRecording: true,
      setIsRecording: () => {},
      gps: makeStubGpsState(),
      controls: makeStubGpsControls(),
      activeRoute: routeWithTurns,
      turnNavigation: {
        guidance: navStep.guidance,
        isNavVoiceMuted: false,
        isRerouting: false,
        toggleNavVoiceMuted: () => {},
        triggerReroute: async () => {},
      },
      onClearActiveRoute: () => {},
      onOpenGoogleMapsImport: () => {},
    })
  );

  assert.ok(htmlWithTurns.includes('data-testid="turn-nav-banner"'), 'Expected TurnNavBanner inside Cockpit');
  assert.ok(htmlWithTurns.includes('Turn right onto Mulshi Rd'), 'Expected active turn instruction inside Cockpit');
  assert.ok(htmlWithTurns.includes('aria-label="Mute turn voice alerts"'), 'Expected voice mute button inside TurnNavBanner');

  // Verify compact TurnNavBanner also renders inside ConvoyBottomStrip on Live Map
  const stripHtml = renderToStaticMarkup(
    React.createElement(ConvoyBottomStrip, {
      members: [],
      isConnected: true,
      isOnRadar: true,
      myLocation: { lat: 18.5204, lon: 73.8567 },
      riderName: 'Neeraj',
      activeRoute: routeWithTurns,
      turnNavigation: {
        guidance: navStep.guidance,
        isNavVoiceMuted: false,
        isRerouting: false,
        toggleNavVoiceMuted: () => {},
        triggerReroute: async () => {},
      },
      onTriggerSos: () => {},
      onClearActiveRoute: () => {},
    })
  );

  assert.ok(stripHtml.includes('data-testid="turn-nav-banner"'), 'Expected compact TurnNavBanner inside ConvoyBottomStrip');
  assert.ok(stripHtml.includes('Turn right onto Mulshi Rd'), 'Expected active turn instruction inside ConvoyBottomStrip');
});

test('Cockpit and Convoy render dynamic imperial unit labels cleanly without hardcoded km/km/h mismatches', () => {
  resetTestEnvironment();

  const imperialCockpit = renderToStaticMarkup(
    React.createElement(LiveCockpitLogger, {
      onRideRecorded: () => {},
      isRecording: true,
      setIsRecording: () => {},
      gps: makeStubGpsState(),
      controls: makeStubGpsControls(),
      unitSystem: 'imperial',
    })
  );
  assert.ok(imperialCockpit.includes('>mph<'), 'Expected imperial speed unit in cockpit');
  assert.ok(imperialCockpit.includes('>mi<'), 'Expected imperial distance unit in cockpit');
  assert.ok(!imperialCockpit.includes('>km/h<'), 'Did not expect hardcoded km/h speed readout under imperial mode');
  assert.ok(!imperialCockpit.includes('>km<'), 'Did not expect hardcoded km distance readout under imperial mode');

  const imperialStrip = renderToStaticMarkup(
    React.createElement(ConvoyBottomStrip, {
      members: [],
      isConnected: false,
      isOnRadar: false,
      isRecording: true,
      recordedDistanceMeters: 5000,
      myLocation: { lat: 18.5204, lon: 73.8567 },
      riderName: 'Neeraj',
      unitSystem: 'imperial',
      onTriggerSos: () => {},
    })
  );
  assert.ok(imperialStrip.includes('3.1 mi'), `Expected 3.1 mi in imperial ConvoyBottomStrip, got: ${imperialStrip}`);
});

test('CalloutBanner deduplicates dismiss buttons and AppDrawer + Navbar expose Route Import and Mobile Help', () => {
  resetTestEnvironment();

  const calloutHtml = renderToStaticMarkup(
    React.createElement(CalloutBanner, {
      callout: {
        id: 'c1',
        riderId: 'r2',
        riderName: 'Vikram',
        title: 'FUEL STOP',
        message: 'Pulling into pump',
        icon: '⛽',
        color: '#f59e0b',
        timestamp: Date.now(),
      },
      onDismiss: () => {},
    })
  );
  assert.ok(calloutHtml.includes('Acknowledge and dismiss callout'));
  assert.ok(!calloutHtml.includes('Dismiss notification'), 'Expected redundant adjacent dismiss button removed');

  const drawerHtml = renderToStaticMarkup(
    React.createElement(AppDrawer, {
      isOpen: true,
      onClose: () => {},
      theme: 'dark',
      riderName: 'Neeraj',
      myColor: '#00f0ff',
      onOpenRides: () => {},
      onOpenCockpit: () => {},
      onOpenRouteImport: () => {},
      onOpenFaq: () => {},
      isOnRadar: true,
      isTrackingActive: true,
    })
  );
  assert.ok(drawerHtml.includes('Import Google Maps Route'));
  assert.ok(drawerHtml.includes('Help, GPS Guide &amp; FAQ'));
  assert.ok(!drawerHtml.includes('Invite Squad via WhatsApp'), 'Expected WhatsApp invite only in ConvoyBottomStrip');

  const navHtml = renderToStaticMarkup(
    React.createElement(Navbar, {
      currentTab: 'home',
      setCurrentTab: () => {},
      isRecordingLive: false,
      hasActiveRide: false,
      theme: 'dark',
      onOpenSettings: () => {},
    })
  );
  assert.ok(navHtml.includes('id="btn-open-faq-mobile"'), 'Expected mobile Help shortcut button in Navbar');
});
