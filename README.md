# ThrottleLog

**ThrottleLog (`v1.5.2`)** is a privacy-first GPS telemetry cockpit, offline route analyzer, and live convoy radar for motorcyclists built with React, TypeScript, Vite, Leaflet, and Capacitor Android.

Every core workflow—cockpit telemetry, crash detection, GPX analysis, offline map tile caching, and device storage—runs locally without required accounts or API keys (see [.env.example](.env.example)).

## Highlights

- **Live Rider Cockpit**: High-contrast speedometer HUD, night dimmer, clean HUD mode, auto-calibrating 4-orientation lean/pitch gyro (`Gyro3DVisualizer`), quick waypoints (`Rest`, `Fuel`, `Photo`, `Food`), and portrait/landscape handlebar layouts.
- **Safety & Helmet Audio**: High-G impact & GNSS-dropout crash detection (`> 6.5G`) with countdown SOS broadcast, speed-adaptive helmet media volume with hysteresis, Bluetooth/charger auto-launch prompts, and native Android lockscreen/foreground keep-alive.
- **Zero-Backend Crew Radar**: Real-time Leaflet squad map with optional AES-256-GCM room encryption (`PBKDF2` + `SHA-256`) over public WSS MQTT 3.1.1 brokers, squad leader trailing, straggler distance alerts (`> 1500 m`), preset crew callouts, and 8-second PTT voice blasts.
- **Google Maps Route Import**: Parses Google Maps pins, coordinates, `/dir/` multi-stop routes, and shortened links (native Java resolver or Vercel `api/unshorten.ts`) and computes road geometry via OSRM with offline straight-line fallback.
- **Post-Ride Analysis & Garage Vault**: Interactive Leaflet heatmap replay with automatic out-and-back leg split, cornering lean breakdown, fuel cost/mileage estimation, side-by-side Ghost Track comparison, 4:5 share cards, PDF/GPX exports, offline 25 km/route tile caching, PIN-locked Garage, Android `Documents/ThrottleLog` backups, and optional BYO GitHub Secret Gist sync.

## Architecture Overview

See [src/ARCHITECTURE.md](src/ARCHITECTURE.md) for the full module directory index:

- `src/app/` — App shell navigation, landscape thumb rail, telemetry views, and lazy modal host
- `src/features/cockpit/` — Live GPS/sensor fusion (`useGPS`), 3D gyro math, crash detection, HUD
- `src/features/crew/` — Live Crew Radar map, MQTT client, AES-GCM room crypto, straggler watchdog, PTT intercom
- `src/features/analysis/` — Speed/lean charts, cornering distribution, leg split, Ghost Track compare, PDF/story exports
- `src/features/routes/` — GPX codec, Google Maps URL parser, OSRM router integration
- `src/features/garage/` — LocalStorage/IndexedDB persistence, Android `Documents/` vault, GitHub Gist sync
- `src/platform/` — Native Capacitor bridge (`nativeKeepAlive`), speed-adaptive volume, TTS, offline tile pre-caching
- `android/` — Capacitor Android project and custom native Java service/plugin (`ThrottleLogNativePlugin.java`)
- `api/unshorten.ts` — Serverless redirect resolver used for shared short Google Maps URLs on web builds

## Local Development

**Prerequisites:** Node.js 22+ and npm. No API keys or `.env` configuration are required.

```bash
# Install dependencies
npm install

# Start Vite dev server (http://localhost:3000)
npm run dev

# Type-check with TypeScript (noEmit)
npm run lint

# Run unit and UI regression tests
npm test

# Build production web bundle (dist/) and verify bundle smoke checks
npm run build
npm run test:smoke
```

## Android APK Builds

Android debug and release APKs are built via GitHub Actions in [.github/workflows/build-apk.yml](.github/workflows/build-apk.yml) using Java 21, Android SDK 36, Gradle, and Capacitor 8 (`npx cap sync android`). Releases triggered by `v*` tags or manual workflow dispatch attach signed or debug-signed APKs directly to GitHub Releases.

For a deeper feature catalog and code walkthrough, open [docs/ThrottleLog_Team_Review_Guide.html](docs/ThrottleLog_Team_Review_Guide.html).
