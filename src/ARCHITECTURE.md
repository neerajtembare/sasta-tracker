# ThrottleLog Source Directory Index (`src/`)

Every file in `src/` belongs to a single domain folder so active features and dependencies stay explicit.

## Entry & App Shell
- `src/main.tsx` — React DOM mount wrapped in `ErrorBoundary`
- `src/App.tsx` — Root state coordinator (tabs, LIFO modal stack, GPS + Crew hooks, active ride lifecycle)
- `src/index.css` — Tailwind CSS v4 theme, safe-area inset variables, landscape dock layout rules
- `src/app/`
  - `Navbar.tsx` — Top navigation bar for Dashboard, Map, Cockpit, Rides, Help, and Settings
  - `AppSecondaryNav.tsx` — Mobile portrait bottom tabs & mobile landscape handlebar thumb rail
  - `AppAnalysisView.tsx` — Saved rides library and post-ride telemetry sub-tabs
  - `AppModalHost.tsx` — Central modal mount & lazy-loaded dialog registry
  - `ErrorBoundary.tsx` — Crash-safe fallback boundary

## Feature Modules (`src/features/`)
- `src/features/cockpit/` — **Live Riding, Sensors & Crash Detection**
  - `LiveCockpitLogger.tsx` — Real-time speedometer, lean angle, timer, PTT, and SOS controls
  - `GroupRideHud.tsx` — Compact squad status overlay inside cockpit
  - `Gyro3DVisualizer.tsx` — Live 3D lean / pitch indicator and calibration controls
  - `CrashAlertModal.tsx` — Countdown SOS modal on high-G impact + speed drop
  - `useGPS.ts` — Dual Web + Native Foreground GPS/sensor fusion hook & IDB live recovery
  - `gyro3d.ts` — Auto-orienting 3D gravity/gyro lean math and GPS centrifugal blend
  - `crashDetection.ts` — Multi-axis G-force + post-impact speed/GNSS-dropout crash detector
- `src/features/crew/` — **Live Crew Radar & Convoy Comms**
  - `CrewDashboard.tsx`, `CrewLiveMap.tsx`, `crewMap/` — Live Leaflet squad map, follow camera, dead-reckoning interpolation (`crewMotion.ts`), & overlays
  - `TopMapCapsule.tsx`, `ConvoyBottomStrip.tsx`, `AppDrawer.tsx`, `CalloutBanner.tsx`, `VoiceBlastPtt.tsx`
  - `useGroupRide.ts` — Encrypted MQTT squad presence, SOS broadcast, regroup beacons, & PTT sync
  - `mqttClient.ts`, `crewCrypto.ts`, `convoyWatchdog.ts` — Zero-dep WSS MQTT client, AES-GCM room crypto, straggler watchdog
- `src/features/analysis/` — **Post-Ride Maps, Charts & Reports**
  - `MapViewer.tsx`, `mapViewer/` — Interactive GPX route replay & speed/lean scrubber
  - `HeroTelemetry.tsx`, `TelemetryCharts.tsx`, `CorneringProfileCard.tsx`, `SpeedTrapsAndSectors.tsx`, `SpeedZoneHistogram.tsx`, `JourneyTimeline.tsx`, `RideInsightsCard.tsx`
  - `TrackComparisonModal.tsx`, `RideStoryModal.tsx`, `RideReportModal.tsx`, `RideDiagnosticsModal.tsx`, `StopEditorModal.tsx`, `RideCalibrationModal.tsx`, `RideDetailsEditorModal.tsx`
- `src/features/garage/` — **Local Ride Persistence & Cloud Sync**
  - `GarageModal.tsx`, `CloudSyncModal.tsx`
  - `storage.ts` — Garage rides CRUD (LocalStorage + IndexedDB + native reinstall mirror), crash delta recovery, optional PIN lock
  - `cloudSync.ts` — GitHub Gist encrypted/plaintext garage sync
  - `riderProfile.ts`, `identityStorage.ts` — Rider callsign, bike profile, tracking prefs, lifetime stats
- `src/features/routes/` — **Internal GPX Serialization & Google Maps Routes**
  - `gpxParser.ts`, `gpxExporter.ts` — GPX ride codec used internally by Garage, telemetry analysis, & export
  - `googleMapsParser.ts`, `routeGenerator.ts`, `GoogleMapsImportModal.tsx` — Multi-stop Google Maps link resolver + OSRM routing
  - `turnNavigator.ts`, `useTurnNavigation.ts`, `TurnNavBanner.tsx` — Step-by-step turn progression, off-route detection, & helmet TTS alerts
- `src/features/onboarding/` — **Home Dashboard & First-Launch Flows**
  - `LandingView.tsx`, `PermissionsModal.tsx`, `FirstLaunchNameModal.tsx`, `FaqAndArchitecture.tsx`
- `src/features/settings/` — **Settings & APK Releases**
  - `RiderProfileModal.tsx` — Categorized Settings menu (Profile, Tracking/Safety, Audio/Mount, Offline Maps/Backup, APK)
  - `DownloadAppModal.tsx` — Direct Android APK update checker & crew installer share

## Platform & Shared Utilities
- `src/platform/` — `nativeKeepAlive.ts`, `audioChimes.ts`, `tts.ts`, `callouts.ts`, `mapCache.ts`, `mapTiles.ts`, `navigation.ts`, `appUpdater.ts`, `voiceBlast.ts`
- `src/shared/` — `types.ts`, `units.ts`, `sampleRide.ts`
