import React, { useEffect, useRef, useState, useMemo } from 'react';
import L from 'leaflet';
import { GroupMemberInfo, SosAlert, CrewNotification } from './useGroupRide';
import { CalloutPreset } from '../../platform/callouts';
import { AppTheme, RideAnalysis } from '../../shared/types';
import { haversineDistance, calculateForwardBearing } from '../routes/gpxParser';
import { applyBaseMapTileLayer, createSafeCanvasRenderer, safeDestroyLeafletMap } from '../../platform/mapTiles';
import {
  readMigratedStorageKey,
  writeMigratedStorageKey,
  escapeHtml,
  sanitizeHexColor,
  sanitizeCssIdentifier,
} from '../../shared/units';
import { getRiderProfile, getStopIntentEnabled } from '../garage/riderProfile';
import { triggerHaptic, playWarningChime } from '../../platform/audioChimes';
import { speakAlert } from '../../platform/tts';
import {
  MapLayerType,
  createNavPopupElement,
  getDirectionArrow,
  formatCrewMeters,
  formatCrewSpeed,
  applyUprightCounterRotation,
} from './crewMap/crewMapHelpers';
import {
  evaluateRiderMotionPosition,
  RiderMotionState,
  upsertRiderMotionState,
} from './crewMap/crewMotion';
import { CrewMapTopAlerts } from './crewMap/CrewMapTopAlerts';
import {
  StopIntentPromptCard,
  CrewMapFloatingControls,
  FocusedRiderCard,
} from './crewMap/CrewMapControlsAndCards';

export type { MapLayerType };

interface MyLocationData {
  lat: number;
  lon: number;
  speedKmh: number;
  heading: number | null;
  accuracy?: number | null;
}

interface CrewLiveMapProps {
  myLocation: MyLocationData | null;
  myRiderName: string;
  myRiderId?: string;
  myColor: string;
  isHost: boolean;
  leaderId?: string | null;
  onSetSquadLeader?: (targetRiderId: string, targetName: string) => void;
  onClaimSquadLeader?: () => void;
  trailedRiderId?: string | null;
  onTrailRider?: (targetRiderId: string | null) => void;
  members: GroupMemberInfo[];
  sosAlert: SosAlert | null;
  activeSosAlerts?: SosAlert[];
  theme?: AppTheme;
  onCancelSos?: () => void;
  onDismissSos?: (targetId?: string) => void;
  crewNotification?: CrewNotification | null;
  onDismissCrewNotification?: () => void;
  focusedRiderId?: string | null;
  activeRoute?: RideAnalysis | null;
  onSelectRider?: (riderId: string) => void;
  isOnRadar?: boolean;
  externalMapLayer?: MapLayerType;
  onChangeMapLayer?: (layer: MapLayerType) => void;
  onSendCallout?: (preset: CalloutPreset) => void;
  hasActiveCallout?: boolean;
  isBottomSheetExpanded?: boolean;
}

export const CrewLiveMap: React.FC<CrewLiveMapProps> = ({
  myLocation,
  myRiderName,
  myRiderId,
  myColor,
  isHost,
  leaderId = null,
  onSetSquadLeader,
  onClaimSquadLeader,
  trailedRiderId = null,
  onTrailRider,
  members,
  sosAlert,
  activeSosAlerts,
  theme = 'dark',
  onCancelSos,
  onDismissSos,
  crewNotification = null,
  onDismissCrewNotification,
  focusedRiderId = null,
  activeRoute = null,
  onSelectRider,
  isOnRadar = true,
  externalMapLayer,
  onChangeMapLayer,
  onSendCallout,
  hasActiveCallout = false,
  isBottomSheetExpanded = false,
}) => {

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const overlayTileLayerRef = useRef<L.TileLayer | null>(null);

  const myMarkerRef = useRef<L.Marker | null>(null);
  const accuracyCircleRef = useRef<L.Circle | null>(null);
  const prevMyPosRef = useRef<{ lat: number; lon: number; speedKmh: number; heading: number | null } | null>(null);
  const myMotionRef = useRef<RiderMotionState | null>(null);
  const membersRef = useRef<GroupMemberInfo[]>(members);
  membersRef.current = members;
  const myLocationRef = useRef<MyLocationData | null>(myLocation);
  myLocationRef.current = myLocation;
  const lastClickedFocusIdRef = useRef<string | null>(null);
  const memberMarkersRef = useRef<Map<string, L.Marker>>(new Map());
  const memberMotionRef = useRef<Map<string, RiderMotionState>>(new Map());
  const animFrameRef = useRef<number | null>(null);
  const lastAnimTickRef = useRef<number>(0);
  const memberCacheRef = useRef<Map<string, { lat: number; lon: number; name: string; speedText: string; bearing: number | null; isOnline: boolean; isStale: boolean; isStopped: boolean; isHost: boolean; color: string; isStarred?: boolean }>>(new Map());
  const sosMarkersRef = useRef<Map<string, L.Marker>>(new Map());
  const seenSosTimestampsRef = useRef<Map<string, number>>(new Map());

  // Highway speed adaptive zoom & Smart Stop Intent
  const lastAutoZoomTsRef = useRef<number>(0);
  const hadMovingSpeedRef = useRef<boolean>(false);
  const stopTimestampRef = useRef<number | null>(null);
  const lastStopPromptTsRef = useRef<number>(0);
  const stopIntentTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [stopIntentActive, setStopIntentActive] = useState<boolean>(false);

  // Active Route layers
  const routePolylineRef = useRef<L.Polyline | null>(null);
  const routeGlowPolylineRef = useRef<L.Polyline | null>(null);
  const routeMarkersRef = useRef<L.Marker[]>([]);

  // Orientation & Compass state (Course-Up direction follow vs North-Up)
  const [orientationMode, setOrientationMode] = useState<'north' | 'course'>(() => {
    const saved = readMigratedStorageKey('throttlelog_map_orientation', 'sasta_map_orientation');
    if (saved === 'north' || saved === 'course') return saved;
    const pref = getRiderProfile().defaultMapOrientation;
    if (pref === 'north' || pref === 'course') return pref;
    return 'course';
  });
  const [stopIntentEnabled, setStopIntentEnabled] = useState<boolean>(getStopIntentEnabled);

  useEffect(() => {
    const syncPrefs = () => {
      const savedOrient = readMigratedStorageKey('throttlelog_map_orientation', 'sasta_map_orientation');
      if (savedOrient === 'north' || savedOrient === 'course') {
        setOrientationMode(savedOrient);
      }
      setStopIntentEnabled(getStopIntentEnabled());
    };
    window.addEventListener('throttlelog-hud-prefs', syncPrefs);
    return () => window.removeEventListener('throttlelog-hud-prefs', syncPrefs);
  }, []);

  const handleToggleOrientation = () => {
    triggerHaptic(25);
    setOrientationMode(prev => {
      const next = prev === 'course' ? 'north' : 'course';
      writeMigratedStorageKey({
        key: 'throttlelog_map_orientation',
        value: next,
        legacyKey: 'sasta_map_orientation',
      });
      return next;
    });
  };

  // Default to Dark map for eye comfort and stealth motorcycle cockpit look
  const [mapLayer, setMapLayer] = useState<MapLayerType>(() => {
    const savedLayer = readMigratedStorageKey('throttlelog_map_layer', 'sasta_map_layer');
    if (savedLayer === 'dark' || savedLayer === 'streets' || savedLayer === 'satellite' || savedLayer === 'sunlight') {
      return savedLayer;
    }
    const isSun = readMigratedStorageKey('throttlelog_sunlight_mode', 'sasta_sunlight_mode') === 'true';
    if (isSun) return 'sunlight';
    return getRiderProfile().defaultMapLayer || 'dark';
  });

  useEffect(() => {
    if (externalMapLayer) {
      setMapLayer(externalMapLayer);
    }
  }, [externalMapLayer]);

  const [selectedRiderId, setSelectedRiderId] = useState<string | null>('me');
  const [hasInitialFit, setHasInitialFit] = useState(false);

  // Current heading from myLocation with persistence when stationary
  const myHeading = myLocation?.heading !== null && myLocation?.heading !== undefined ? myLocation.heading : null;
  const lastKnownHeadingRef = useRef<number | null>(null);
  if (myHeading !== null) {
    lastKnownHeadingRef.current = myHeading;
  }
  const effectiveCourseHeading = myHeading !== null ? myHeading : lastKnownHeadingRef.current;

  const isFreePanning = selectedRiderId === null;

  // Calculate rotation for map container
  // North-up: 0° (or 180° if flipped by user).
  // Course-up: rotated by -effectiveCourseHeading so bike's forward path is ALWAYS UP on phone screen!
  // In Free Exploration mode (user dragging/browsing): keep North-Up (0°) so pan gestures match finger movement 1:1!
  const targetMapRotation = useMemo(() => {
    if (orientationMode === 'course' && effectiveCourseHeading !== null && !isFreePanning) {
      return -effectiveCourseHeading;
    }
    return 0;
  }, [orientationMode, effectiveCourseHeading, isFreePanning]);

  // Synchronize CSS rotation on map container & counter-rotate all marker text/badges
  useEffect(() => {
    if (!mapContainerRef.current) return;
    mapContainerRef.current.style.transform = `translate(-50%, -50%) rotate(${targetMapRotation}deg)`;
    applyUprightCounterRotation(mapContainerRef.current, -targetMapRotation);
  }, [targetMapRotation]);

  // Trailing polyline layers
  const trailingPolylineRef = useRef<L.Polyline | null>(null);
  const trailingGlowRef = useRef<L.Polyline | null>(null);

  // Trailed member & live guidance metrics
  const trailedMember = useMemo(() => {
    if (!trailedRiderId) return null;
    return members.find(m => m.riderId === trailedRiderId) || null;
  }, [trailedRiderId, members]);

  const trailingStats = useMemo(() => {
    if (!trailedMember || !trailedMember.location || !myLocation) return null;
    const distMeters = haversineDistance(
      myLocation.lat,
      myLocation.lon,
      trailedMember.location.lat,
      trailedMember.location.lon
    );
    const targetBearing = calculateForwardBearing(
      myLocation.lat,
      myLocation.lon,
      trailedMember.location.lat,
      trailedMember.location.lon
    );
    const relativeAngle = ((targetBearing - (myHeading ?? 0)) + 360) % 360;
    const direction = getDirectionArrow(relativeAngle);
    return {
      distMeters,
      targetBearing,
      relativeAngle,
      direction,
      speedKmh: trailedMember.location.speedKmh,
      isStopped: trailedMember.location.status === 'stopped' || (trailedMember.location.speedKmh || 0) < 2.5,
    };
  }, [trailedMember, myLocation, myHeading]);

  const squadLeader = useMemo(() => {
    return members.find(m => (m.isHost || m.riderId === leaderId) && m.isOnline);
  }, [members, leaderId]);

  const selectedMember = useMemo(() => {
    if (!selectedRiderId || selectedRiderId === 'me') return null;
    return members.find(m => m.riderId === selectedRiderId) || null;
  }, [selectedRiderId, members]);

  // Trailing vector guidance polyline on Leaflet map
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const map = mapInstanceRef.current;

    const cleanup = () => {
      if (trailingPolylineRef.current) {
        trailingPolylineRef.current.remove();
        trailingPolylineRef.current = null;
      }
      if (trailingGlowRef.current) {
        trailingGlowRef.current.remove();
        trailingGlowRef.current = null;
      }
    };

    if (!trailedRiderId || !myLocation) {
      cleanup();
      return;
    }

    const target = members.find(m => m.riderId === trailedRiderId);
    if (!target || !target.location || typeof target.location.lat !== 'number' || typeof target.location.lon !== 'number') {
      cleanup();
      return;
    }

    const latlngs: L.LatLngExpression[] = [
      [myLocation.lat, myLocation.lon],
      [target.location.lat, target.location.lon],
    ];

    if (!trailingPolylineRef.current) {
      trailingGlowRef.current = L.polyline(latlngs, {
        color: '#f59e0b',
        weight: 8,
        opacity: 0.35,
        lineCap: 'round',
      }).addTo(map);

      trailingPolylineRef.current = L.polyline(latlngs, {
        color: '#fbbf24',
        weight: 3.5,
        dashArray: '8, 8',
        opacity: 0.95,
        lineCap: 'round',
      }).addTo(map);
    } else {
      trailingGlowRef.current?.setLatLngs(latlngs);
      trailingPolylineRef.current.setLatLngs(latlngs);
    }
  }, [trailedRiderId, myLocation?.lat, myLocation?.lon, members]);

  // Trailing separation distance audio watchdog (intercom TTS)
  const lastTrailingLagRef = useRef<number>(0);
  useEffect(() => {
    if (!trailingStats || !trailedMember) return;
    const now = Date.now();
    if (trailingStats.distMeters > 1500 && now - lastTrailingLagRef.current > 180000) {
      lastTrailingLagRef.current = now;
      playWarningChime();
      speakAlert(`Trailing alert: ${trailedMember.name} is ${formatCrewMeters(trailingStats.distMeters)} ahead.`);
    }
  }, [trailingStats?.distMeters, trailedMember?.name]);

  // Focus specific rider when requested externally (e.g. from formation list)
  useEffect(() => {
    if (!focusedRiderId) return;
    setSelectedRiderId(focusedRiderId);

    if (lastClickedFocusIdRef.current === focusedRiderId) {
      lastClickedFocusIdRef.current = null;
      return;
    }

    if (focusedRiderId === 'me') {
      const loc = myLocationRef.current;
      if (loc && mapInstanceRef.current) {
        mapInstanceRef.current.flyTo([loc.lat, loc.lon], 16, { animate: true, duration: 0.8 });
      }
    } else {
      const m = membersRef.current.find(member => member.riderId === focusedRiderId);
      if (m && m.location && mapInstanceRef.current) {
        triggerHaptic(20);
        mapInstanceRef.current.flyTo([m.location.lat, m.location.lon], 16, { animate: true, duration: 0.8 });
      }
    }
  }, [focusedRiderId]);

  // Clear peer popup selection when bottom convoy sheet opens so closing the sheet won't reopen an old popup
  useEffect(() => {
    if (isBottomSheetExpanded) {
      setSelectedRiderId(prev => (prev && prev !== 'me' ? 'me' : prev));
    }
  }, [isBottomSheetExpanded]);

  const isLight = theme === 'light';

  // inRoads-style Convoy Pack Spread & Shape Intelligence
  const convoySpreadData = useMemo(() => {
    const onlineMembers = members.filter(m => m.isOnline !== false && m.location);
    if (onlineMembers.length === 0) return null;

    const totalRiders = onlineMembers.length + 1;
    let maxDist = 0;
    let farthestMember: GroupMemberInfo = onlineMembers[0];

    onlineMembers.forEach(m => {
      const d = m.distanceFromMeMeters ?? 0;
      if (d > maxDist) {
        maxDist = d;
        farthestMember = m;
      }
    });

    let state: 'tight' | 'stretched' | 'separated' = 'tight';
    if (maxDist > 1800) {
      state = 'separated';
    } else if (maxDist > 400) {
      state = 'stretched';
    }

    return {
      totalRiders,
      maxDist,
      farthestMember,
      state,
    };
  }, [members]);

  // Smart Stop Intent Watcher ("Tell, Don't Poll" - Auto-prompts Chai/Fuel when halted after cruising in Crew mode)
  useEffect(() => {
    if (!myLocation || !isOnRadar || !stopIntentEnabled) {
      if (stopIntentActive) setStopIntentActive(false);
      return;
    }
    const speed = myLocation.speedKmh || 0;
    const now = Date.now();

    if (speed > 25) {
      hadMovingSpeedRef.current = true;
      stopTimestampRef.current = null;
    } else if (speed < 2.5 && hadMovingSpeedRef.current) {
      if (!stopTimestampRef.current) {
        stopTimestampRef.current = now;
      } else if (now - stopTimestampRef.current > 45000 && now - lastStopPromptTsRef.current > 180000) {
        lastStopPromptTsRef.current = now;
        setStopIntentActive(true);
        if (stopIntentTimerRef.current) {
          clearTimeout(stopIntentTimerRef.current);
        }
        stopIntentTimerRef.current = setTimeout(() => {
          stopIntentTimerRef.current = null;
          setStopIntentActive(false);
        }, 12000);
      }
    }
  }, [myLocation?.speedKmh, isOnRadar, stopIntentEnabled]);

  useEffect(() => {
    return () => {
      if (stopIntentTimerRef.current) {
        clearTimeout(stopIntentTimerRef.current);
        stopIntentTimerRef.current = null;
      }
    };
  }, []);

  // Note: Convoy safety, battery, runaway, separation & roll call watchdogs run globally in App.tsx via convoyWatchdog

  // Initialize Leaflet Map
  useEffect(() => {
    if (!mapContainerRef.current || mapInstanceRef.current) return;

    if ((mapContainerRef.current as any)._leaflet_id) {
      delete (mapContainerRef.current as any)._leaflet_id;
    }

    const firstMemberLoc = members.find(m => m.location)?.location;
    const initialLat = Number.isFinite(myLocation?.lat)
      ? myLocation!.lat
      : Number.isFinite(firstMemberLoc?.lat)
      ? firstMemberLoc!.lat
      : 18.5204;
    const initialLon = Number.isFinite(myLocation?.lon)
      ? myLocation!.lon
      : Number.isFinite(firstMemberLoc?.lon)
      ? firstMemberLoc!.lon
      : 73.8567;

    const map = L.map(mapContainerRef.current, {
      center: [initialLat, initialLon],
      zoom: 15,
      zoomControl: false,
      attributionControl: false,
      preferCanvas: true,
      renderer: createSafeCanvasRenderer(),
    });

    map.on('dragstart', () => {
      setSelectedRiderId(null);
    });

    mapInstanceRef.current = map;

    const orientTimers: ReturnType<typeof setTimeout>[] = [];
    const timer = setTimeout(() => {
      if (mapInstanceRef.current === map) map.invalidateSize();
    }, 200);

    const handleResize = () => {
      if (mapInstanceRef.current === map) map.invalidateSize();
    };
    const handleOrientation = () => {
      orientTimers.push(setTimeout(() => { if (mapInstanceRef.current === map) map.invalidateSize(); }, 100));
      orientTimers.push(setTimeout(() => { if (mapInstanceRef.current === map) map.invalidateSize(); }, 300));
    };

    window.addEventListener('resize', handleResize);
    window.addEventListener('orientationchange', handleOrientation);

    return () => {
      clearTimeout(timer);
      orientTimers.forEach(t => clearTimeout(t));
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('orientationchange', handleOrientation);
      if (animFrameRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(animFrameRef.current);
        animFrameRef.current = null;
      }
      memberMotionRef.current.clear();
      myMotionRef.current = null;
      safeDestroyLeafletMap(map);
      mapInstanceRef.current = null;
    };
  }, []);

  // Schedules a throttled ~30fps animation loop only while moving/blending riders exist
  const scheduleMotionAnimation = React.useCallback(() => {
    if (typeof window === 'undefined' || typeof requestAnimationFrame !== 'function') return;
    if (animFrameRef.current !== null) return;
    if (typeof document !== 'undefined' && document.hidden) return;

    const tick = () => {
      animFrameRef.current = null;
      if (!mapInstanceRef.current) return;
      if (typeof document !== 'undefined' && document.hidden) return;

      const nowMs = Date.now();
      if (nowMs - lastAnimTickRef.current < 30) {
        animFrameRef.current = requestAnimationFrame(tick);
        return;
      }
      lastAnimTickRef.current = nowMs;

      let stillAnimating = false;

      if (myMotionRef.current && myMarkerRef.current) {
        const nextMy = evaluateRiderMotionPosition(myMotionRef.current, nowMs);
        myMotionRef.current.displayLat = nextMy.lat;
        myMotionRef.current.displayLon = nextMy.lon;
        const myLatLng: L.LatLngTuple = [nextMy.lat, nextMy.lon];
        myMarkerRef.current.setLatLng(myLatLng);
        accuracyCircleRef.current?.setLatLng(myLatLng);
        if (nextMy.isAnimating) stillAnimating = true;
      }

      memberMotionRef.current.forEach((motion, id) => {
        const marker = memberMarkersRef.current.get(id);
        if (!marker) return;
        const nextPeer = evaluateRiderMotionPosition(motion, nowMs);
        motion.displayLat = nextPeer.lat;
        motion.displayLon = nextPeer.lon;
        marker.setLatLng([nextPeer.lat, nextPeer.lon]);
        if (nextPeer.isAnimating) stillAnimating = true;
      });

      if (stillAnimating) {
        animFrameRef.current = requestAnimationFrame(tick);
      }
    };

    animFrameRef.current = requestAnimationFrame(tick);
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibility = () => {
      if (!document.hidden) {
        scheduleMotionAnimation();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [scheduleMotionAnimation]);

  // Handle Tile Layer Changes
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const map = mapInstanceRef.current;

    const { baseLayer, overlayLayer } = applyBaseMapTileLayer(map, mapLayer, {
      baseLayer: tileLayerRef.current,
      overlayLayer: overlayTileLayerRef.current,
    });
    tileLayerRef.current = baseLayer;
    overlayTileLayerRef.current = overlayLayer;

    const layerTimer = setTimeout(() => {
      if (mapInstanceRef.current === map) map.invalidateSize();
    }, 50);
    return () => clearTimeout(layerTimer);
  }, [mapLayer]);

  // ─── Active Route Rendering (Polyline, Start, Finish, Pit Stops) ───
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const map = mapInstanceRef.current;

    // Cleanup existing route layers
    if (routePolylineRef.current) {
      routePolylineRef.current.remove();
      routePolylineRef.current = null;
    }
    if (routeGlowPolylineRef.current) {
      routeGlowPolylineRef.current.remove();
      routeGlowPolylineRef.current = null;
    }
    routeMarkersRef.current.forEach(m => m.remove());
    routeMarkersRef.current = [];

    if (!activeRoute || !activeRoute.points || activeRoute.points.length < 2) return;

    const latLngs: L.LatLngTuple[] = activeRoute.points.map(p => [p.lat, p.lon]);

    if (mapLayer === 'sunlight') {
      // High-contrast dual-stroke Rally GPS route for blinding sunlight:
      // Heavy 8px jet-black casing underneath, 4.5px neon yellow (#ffe600) core on top
      const casing = L.polyline(latLngs, {
        color: '#000000',
        weight: 8,
        opacity: 1,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(map);
      routeGlowPolylineRef.current = casing;

      const line = L.polyline(latLngs, {
        color: '#ffe600',
        weight: 4.5,
        opacity: 1,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(map);
      routePolylineRef.current = line;
    } else {
      // 1. Route outer ambient glow
      const glow = L.polyline(latLngs, {
        color: '#00f0ff',
        weight: 6,
        opacity: 0.35,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(map);
      routeGlowPolylineRef.current = glow;

      // 2. High-contrast main route line
      const line = L.polyline(latLngs, {
        color: '#00e5ff',
        weight: 3.5,
        opacity: 0.95,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(map);
      routePolylineRef.current = line;
    }

    // 3. Start Marker
    const startPt = activeRoute.points[0];
    const startHtml = `
      <div style="background:#10b981; color:#080c10; font-family:var(--font-chivo),sans-serif; font-weight:900; font-size:9px; padding:2px 6px; border-radius:12px; border:1.5px solid #fff; box-shadow:0 0 10px #10b981; white-space:nowrap; display:flex; align-items:center; gap:3px;">
        <span style="width:6px; height:6px; border-radius:50%; background:#080c10; display:inline-block;"></span> <span>START</span>
      </div>
    `;
    const startIcon = L.divIcon({ className: 'route-start-badge', html: startHtml, iconAnchor: [24, 10] });
    const startMarker = L.marker([startPt.lat, startPt.lon], { icon: startIcon, zIndexOffset: 700 }).addTo(map);
    routeMarkersRef.current.push(startMarker);

    // 4. Finish Marker (with 1-tap Google Maps Navigation)
    const endPt = activeRoute.points[activeRoute.points.length - 1];
    const finishHtml = `
      <div style="background:#f59e0b; color:#080c10; font-family:var(--font-chivo),sans-serif; font-weight:900; font-size:9px; padding:2px 6px; border-radius:12px; border:1.5px solid #fff; box-shadow:0 0 10px #f59e0b; white-space:nowrap; display:flex; align-items:center; gap:3px;">
        <svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="#080c10" stroke-width="2.5"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" y1="22" x2="4" y2="15"/></svg>
        <span>FINISH</span>
      </div>
    `;
    const finishIcon = L.divIcon({ className: 'route-finish-badge', html: finishHtml, iconAnchor: [24, 10] });
    const finishMarker = L.marker([endPt.lat, endPt.lon], { icon: finishIcon, zIndexOffset: 700 }).addTo(map);
    const finishPopup = createNavPopupElement({
      title: activeRoute.name || 'Destination',
      titleFontSize: '12px',
      subtitle: `${activeRoute.totalDistanceKm.toFixed(1)} km Total`,
      subtitleColor: '#38bdf8',
      subtitleFontSize: '10px',
      buttonLabel: 'Open Google Maps',
      buttonBg: '#06b6d4',
      buttonFontSize: '10px',
      buttonPadding: '6px',
      lat: endPt.lat,
      lon: endPt.lon,
    });
    finishMarker.bindPopup(finishPopup, { offset: [0, -10] });
    routeMarkersRef.current.push(finishMarker);

    // 5. Pit Stop Markers (fuel, chai, scenic, dhaba)
    if (activeRoute.pitStops && activeRoute.pitStops.length > 0) {
      activeRoute.pitStops.forEach(stop => {
        const tag = stop.category === 'chai' ? 'CHAI' : stop.category === 'fuel' ? 'FUEL' : stop.category === 'dhaba' ? 'DHABA' : 'STOP';
        const stopHtml = `
          <div style="background:#0f172a; border:1.5px solid #38bdf8; color:#38bdf8; font-family:var(--font-chivo),sans-serif; font-size:9px; font-weight:bold; padding:2px 5px; border-radius:10px; white-space:nowrap; box-shadow:0 2px 6px rgba(0,0,0,0.7); display:flex; align-items:center; gap:3px;">
            <span style="font-size:7px; color:#fbbf24; font-weight:900;">${tag}</span> <span>${escapeHtml(stop.name || 'Pit Stop')}</span>
          </div>
        `;
        const stopIcon = L.divIcon({ className: 'route-pitstop-badge', html: stopHtml, iconAnchor: [20, 10] });
        const stopMarker = L.marker([stop.lat, stop.lon], { icon: stopIcon, zIndexOffset: 650 }).addTo(map);
        const stopPopup = createNavPopupElement({
          title: `${tag}: ${stop.name || 'Pit Stop'}`,
          titleFontSize: '11px',
          subtitle: `${stop.distanceKm.toFixed(1)} km mark`,
          subtitleColor: '#94a3b8',
          subtitleFontSize: '9px',
          buttonLabel: 'Navigate in Maps',
          buttonBg: '#38bdf8',
          buttonFontSize: '9px',
          buttonPadding: '5px',
          lat: stop.lat,
          lon: stop.lon,
        });
        stopMarker.bindPopup(stopPopup, { offset: [0, -10] });
        routeMarkersRef.current.push(stopMarker);
      });
    }
  }, [activeRoute, mapLayer]);

  // ─── Update "YOU" Marker (Optimized, Lag-Free with Delta Rendering) ───
  useEffect(() => {
    if (
      !mapInstanceRef.current ||
      !myLocation ||
      !Number.isFinite(myLocation.lat) ||
      !Number.isFinite(myLocation.lon)
    ) {
      if (myMarkerRef.current) {
        myMarkerRef.current.remove();
        myMarkerRef.current = null;
        prevMyPosRef.current = null;
      }
      myMotionRef.current = null;
      if (accuracyCircleRef.current) {
        accuracyCircleRef.current.remove();
        accuracyCircleRef.current = null;
      }
      return;
    }

    const map = mapInstanceRef.current;
    const heading = myLocation.heading !== null && myLocation.heading !== undefined ? myLocation.heading : null;
    const nowMs = Date.now();
    const myMotion = upsertRiderMotionState(
      myMotionRef.current || undefined,
      {
        lat: myLocation.lat,
        lon: myLocation.lon,
        speedKmh: myLocation.speedKmh,
        bearing: heading,
        isMoving: myLocation.speedKmh >= 4,
        isStale: false,
      },
      nowMs
    );
    myMotionRef.current = myMotion;
    const pos: L.LatLngTuple = [myMotion.displayLat, myMotion.displayLon];
    const initial = myRiderName ? myRiderName.trim().charAt(0).toUpperCase() : 'R';
    const color = sanitizeHexColor(myColor, '#00f0ff');

    // Counter-rotation so text & initials stay 100% horizontal and upright at all times
    const counterRotation = -targetMapRotation;

    // Arrow navigation chevron always rotates to true travel heading
    const arrowRotation = heading !== null ? heading : 0;

    const prev = prevMyPosRef.current as any;
    const isFirstTime = !myMarkerRef.current || !prev;
    const hadHeading = prev ? (prev.heading !== null && prev.heading !== undefined) : false;
    const hasHeading = heading !== null;
    const profileChanged = prev && (prev.name !== myRiderName || prev.color !== color || prev.orientationMode !== orientationMode || prev.isHost !== isHost || hadHeading !== hasHeading);

    // Google Maps-style GPS Accuracy Halo Circle
    const accuracyRadius = Math.max(6, Math.min(myLocation.accuracy || 15, 60));
    if (!accuracyCircleRef.current) {
      accuracyCircleRef.current = L.circle(pos, {
        radius: accuracyRadius,
        color: color,
        fillColor: color,
        fillOpacity: 0.08,
        weight: 1,
        dashArray: '3, 4',
      }).addTo(map);
    } else {
      accuracyCircleRef.current.setLatLng(pos);
      accuracyCircleRef.current.setRadius(accuracyRadius);
    }

    // Google Maps-style forward headlight beam & navigation chevron
    const forwardIndicator = heading !== null
      ? `<div class="live-rider-beam-me" style="position:absolute; inset:0; display:flex; justify-content:center; align-items:flex-start; transform:rotate(${arrowRotation}deg); transform-origin:center center; pointer-events:none; transition:transform 0.25s ease;">
           <!-- Forward Illumination Light Cone -->
           <div style="position:absolute; top:-36px; left:50%; transform:translateX(-50%); width:0; height:0; border-left:18px solid transparent; border-right:18px solid transparent; border-bottom:40px solid ${color}; opacity:0.18; filter:blur(2px);"></div>
           <!-- High-Visibility 3D Navigation Chevron -->
           <div style="position:absolute; top:-14px; left:50%; transform:translateX(-50%); filter:drop-shadow(0 0 6px ${color});">
             <svg viewBox="0 0 24 24" width="22" height="22">
               <path d="M12 2 L22 20 L12 15 L2 20 Z" fill="${color}" stroke="#080c10" stroke-width="1.8" stroke-linejoin="round"/>
             </svg>
           </div>
         </div>`
      : '';

    const myLeaderCrown = isHost
      ? `<div class="upright-counter-rotate" data-translate-x="center" style="position:absolute; top:-20px; left:50%; transform:translateX(-50%) rotate(${counterRotation}deg); transform-origin:center center; background:#f59e0b; color:#080c10; font-family:monospace; font-size:8px; font-weight:900; padding:1px 4px; border-radius:3px; white-space:nowrap; box-shadow:0 2px 4px rgba(0,0,0,0.8); transition:transform 0.3s ease; display:flex; align-items:center; gap:2px;"><svg viewBox="0 0 24 24" width="8" height="8" fill="currentColor"><path d="M2 19h20v2H2v-2zm0-8l5 3 5-7 5 7 5-3v6H2v-6z"/></svg>LEADER</div>`
      : '';

    const html = `
      <div style="position:relative; width:44px; height:44px; display:flex; align-items:center; justify-content:center; cursor:pointer;" title="Tap to open Rider Settings">
        ${forwardIndicator}
        ${myLeaderCrown}
        <!-- Pulsing radar halo -->
        <div style="position:absolute; width:40px; height:40px; border-radius:50%; background:${color}; opacity:0.2; border:1.5px solid ${color};"></div>
        <!-- Center initial badge (Counter-rotated to always be upright) -->
        <div class="upright-counter-rotate" style="position:relative; width:28px; height:28px; border-radius:50%; background:${color}; border:2.5px solid #080c10; box-shadow:0 0 12px ${color}, 0 2px 6px rgba(0,0,0,0.8); display:flex; align-items:center; justify-content:center; color:#080c10; font-family:monospace; font-weight:900; font-size:12px; transform:rotate(${counterRotation}deg); transform-origin:center center; transition:transform 0.3s ease;">
          ${escapeHtml(initial)}
        </div>
        <!-- Upright label below -->
        <div class="upright-counter-rotate" data-translate-x="center" style="position:absolute; bottom:-16px; left:50%; transform:translateX(-50%) rotate(${counterRotation}deg); transform-origin:center center; background:#080c10; border:1px solid ${color}; color:${color}; font-family:monospace; font-size:8px; font-weight:900; padding:1px 5px; border-radius:4px; white-space:nowrap; box-shadow:0 2px 6px rgba(0,0,0,0.9); transition:transform 0.3s ease;">
          YOU
        </div>
      </div>
    `;

    const icon = L.divIcon({
      className: 'live-rider-marker-me',
      html,
      iconSize: [44, 44],
      iconAnchor: [22, 22],
    });

    if (!myMarkerRef.current) {
      myMarkerRef.current = L.marker(pos, { icon, zIndexOffset: 1000 }).addTo(map);
      myMarkerRef.current.on('click', () => {
        triggerHaptic(25);
        lastClickedFocusIdRef.current = 'me';
        setSelectedRiderId('me');
        onSelectRider?.('me');
      });
      prevMyPosRef.current = { lat: myLocation.lat, lon: myLocation.lon, speedKmh: myLocation.speedKmh, heading, name: myRiderName, color, orientationMode, isHost } as any;
    } else {
      myMarkerRef.current.setLatLng(pos);

      // In-place rotation or full re-render on profile/mode changes
      if (isFirstTime || profileChanged) {
        myMarkerRef.current.setIcon(icon);
        prevMyPosRef.current = { lat: myLocation.lat, lon: myLocation.lon, speedKmh: myLocation.speedKmh, heading, name: myRiderName, color, orientationMode, isHost } as any;
      } else {
        const el = myMarkerRef.current.getElement();
        if (el) {
          applyUprightCounterRotation(el, counterRotation);
          if (heading !== null) {
            const beamEl = el.querySelector('.live-rider-beam-me') as HTMLElement | null;
            if (beamEl) {
              beamEl.style.transform = `rotate(${arrowRotation}deg)`;
            }
          }
        }
      }
    }

    // Google Maps-style look-ahead horizon camera follow & Highway Speed Adaptive Zoom
    if (selectedRiderId === 'me') {
      const now = Date.now();
      if (now - lastAutoZoomTsRef.current > 12000) {
        const curZoom = map.getZoom();
        if (myLocation.speedKmh > 65 && curZoom > 14) {
          lastAutoZoomTsRef.current = now;
          map.setZoom(14, { animate: true });
        } else if (myLocation.speedKmh < 22 && curZoom < 16) {
          lastAutoZoomTsRef.current = now;
          map.setZoom(16, { animate: true });
        }
      }

      if (orientationMode === 'course' && heading !== null && myLocation.speedKmh >= 5) {
        // Forward look-ahead: offset camera ~100m ahead along heading
        const offsetMeters = 100;
        const rad = (heading * Math.PI) / 180;
        const cosLat = Math.max(0.01, Math.cos((myLocation.lat * Math.PI) / 180));
        const dLat = (offsetMeters / 111320) * Math.cos(rad);
        const dLon = (offsetMeters / (111320 * cosLat)) * Math.sin(rad);
        map.panTo([myLocation.lat + dLat, myLocation.lon + dLon], { animate: true, duration: 0.5 });
      } else {
        map.panTo([myLocation.lat, myLocation.lon], { animate: true, duration: 0.5 });
      }
    }
    scheduleMotionAnimation();
  }, [myLocation, myRiderName, myColor, selectedRiderId, isHost, orientationMode, scheduleMotionAnimation]);

  // ─── Update Member Markers (Optimized Delta Cache, Lag-Free) ───
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const map = mapInstanceRef.current;

    // When Solo Private mode (!isOnRadar), hide other riders completely from the full map
    const visibleMembers = isOnRadar
      ? members.filter(m => Boolean(m.location && Number.isFinite(m.location.lat) && Number.isFinite(m.location.lon)))
      : [];

    // Remove obsolete markers
    memberMarkersRef.current.forEach((marker, id) => {
      if (!visibleMembers.some(m => m.riderId === id)) {
        marker.remove();
        memberMarkersRef.current.delete(id);
        memberCacheRef.current.delete(id);
        memberMotionRef.current.delete(id);
      }
    });

    const nowMs = Date.now();
    // Add or update markers for connected members
    visibleMembers.forEach(m => {
      if (!m.location) return;
      const safeName = (m.name || 'Rider').trim() || 'Rider';
      const initial = safeName.charAt(0).toUpperCase() || 'R';
      const color = sanitizeHexColor(m.color, '#ffe600');
      const speed = formatCrewSpeed(m.location.speedKmh);
      const isStopped = m.location.status === 'stopped' || m.location.speedKmh < 2.0;
      const bearing = m.location.bearing;
      const isOnline = m.isOnline !== false;
      const isStale = Boolean(m.isStale);
      const statusTag = !isOnline ? 'OFFLINE' : isStale ? 'STALE' : isStopped ? 'STOP' : speed;

      const motion = upsertRiderMotionState(
        memberMotionRef.current.get(m.riderId),
        {
          lat: m.location.lat,
          lon: m.location.lon,
          speedKmh: m.location.speedKmh,
          bearing: bearing ?? null,
          isMoving: !isStopped && isOnline,
          isStale,
        },
        nowMs
      );
      memberMotionRef.current.set(m.riderId, motion);
      const pos: L.LatLngTuple = [motion.displayLat, motion.displayLon];

      const prev = memberCacheRef.current.get(m.riderId);

      const memberCounterRotation = -targetMapRotation;
      const memberArrowRotation = bearing !== null ? bearing : 0;

      // Centered Google Maps-style 3D navigation chevron
      const bearingArrow = bearing !== null && bearing !== undefined
        ? `<div class="live-rider-arrow" style="position:absolute; inset:0; display:flex; justify-content:center; align-items:flex-start; transform:rotate(${memberArrowRotation}deg); transform-origin:center center; pointer-events:none; transition:transform 0.25s ease;">
             <div style="position:absolute; top:-12px; left:50%; transform:translateX(-50%); filter:drop-shadow(0 0 5px ${color});">
               <svg viewBox="0 0 24 24" width="18" height="18">
                 <path d="M12 2 L22 20 L12 15 L2 20 Z" fill="${color}" stroke="#080c10" stroke-width="1.8" stroke-linejoin="round"/>
               </svg>
             </div>
           </div>`
        : '';

      const leaderCrown = m.isHost
        ? `<div class="upright-counter-rotate" data-translate-x="center" style="position:absolute; top:-18px; left:50%; transform:translateX(-50%) rotate(${memberCounterRotation}deg); transform-origin:center center; background:#f59e0b; color:#080c10; font-family:monospace; font-size:8px; font-weight:900; padding:1px 4px; border-radius:3px; white-space:nowrap; box-shadow:0 2px 4px rgba(0,0,0,0.8); transition:transform 0.3s ease; display:flex; align-items:center; gap:2px;"><svg viewBox="0 0 24 24" width="8" height="8" fill="currentColor"><path d="M2 19h20v2H2v-2zm0-8l5 3 5-7 5 7 5-3v6H2v-6z"/></svg>LEADER</div>`
        : '';

      const opacity = !isOnline ? '0.55' : isStale ? '0.78' : '1';

      // Speed/status tag styling: green for cruising, amber for stopped, slate for offline/stale
      const statusColor = !isOnline ? '#64748b' : isStale ? '#94a3b8' : isStopped ? '#f59e0b' : '#10b981';
      const statusBg = !isOnline || isStale ? '#0f172a' : isStopped ? 'rgba(245,158,11,0.15)' : 'rgba(16,185,129,0.15)';

      const html = `
        <div style="position:relative; width:44px; height:44px; display:flex; align-items:center; justify-content:center; opacity:${opacity}; cursor:pointer;" title="Tap to focus ${escapeHtml(safeName)}">
          ${leaderCrown}
          ${bearingArrow}
          <div class="upright-counter-rotate" style="width:28px; height:28px; border-radius:50%; background:${color}; border:2px solid #080c10; box-shadow:0 0 8px ${color}, 0 2px 4px rgba(0,0,0,0.6); display:flex; align-items:center; justify-content:center; color:#080c10; font-family:monospace; font-weight:900; font-size:11px; transform:rotate(${memberCounterRotation}deg); transform-origin:center center; transition:transform 0.3s ease;">
            ${escapeHtml(initial)}
          </div>
          <div class="upright-counter-rotate" data-translate-x="center" style="position:absolute; bottom:-16px; left:50%; transform:translateX(-50%) rotate(${memberCounterRotation}deg); transform-origin:center center; background:#0f172a; border:1px solid ${color}; color:${color}; font-family:monospace; font-size:8px; font-weight:bold; padding:1px 4px; border-radius:3px; white-space:nowrap; box-shadow:0 2px 5px rgba(0,0,0,0.85); transition:transform 0.3s ease;">
            ${escapeHtml(safeName)}
          </div>
          <div class="upright-counter-rotate live-rider-speed" data-translate-x="center" style="position:absolute; bottom:-28px; left:50%; transform:translateX(-50%) rotate(${memberCounterRotation}deg); transform-origin:center center; background:${statusBg}; border:1px solid ${statusColor}; color:${statusColor}; font-family:monospace; font-size:7px; font-weight:900; padding:0.5px 3.5px; border-radius:3px; white-space:nowrap; box-shadow:0 1px 3px rgba(0,0,0,0.7); transition:transform 0.3s ease; letter-spacing:0.3px;">
            ${statusTag}
          </div>
        </div>
      `;

      const icon = L.divIcon({
        className: `live-rider-marker-${sanitizeCssIdentifier(m.riderId, 'peer')}`,
        html,
        iconSize: [44, 44],
        iconAnchor: [22, 22],
      });

      let marker = memberMarkersRef.current.get(m.riderId);
      if (!marker) {
        marker = L.marker(pos, { icon, zIndexOffset: 900 }).addTo(map);
        marker.on('click', () => {
          triggerHaptic(20);
          lastClickedFocusIdRef.current = m.riderId;
          setSelectedRiderId(m.riderId);
          if (onSelectRider) onSelectRider(m.riderId);
          const latestMember = membersRef.current.find(member => member.riderId === m.riderId);
          if (latestMember?.location) {
            map.flyTo([latestMember.location.lat, latestMember.location.lon], 16, { animate: true, duration: 0.6 });
          }
        });
        memberMarkersRef.current.set(m.riderId, marker);
        memberCacheRef.current.set(m.riderId, {
          lat: m.location.lat,
          lon: m.location.lon,
          name: safeName,
          speedText: statusTag,
          bearing: bearing ?? null,
          isOnline,
          isStale,
          isStopped,
          isHost: m.isHost,
          color,
        });
      } else {
        // High-speed direct position update without DOM destruction
        marker.setLatLng(pos);
        marker.setZIndexOffset(900);

        // Zero-GC in-place rotation of the direction arrow & upright labels without destroying DOM
        const el = marker.getElement();
        if (el) {
          if (bearing !== null && bearing !== undefined) {
            const arrowEl = el.querySelector('.live-rider-arrow') as HTMLElement | null;
            if (arrowEl) {
              arrowEl.style.transform = `rotate(${memberArrowRotation}deg)`;
            }
          }
          applyUprightCounterRotation(el, memberCounterRotation);

          // In-place speed/status tag text and color update (avoids full icon rebuild for speed changes)
          const speedEl = el.querySelector('.live-rider-speed') as HTMLElement | null;
          if (speedEl && prev && prev.speedText !== statusTag) {
            speedEl.textContent = statusTag;
            speedEl.style.color = statusColor;
            speedEl.style.borderColor = statusColor;
            speedEl.style.backgroundColor = statusBg;
          }
        }

        // Only rebuild DOM icon if identity, host status, arrow visibility, stale state, or online state changed
        const hadArrow = prev ? (prev.bearing !== null && prev.bearing !== undefined) : false;
        const hasArrow = bearing !== null && bearing !== undefined;
        const identityOrStateChanged =
          !prev ||
          prev.name !== safeName ||
          prev.isOnline !== isOnline ||
          prev.isStale !== isStale ||
          prev.isHost !== m.isHost ||
          prev.color !== color ||
          hadArrow !== hasArrow;
        if (identityOrStateChanged) {
          marker.setIcon(icon);
        }

        memberCacheRef.current.set(m.riderId, {
          lat: m.location.lat,
          lon: m.location.lon,
          name: safeName,
          speedText: statusTag,
          bearing: bearing ?? null,
          isOnline,
          isStale,
          isStopped,
          isHost: m.isHost,
          color,
        });
      }
    });
    scheduleMotionAnimation();
  }, [members, isOnRadar, orientationMode, myHeading, scheduleMotionAnimation]);

  // SOS Marker (Crisp solid alert marker)
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const map = mapInstanceRef.current;

    const resolvedAlerts = (activeSosAlerts && activeSosAlerts.length > 0)
      ? activeSosAlerts
      : (sosAlert ? [sosAlert] : []);

    const validAlerts = resolvedAlerts.filter(
      alert =>
        Number.isFinite(alert.lat) &&
        Number.isFinite(alert.lon) &&
        !(alert.lat === 0 && alert.lon === 0)
    );
    const activeIds = new Set(validAlerts.map(a => a.fromId || a.fromName || 'sos'));

    // Remove cleared SOS beacons
    sosMarkersRef.current.forEach((marker, id) => {
      if (!activeIds.has(id)) {
        marker.remove();
        sosMarkersRef.current.delete(id);
        seenSosTimestampsRef.current.delete(id);
      }
    });

    // Render all concurrent SOS beacons simultaneously
    let latestNewAlertPos: L.LatLngTuple | null = null;
    validAlerts.forEach(alert => {
      const key = alert.fromId || alert.fromName || 'sos';
      const pos: L.LatLngTuple = [alert.lat, alert.lon];
      const html = `
        <div style="position:relative; width:40px; height:40px; display:flex; align-items:center; justify-content:center;">
          <div style="position:absolute; width:38px; height:38px; border-radius:50%; background:#ef4444; opacity:0.3; border:2px solid #ef4444;"></div>
          <div style="position:relative; width:28px; height:28px; border-radius:50%; background:#ef4444; border:2px solid #fff; box-shadow:0 0 12px #ef4444; display:flex; align-items:center; justify-content:center; color:#fff; font-weight:900; font-size:14px;">
            !
          </div>
          <div style="position:absolute; top:-18px; left:50%; transform:translateX(-50%); background:#7f1d1d; border:1px solid #ef4444; color:#fff; font-family:monospace; font-size:9px; font-weight:900; padding:1px 4px; border-radius:3px; white-space:nowrap;">
            SOS: ${escapeHtml(alert.fromName)}
          </div>
        </div>
      `;

      const icon = L.divIcon({
        className: 'live-rider-sos-beacon',
        html,
        iconSize: [40, 40],
        iconAnchor: [20, 20],
      });

      const existing = sosMarkersRef.current.get(key);
      if (!existing) {
        sosMarkersRef.current.set(key, L.marker(pos, { icon, zIndexOffset: 2000 }).addTo(map));
      } else {
        existing.setIcon(icon);
        existing.setLatLng(pos);
      }

      if (seenSosTimestampsRef.current.get(key) !== alert.timestamp) {
        seenSosTimestampsRef.current.set(key, alert.timestamp);
        if (!latestNewAlertPos) {
          latestNewAlertPos = pos;
        }
      }
    });

    if (latestNewAlertPos) {
      map.flyTo(latestNewAlertPos, 16, { animate: true, duration: 1.2 });
    }
  }, [sosAlert, activeSosAlerts]);


  // Dynamic Initial Bounds: auto-encompass active riders on cold-start ONLY (never hijacks camera mid-ride)
  useEffect(() => {
    if (!mapInstanceRef.current || hasInitialFit) return;
    const activeMembers = isOnRadar ? members.filter(m => m.location && m.isOnline !== false) : [];

    const points: L.LatLngTuple[] = [];
    if (myLocation) points.push([myLocation.lat, myLocation.lon]);

    activeMembers.forEach(m => {
      if (m.location) {
        if (m.distanceFromMeMeters === undefined || m.distanceFromMeMeters <= 100000) {
          points.push([m.location.lat, m.location.lon]);
        }
      }
    });

    const getVisibleMapPadding = (): [number, number] => {
      const el = mapContainerRef.current;
      const parent = el?.parentElement;
      if (!el || !parent) return [60, 60];
      const minViewportDim = Math.min(parent.clientWidth, parent.clientHeight);
      const safePad = Math.max(55, Math.round((Math.min(el.clientWidth, el.clientHeight) - minViewportDim) / 2) + 55);
      return [safePad, safePad];
    };

    if (points.length > 1) {
      const bounds = L.latLngBounds(points);
      mapInstanceRef.current.fitBounds(bounds, { padding: getVisibleMapPadding(), maxZoom: 15, animate: true });
      setHasInitialFit(true);
    } else if (points.length === 1) {
      mapInstanceRef.current.setView(points[0], 15);
      setHasInitialFit(true);
    }
  }, [myLocation, members, hasInitialFit, isOnRadar]);

  // Fit bounds to include all crew members
  const handleFitAllRiders = () => {
    if (!mapInstanceRef.current) return;
    triggerHaptic(25);

    const points: L.LatLngTuple[] = [];
    if (myLocation) points.push([myLocation.lat, myLocation.lon]);
    if (isOnRadar) {
      members.forEach(m => {
        if (m.location && m.isOnline !== false) {
          points.push([m.location.lat, m.location.lon]);
        }
      });
    }

    if (points.length === 0) return;

    if (points.length === 1) {
      mapInstanceRef.current.flyTo(points[0], 16, { animate: true, duration: 0.8 });
    } else {
      const el = mapContainerRef.current;
      const parent = el?.parentElement;
      const minViewportDim = el && parent ? Math.min(parent.clientWidth, parent.clientHeight) : 0;
      const safePad = el && parent
        ? Math.max(60, Math.round((Math.min(el.clientWidth, el.clientHeight) - minViewportDim) / 2) + 60)
        : 60;
      const bounds = L.latLngBounds(points);
      mapInstanceRef.current.fitBounds(bounds, { padding: [safePad, safePad], maxZoom: 15, animate: true });
    }
    setSelectedRiderId(null);
    onSelectRider?.('');
  };

  // Recenter on My Location
  const handleRecenterMe = () => {
    if (!mapInstanceRef.current || !myLocation) return;
    triggerHaptic(25);
    mapInstanceRef.current.flyTo([myLocation.lat, myLocation.lon], 16, {
      animate: true,
      duration: 0.8,
    });
    setSelectedRiderId('me');
  };

  return (
    <div className={`relative flex flex-col w-full h-full flex-1 overflow-hidden select-none ${isLight ? 'bg-slate-100' : 'bg-[#080c10]'}`}>

      {/* ─────────────────────────────────────────────────────────────
          LEAFLET MAP CANVAS (Oversized Square >= Diagonal for Zero-Clip Rotation)
      ───────────────────────────────────────────────────────────── */}
      <div className="absolute inset-0 overflow-hidden pointer-events-auto z-0 [isolation:isolate]">
        <div
          ref={mapContainerRef}
          style={{
            position: 'absolute',
            width: '150vmax',
            height: '150vmax',
            top: '50%',
            left: '50%',
            transform: `translate(-50%, -50%) rotate(${targetMapRotation}deg)`,
            transformOrigin: '50% 50%',
            transition: 'transform 0.35s cubic-bezier(0.25, 1, 0.5, 1)',
          }}
          className="cursor-grab active:cursor-grabbing"
        />
      </div>

      {/* ─────────────────────────────────────────────────────────────
          UNIFIED TOP FLOATING ALERT & GUIDANCE STACK (NON-OVERLAPPING)
      ───────────────────────────────────────────────────────────── */}
      <CrewMapTopAlerts
        isLight={isLight}
        isOnRadar={isOnRadar}
        isHost={isHost}
        hasActiveCallout={hasActiveCallout}
        myRiderId={myRiderId}
        myRiderName={myRiderName}
        hasMyLocation={Boolean(myLocation)}
        members={members}
        leaderId={leaderId}
        trailedRiderId={trailedRiderId}
        trailedMember={trailedMember}
        trailingStats={trailingStats}
        squadLeader={squadLeader}
        convoySpreadData={convoySpreadData}
        sosAlert={sosAlert}
        activeSosAlerts={activeSosAlerts}
        crewNotification={crewNotification}
        onDismissSos={onDismissSos}
        onCancelSos={onCancelSos}
        onTrailRider={onTrailRider}
        onClaimSquadLeader={onClaimSquadLeader}
        onDismissCrewNotification={onDismissCrewNotification}
        onFitAllRiders={handleFitAllRiders}
      />

      {/* ─────────────────────────────────────────────────────────────
          SMART STOP INTENT PROMPT ("Tell, Don't Poll" One-Tap FYIs)
      ───────────────────────────────────────────────────────────── */}
      {isOnRadar && stopIntentActive && (
        <StopIntentPromptCard
          isLight={isLight}
          onDismiss={() => setStopIntentActive(false)}
          onSendCallout={onSendCallout}
        />
      )}

      {/* ─────────────────────────────────────────────────────────────
          GOOGLE MAPS-STYLE FLOATING MAP CONTROLS (BOTTOM-RIGHT)
      ───────────────────────────────────────────────────────────── */}
      <CrewMapFloatingControls
        isLight={isLight}
        hasActiveRoute={Boolean(activeRoute)}
        mapLayer={mapLayer}
        orientationMode={orientationMode}
        effectiveCourseHeading={effectiveCourseHeading}
        isRecenteredOnMe={selectedRiderId === 'me'}
        onZoomIn={() => mapInstanceRef.current?.zoomIn()}
        onZoomOut={() => mapInstanceRef.current?.zoomOut()}
        onCycleMapLayer={() => {
          const next: MapLayerType =
            mapLayer === 'dark' ? 'streets' : mapLayer === 'streets' ? 'sunlight' : mapLayer === 'sunlight' ? 'satellite' : 'dark';
          setMapLayer(next);
          onChangeMapLayer?.(next);
        }}
        onToggleOrientation={handleToggleOrientation}
        onRecenterMe={handleRecenterMe}
      />

      {/* ─────────────────────────────────────────────────────────────
          FOCUSED RIDER BOTTOM ACTION CARD
      ───────────────────────────────────────────────────────────── */}
      {isOnRadar && !isBottomSheetExpanded && selectedMember && selectedMember.riderId !== 'me' && (
        <FocusedRiderCard
          isLight={isLight}
          member={selectedMember}
          leaderId={leaderId}
          trailedRiderId={trailedRiderId}
          onClose={() => {
            setSelectedRiderId('me');
            onSelectRider?.('');
          }}
          onTrailRider={onTrailRider}
          onSetSquadLeader={onSetSquadLeader}
        />
      )}

    </div>
  );
};
