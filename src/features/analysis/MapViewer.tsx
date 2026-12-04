import React, { useEffect, useRef, useState, useMemo } from 'react';
import L from 'leaflet';
import { RideAnalysis, PitStop, AppTheme } from '../../shared/types';
import { haversineDistance } from '../routes/gpxParser';
import { GroupMemberInfo } from '../crew/useGroupRide';
import { formatSafeTime, getSafeElapsedSeconds, escapeHtml, sanitizeHexColor, sanitizeCssIdentifier } from '../../shared/units';
import { getRiderProfile } from '../garage/riderProfile';
import { applyBaseMapTileLayer, createSafeCanvasRenderer, safeDestroyLeafletMap } from '../../platform/mapTiles';
import {
  PIN_BADGE_SVG,
  TURNAROUND_SVG,
  FLAG_SVG,
  getCategoryBadgeSpec,
  getSpeedColor,
  HoverScrubState,
  MapRouteMode,
  MapViewerStyle,
} from './mapViewer/mapViewerHelpers';
import { MapViewerToolbar, MapViewerFloatingControls } from './mapViewer/MapViewerOverlays';
import { MapViewerScrubber } from './mapViewer/MapViewerScrubber';

export { getSpeedColor };

interface MapViewerProps {
  analysis: RideAnalysis;
  scrubIndex: number | null;
  onScrubChange: (index: number | null) => void;
  onEditStop?: (stop: PitStop) => void;
  focusedCoordinate?: { lat: number; lon: number; label?: string } | null;
  theme?: AppTheme;
  groupMembers?: GroupMemberInfo[];
}

export const MapViewer: React.FC<MapViewerProps> = ({
  analysis,
  scrubIndex,
  onScrubChange,
  onEditStop,
  focusedCoordinate,
  theme = 'dark',
  groupMembers,
}) => {
  const isLight = theme === 'light';
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const trackLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const scrubberMarkerRef = useRef<L.Marker | null>(null);
  const focusedMarkerRef = useRef<L.Marker | null>(null);
  const traveledPolylineRef = useRef<L.Polyline | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const overlayTileLayerRef = useRef<L.TileLayer | null>(null);
  const currentMapStyleRef = useRef<string>('');
  const lastFittedViewKeyRef = useRef<string>('');
  const scrubIndexRef = useRef<number | null>(scrubIndex);
  scrubIndexRef.current = scrubIndex;

  // Base Map Tile Style initialized from Settings default
  const initialLayerPref = getRiderProfile().defaultMapLayer;
  const [mapStyle, setMapStyle] = useState<MapViewerStyle>(
    initialLayerPref === 'satellite'
      ? 'satellite'
      : initialLayerPref === 'dark'
      ? 'dark'
      : initialLayerPref === 'sunlight'
      ? 'sunlight'
      : 'osm'
  );
  const [isLayersOpen, setIsLayersOpen] = useState(false);
  // Default pit stops to TRUE so riders immediately see and can click/edit stops
  const [showPitStops, setShowPitStops] = useState(true);
  const [showPointDots, setShowPointDots] = useState(false);
  const [showMilestones, setShowMilestones] = useState(false);
  const [showHeatmapLegend, setShowHeatmapLegend] = useState(true);

  // Out & Back Route Detection and Mode
  const [routeMode, setRouteMode] = useState<MapRouteMode>('all');

  // Playback & Video Scrubber states
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(2); // 1x, 2x, 5x, 10x
  const [isLooping, setIsLooping] = useState(true);
  const [followBike, setFollowBike] = useState(false);

  // YouTube-Style Scrubber & Collapsible tray states
  const [isScrubberExpanded, setIsScrubberExpanded] = useState(false);
  const [hoverScrub, setHoverScrub] = useState<HoverScrubState | null>(null);
  const scrubberBarRef = useRef<HTMLDivElement>(null);

  // Compute turnaround point (point of maximum straight-line displacement from start)
  const turnaroundIndex = useMemo(() => {
    if (!analysis.points || analysis.points.length < 10) return -1;
    const start = analysis.points[0];
    let maxDisplacement = 0;
    let maxIdx = -1;
    for (let i = 0; i < analysis.points.length; i++) {
      const pt = analysis.points[i];
      const d = haversineDistance(start.lat, start.lon, pt.lat, pt.lon);
      if (d > maxDisplacement) {
        maxDisplacement = d;
        maxIdx = i;
      }
    }
    const end = analysis.points[analysis.points.length - 1];
    const endDisplacement = haversineDistance(start.lat, start.lon, end.lat, end.lon);
    // If turnaround occurred between 20% and 85% of points, and ride returned substantially closer to start
    const isOutAndBack =
      maxIdx > analysis.points.length * 0.2 &&
      maxIdx < analysis.points.length * 0.85 &&
      endDisplacement < maxDisplacement * 0.75;

    return isOutAndBack ? maxIdx : -1;
  }, [analysis.points]);

  const activePoints = analysis.points;

  // Pre-calculated Leaflet coordinates tuple array to avoid O(N) allocations during playback/scrubbing
  const activeCoords = useMemo(() => {
    return activePoints.map(p => [p.lat, p.lon] as L.LatLngTuple);
  }, [activePoints]);

  const currentIndex = scrubIndex !== null ? Math.min(scrubIndex, activePoints.length - 1) : 0;
  const currentPoint = activePoints[currentIndex] || activePoints[0];

  // Instant road gradient % (slope = Δele / Δdist * 100)
  const currentGradient = useMemo(() => {
    if (!activePoints || activePoints.length < 5) return 0;
    const prevIdx = Math.max(0, currentIndex - 3);
    const nextIdx = Math.min(activePoints.length - 1, currentIndex + 3);
    const pPrev = activePoints[prevIdx];
    const pNext = activePoints[nextIdx];
    if (!pPrev || !pNext || pPrev.ele === null || pNext.ele === null) return 0;
    const distM = (pNext.distanceFromStartKm - pPrev.distanceFromStartKm) * 1000;
    if (distM < 5) return 0;
    const dEle = pNext.ele - pPrev.ele;
    const slope = (dEle / distM) * 100;
    return Math.max(-30, Math.min(30, slope));
  }, [activePoints, currentIndex]);

  // Elevation Profile SVG path & boundaries
  const elevationProfileData = useMemo(() => {
    if (!activePoints || activePoints.length < 2) return null;
    let minEle = Infinity;
    let maxEle = -Infinity;
    const totalDist = activePoints[activePoints.length - 1].distanceFromStartKm || 1;

    const step = Math.max(1, Math.floor(activePoints.length / 200));
    const sampled: Array<{ xPct: number; ele: number; distKm: number }> = [];

    for (let i = 0; i < activePoints.length; i += step) {
      const p = activePoints[i];
      const ele = p.ele !== null ? p.ele : (sampled[sampled.length - 1]?.ele || 0);
      if (ele < minEle) minEle = ele;
      if (ele > maxEle) maxEle = ele;
      sampled.push({
        xPct: (p.distanceFromStartKm / totalDist) * 100,
        ele,
        distKm: p.distanceFromStartKm
      });
    }

    if (minEle === Infinity) {
      minEle = 0;
      maxEle = 100;
    }
    const eleRange = Math.max(10, maxEle - minEle);
    const svgHeight = 44;
    const pointsStr = sampled.map(s => {
      const y = svgHeight - ((s.ele - minEle) / eleRange) * (svgHeight - 6) - 3;
      return `${s.xPct.toFixed(2)},${y.toFixed(2)}`;
    }).join(' ');

    const areaPath = `0,${svgHeight} ` + pointsStr + ` 100,${svgHeight}`;

    return {
      minEle: Math.round(minEle),
      maxEle: Math.round(maxEle),
      elevGain: Math.round(analysis.elevGainM),
      elevUnit: 'm',
      pointsStr,
      areaPath,
      sampled
    };
  }, [activePoints, analysis.elevGainM]);

  // Calculate elapsed ride time up to scrub position
  const getElapsedTime = (index: number) => {
    const elapsed = getSafeElapsedSeconds(analysis.points[0]?.time, activePoints[index]?.time);
    return elapsed !== null ? elapsed : index * 2;
  };

  const elapsedSeconds = getElapsedTime(currentIndex);
  const totalDuration = analysis.totalDurationSeconds || activePoints.length * 2;

  // Video playback loop
  useEffect(() => {
    let interval: any = null;
    if (isPlaying) {
      interval = setInterval(() => {
        const cur = scrubIndexRef.current === null ? 0 : scrubIndexRef.current;
        const next = cur + 1;
        if (next >= activePoints.length) {
          if (isLooping) {
            onScrubChange(0);
          } else {
            setIsPlaying(false);
          }
        } else {
          onScrubChange(next);
          if (followBike && mapInstanceRef.current && activePoints[next]) {
            const p = activePoints[next];
            mapInstanceRef.current.panTo([p.lat, p.lon], { animate: true, duration: 0.2 });
          }
        }
      }, Math.max(40, Math.round(300 / playbackSpeed)));
    }
    return () => {
      if (interval) clearInterval(interval);
    };
  }, [isPlaying, playbackSpeed, isLooping, followBike, activePoints, onScrubChange]);

  // Automated ResizeObserver to prevent grey tiles when switching tabs or resizing
  useEffect(() => {
    if (!mapContainerRef.current) return;
    const observer = new ResizeObserver(() => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.invalidateSize();
      }
    });
    observer.observe(mapContainerRef.current);
    return () => observer.disconnect();
  }, []);

  // Speed Profile SVG path & boundaries
  const speedProfileData = useMemo(() => {
    if (!activePoints || activePoints.length < 2) return null;
    const maxSpeed = Math.max(10, analysis.maxSpeedKmh);
    const totalDist = activePoints[activePoints.length - 1].distanceFromStartKm || 1;

    const step = Math.max(1, Math.floor(activePoints.length / 200));
    const sampled: Array<{ xPct: number; speed: number; distKm: number }> = [];

    for (let i = 0; i < activePoints.length; i += step) {
      const p = activePoints[i];
      const speed = Math.max(0, p.speedKmh);
      sampled.push({
        xPct: (p.distanceFromStartKm / totalDist) * 100,
        speed,
        distKm: p.distanceFromStartKm,
      });
    }

    const svgHeight = 44;
    const pointsStr = sampled.map(s => {
      const y = svgHeight - (s.speed / maxSpeed) * (svgHeight - 6) - 3;
      return `${s.xPct.toFixed(2)},${y.toFixed(2)}`;
    }).join(' ');

    const areaPath = `0,${svgHeight} ` + pointsStr + ` 100,${svgHeight}`;

    return {
      minSpeed: 0,
      maxSpeed: Math.round(maxSpeed),
      avgSpeed: Math.round(analysis.movingAvgSpeedKmh),
      speedUnit: 'km/h',
      pointsStr,
      areaPath,
      sampled,
    };
  }, [activePoints, analysis.maxSpeedKmh, analysis.movingAvgSpeedKmh]);

  // Proportional pit-stop notches for timeline chapter marks
  const pitStopNotches = useMemo(() => {
    if (!analysis.pitStops || analysis.pitStops.length === 0 || analysis.totalDistanceKm <= 0) return [];
    return analysis.pitStops.map(pit => {
      const pct = Math.min(100, Math.max(0, (pit.distanceKm / analysis.totalDistanceKm) * 100));
      return {
        ...pit,
        pct,
      };
    });
  }, [analysis.pitStops, analysis.totalDistanceKm]);

  // Scrubber mouse & touch handlers for hover preview & seeking
  const handleScrubberMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activePoints.length < 2) return;
    const targetEl = e.currentTarget || scrubberBarRef.current;
    if (!targetEl) return;
    const rect = targetEl.getBoundingClientRect();
    const clientX = e.clientX;
    const pct = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const idx = Math.min(Math.floor(pct * (activePoints.length - 1)), activePoints.length - 1);
    const pt = activePoints[idx];
    setHoverScrub({
      pct: pct * 100,
      pt,
      idx,
      x: clientX - rect.left,
    });
  };

  const handleScrubberMouseLeave = () => {
    setHoverScrub(null);
  };

  const handleScrubberClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activePoints.length < 2) return;
    const targetEl = e.currentTarget || scrubberBarRef.current;
    if (!targetEl) return;
    const rect = targetEl.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const idx = Math.min(Math.floor(pct * (activePoints.length - 1)), activePoints.length - 1);
    onScrubChange(idx);
  };

  // Mobile touch dragging handler for scrubber tracks and dual SVG profile graphs
  const handleScrubberTouch = (e: React.TouchEvent<HTMLDivElement>) => {
    if (activePoints.length < 2 || !e.touches || e.touches.length === 0) return;
    const targetEl = e.currentTarget || scrubberBarRef.current;
    if (!targetEl) return;
    const rect = targetEl.getBoundingClientRect();
    const clientX = e.touches[0].clientX;
    const pct = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const idx = Math.min(Math.floor(pct * (activePoints.length - 1)), activePoints.length - 1);
    const pt = activePoints[idx];
    setHoverScrub({
      pct: pct * 100,
      pt,
      idx,
      x: clientX - rect.left,
    });
    onScrubChange(idx);
  };

  const handleScrubberTouchEnd = () => {
    setHoverScrub(null);
  };

  // Keyboard shortcut listener
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying(prev => !prev);
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        const step = e.shiftKey ? 20 : 2;
        const next = Math.min(activePoints.length - 1, (scrubIndexRef.current || 0) + step);
        onScrubChange(next);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        const step = e.shiftKey ? 20 : 2;
        const prev = Math.max(0, (scrubIndexRef.current || 0) - step);
        onScrubChange(prev);
      } else if (e.code === 'Home') {
        e.preventDefault();
        onScrubChange(0);
      } else if (e.code === 'End') {
        e.preventDefault();
        onScrubChange(activePoints.length - 1);
      }
      // Note: 'D' key for diagnostics is handled globally in App.tsx — removed here to prevent double-fire
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activePoints.length, onScrubChange]);

  // Initialize and update base Leaflet Map
  useEffect(() => {
    if (!mapContainerRef.current) return;

    if (!mapInstanceRef.current) {
      if ((mapContainerRef.current as any)._leaflet_id) {
        delete (mapContainerRef.current as any)._leaflet_id;
      }
      const firstPt = analysis.points[0];
      const initialCenter: L.LatLngTuple =
        firstPt && Number.isFinite(firstPt.lat) && Number.isFinite(firstPt.lon)
          ? [firstPt.lat, firstPt.lon]
          : [18.5204, 73.8567];
      // Initialize with center + zoom + safe shared canvas renderer so map._loaded is true before layers attach
      const map = L.map(mapContainerRef.current, {
        center: initialCenter,
        zoom: 12,
        zoomControl: false,
        attributionControl: false,
        preferCanvas: true,
        renderer: createSafeCanvasRenderer({ padding: 0.5 }),
      });
      mapInstanceRef.current = map;
      trackLayerGroupRef.current = L.layerGroup().addTo(map);
    }

    const map = mapInstanceRef.current;
    const trackGroup = trackLayerGroupRef.current || L.layerGroup().addTo(map);
    trackLayerGroupRef.current = trackGroup;

    // Update Tile Layers ONLY when mapStyle changes to avoid tile flickering & net::ERR_ABORTED errors
    if (currentMapStyleRef.current !== mapStyle || !tileLayerRef.current) {
      const { baseLayer, overlayLayer } = applyBaseMapTileLayer(map, mapStyle, {
        baseLayer: tileLayerRef.current,
        overlayLayer: overlayTileLayerRef.current,
      });
      tileLayerRef.current = baseLayer;
      overlayTileLayerRef.current = overlayLayer;
      currentMapStyleRef.current = mapStyle;
    }

    // Clear only previous route/stop/milestone vector layers (preserve base tiles, scrubber, focus beacon, and crew markers)
    trackGroup.clearLayers();

    const allCoords: L.LatLngTuple[] = [];
    const maxKmh = analysis.maxSpeedKmh;
    const pts = analysis.points;

    // Reuse the map's single shared HTML5 Canvas renderer initialized with L.map
    const canvasRenderer = map.options.renderer;

    // 1. Draw Route Lines Based on Selected Route Mode
    if (routeMode === 'split' && turnaroundIndex > 0) {
      // Outbound Segment (Start -> Turnaround) in vibrant Sky Blue
      const outboundCoords: L.LatLngTuple[] = [];
      for (let i = 0; i <= turnaroundIndex; i++) {
        outboundCoords.push([pts[i].lat, pts[i].lon]);
      }
      allCoords.push(...outboundCoords);

      // Underline shadow
      L.polyline(outboundCoords, {
        color: isLight ? '#0f172a' : '#000000',
        weight: 7,
        opacity: 0.6,
        lineCap: 'round',
        renderer: canvasRenderer,
      }).addTo(trackGroup);

      // Outbound solid Cyan line
      const outboundLine = L.polyline(outboundCoords, {
        color: '#0284c7',
        weight: 5,
        opacity: 0.95,
        lineCap: 'round',
        renderer: canvasRenderer,
      }).addTo(trackGroup);
      outboundLine.bindTooltip('<b>Outbound Leg (Leg 1)</b>', { sticky: true });

      // Return Segment (Turnaround -> Finish) in vibrant Coral Rose with slight visual offset
      const returnCoords: L.LatLngTuple[] = [];
      for (let i = turnaroundIndex; i < pts.length; i++) {
        // Micro offset (+0.00006 deg lat/lon ~ 6 meters) so overlapping roads don't occlude
        returnCoords.push([pts[i].lat + 0.00005, pts[i].lon + 0.00005]);
      }
      allCoords.push(...returnCoords);

      L.polyline(returnCoords, {
        color: isLight ? '#0f172a' : '#000000',
        weight: 7,
        opacity: 0.6,
        lineCap: 'round',
        renderer: canvasRenderer,
      }).addTo(trackGroup);

      // Return dashed Coral line
      const returnLine = L.polyline(returnCoords, {
        color: '#f43f5e',
        weight: 5,
        opacity: 0.95,
        dashArray: '8, 6',
        lineCap: 'round',
        renderer: canvasRenderer,
      }).addTo(trackGroup);
      returnLine.bindTooltip('<b>Return Leg (Leg 2 - Offset View)</b>', { sticky: true });

      // Turnaround Marker Pin
      const turnPt = pts[turnaroundIndex];
      const turnIcon = L.divIcon({
        className: 'turnaround-marker',
        html: `<div style="padding:3px 8px; background:#0f172a; border:2px solid #f59e0b; color:#f59e0b; font-family:monospace; font-weight:bold; font-size:10px; border-radius:12px; box-shadow:0 0 10px rgba(245,158,11,0.5); white-space:nowrap; display:inline-flex; align-items:center; gap:4px;">${TURNAROUND_SVG}<span>TURNAROUND</span></div>`,
        iconSize: [110, 22],
        iconAnchor: [55, 11],
      });
      L.marker([turnPt.lat, turnPt.lon], { icon: turnIcon })
        .addTo(trackGroup)
        .bindPopup(`<b>Turnaround Point</b><br/>Farthest point: ${turnPt.distanceFromStartKm.toFixed(1)} km mark`);

    } else if (routeMode === 'outbound' && turnaroundIndex > 0) {
      // Outbound only
      const outboundCoords: L.LatLngTuple[] = [];
      for (let i = 0; i <= turnaroundIndex; i++) {
        outboundCoords.push([pts[i].lat, pts[i].lon]);
      }
      allCoords.push(...outboundCoords);

      L.polyline(outboundCoords, {
        color: '#0284c7',
        weight: 5,
        opacity: 0.95,
        lineCap: 'round',
        renderer: canvasRenderer,
      }).addTo(trackGroup);

    } else if (routeMode === 'return' && turnaroundIndex > 0) {
      // Return only
      const returnCoords: L.LatLngTuple[] = [];
      for (let i = turnaroundIndex; i < pts.length; i++) {
        returnCoords.push([pts[i].lat, pts[i].lon]);
      }
      allCoords.push(...returnCoords);

      L.polyline(returnCoords, {
        color: '#f43f5e',
        weight: 5,
        opacity: 0.95,
        lineCap: 'round',
        renderer: canvasRenderer,
      }).addTo(trackGroup);

    } else {
      // Full Speed Heatmap Mode — Aggregated speed bucket chunking (100x fewer DOM polylines)
      analysis.segments.forEach(seg => {
        const segCoords = seg.points.map(p => [p.lat, p.lon] as L.LatLngTuple);
        allCoords.push(...segCoords);

        // High contrast under-line
        L.polyline(segCoords, {
          color: isLight ? '#0f172a' : '#05080b',
          weight: 7,
          opacity: 0.5,
          lineCap: 'round',
          lineJoin: 'round',
          renderer: canvasRenderer,
        }).addTo(trackGroup);

        // Group consecutive points sharing the same color into continuous polyline chunks.
        // Adjacent chunks share boundary vertices so the rendered speed line has zero gaps.
        const chunks: Array<{
          coords: L.LatLngTuple[];
          color: string;
          avgSpeed: number;
          startDist: number;
          endDist: number;
        }> = [];

        let currentCoords: L.LatLngTuple[] = [];
        let currentColor = '';
        let speedSum = 0;
        let speedCount = 0;
        let chunkStartDist = 0;
        let chunkEndDist = 0;

        for (let i = 0; i < seg.points.length; i++) {
          const pt = seg.points[i];
          const ptColor = getSpeedColor(pt.speedKmh, maxKmh);
          const coord: L.LatLngTuple = [pt.lat, pt.lon];

          if (currentCoords.length === 0) {
            currentCoords.push(coord);
            currentColor = ptColor;
            speedSum = pt.speedKmh;
            speedCount = 1;
            chunkStartDist = pt.distanceFromStartKm;
            chunkEndDist = pt.distanceFromStartKm;
          } else if (ptColor === currentColor) {
            currentCoords.push(coord);
            speedSum += pt.speedKmh;
            speedCount++;
            chunkEndDist = pt.distanceFromStartKm;
          } else {
            // Append boundary point so the previous line connects seamlessly to this point
            currentCoords.push(coord);
            chunkEndDist = pt.distanceFromStartKm;
            chunks.push({
              coords: currentCoords,
              color: currentColor,
              avgSpeed: speedCount > 0 ? speedSum / speedCount : 0,
              startDist: chunkStartDist,
              endDist: chunkEndDist,
            });

            // Start new chunk with boundary point as first vertex
            currentCoords = [coord];
            currentColor = ptColor;
            speedSum = pt.speedKmh;
            speedCount = 1;
            chunkStartDist = pt.distanceFromStartKm;
            chunkEndDist = pt.distanceFromStartKm;
          }
        }

        if (currentCoords.length > 1) {
          chunks.push({
            coords: currentCoords,
            color: currentColor,
            avgSpeed: speedCount > 0 ? speedSum / speedCount : 0,
            startDist: chunkStartDist,
            endDist: chunkEndDist,
          });
        }

        // Render aggregated speed chunks via HTML5 Canvas
        chunks.forEach(chunk => {
          const poly = L.polyline(chunk.coords, {
            color: chunk.color,
            weight: 4.5,
            opacity: 0.95,
            lineCap: 'round',
            lineJoin: 'round',
            renderer: canvasRenderer,
          }).addTo(trackGroup);

          poly.bindTooltip(
            `<div style="font-family:monospace; font-size:11px; padding:3px 6px; background:${isLight ? '#ffffff' : '#0d131a'}; color:${isLight ? '#0f172a' : '#ffffff'}; border:1px solid ${chunk.color}; border-radius:4px; box-shadow:0 2px 8px rgba(0,0,0,0.4);">
              <strong style="color:${chunk.color}; font-size:12px;">~${Math.round(chunk.avgSpeed)} km/h</strong><br/>
              <span style="opacity:0.8; font-size:10px;">${chunk.startDist.toFixed(1)} – ${chunk.endDist.toFixed(1)} km</span>
            </div>`,
            { sticky: true }
          );
        });
      });
    }

    // 2. Clickable GPS Point Dots (optional breadcrumbs)
    if (showPointDots && pts.length > 0) {
      const dotStep = Math.max(1, Math.ceil(pts.length / 400));
      for (let idx = 0; idx < pts.length; idx += dotStep) {
        const pt = pts[idx];
        const dotColor = getSpeedColor(pt.speedKmh, maxKmh);
        const dot = L.circleMarker([pt.lat, pt.lon], {
          radius: 3.5,
          color: isLight ? '#ffffff' : '#090c0a',
          weight: 1,
          fillColor: dotColor,
          fillOpacity: 0.9,
          renderer: canvasRenderer,
        }).addTo(trackGroup);

        dot.on('click', () => {
          onScrubChange(idx);
        });
      }
    }

    // 4. Dynamic Traveled Polyline Overlay (preserved across stop/milestone/style updates)
    if (!traveledPolylineRef.current) {
      traveledPolylineRef.current = L.polyline([], {
        color: '#38bdf8',
        weight: 5,
        opacity: 0.95,
        lineCap: 'round',
        lineJoin: 'round',
        renderer: canvasRenderer,
      }).addTo(map);
    }
    traveledPolylineRef.current.bringToFront();

    // 5. Start & Finish Markers
    if (pts.length > 0) {
      let startPt = pts[0];
      let endPt = pts[pts.length - 1];
      let startLabel = 'Track Start';
      let finishLabel = 'Finish Line';

      if (routeMode === 'outbound' && turnaroundIndex > 0) {
        endPt = pts[turnaroundIndex];
        finishLabel = 'Turnaround Point';
      } else if (routeMode === 'return' && turnaroundIndex > 0) {
        startPt = pts[turnaroundIndex];
        startLabel = 'Return Leg Start';
      }

      // Start Marker
      const startIcon = L.divIcon({
        className: 'custom-start-marker',
        html: `<div style="width:26px; height:26px; background:#0f172a; border:2px solid #10b981; color:#10b981; border-radius:6px; display:flex; align-items:center; justify-content:center; font-family:monospace; font-weight:900; font-size:11px; box-shadow:0 0 10px rgba(16,185,129,0.5);">ST</div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });
      const startTimeText = formatSafeTime(startPt.time);
      L.marker([startPt.lat, startPt.lon], { icon: startIcon })
        .addTo(trackGroup)
        .bindPopup(
          `<b>${escapeHtml(startLabel)}</b>${startTimeText && startTimeText !== '—' ? `<br/>${escapeHtml(startTimeText)}` : ''}`
        );

      // Finish Marker
      const finishIcon = L.divIcon({
        className: 'custom-finish-marker',
        html: `<div style="width:26px; height:26px; background:#0f172a; border:2px solid #f43f5e; color:#f43f5e; border-radius:6px; display:flex; align-items:center; justify-content:center; font-family:monospace; font-weight:900; font-size:11px; box-shadow:0 0 10px rgba(244,63,94,0.5);">FIN</div>`,
        iconSize: [26, 26],
        iconAnchor: [13, 13],
      });
      const endTimeText = formatSafeTime(endPt.time);
      L.marker([endPt.lat, endPt.lon], { icon: finishIcon })
        .addTo(trackGroup)
        .bindPopup(
          `<b>${escapeHtml(finishLabel)}</b>${endTimeText && endTimeText !== '—' ? `<br/>${escapeHtml(endTimeText)}` : ''}`
        );

      // Fit map bounds only when track geometry or route leg mode changes (not on layer/stop toggles)
      const viewKey = `${pts.length}:${pts[0].lat.toFixed(5)},${pts[0].lon.toFixed(5)}:${pts[pts.length - 1].lat.toFixed(5)},${pts[pts.length - 1].lon.toFixed(5)}:${routeMode}`;
      if (lastFittedViewKeyRef.current !== viewKey) {
        lastFittedViewKeyRef.current = viewKey;
        if (allCoords.length > 1) {
          try {
            const bounds = L.latLngBounds(allCoords);
            if (bounds.isValid()) {
              map.fitBounds(bounds, { padding: [36, 36], maxZoom: 16 });
            }
          } catch {
            // ignore bounds errors
          }
        } else if (allCoords.length === 1) {
          map.setView(allCoords[0], 14);
        }
      }
    }

    // 6. Add Pit Stop markers IF explicitly enabled by user
    if (showPitStops && analysis.pitStops.length > 0) {
      analysis.pitStops.forEach(pit => {
        const badge = getCategoryBadgeSpec(pit.category);
        // Clean, compact circular SVG pin badge — clicks open editor modal
        const pitIcon = L.divIcon({
          className: 'pit-marker',
          html: `<div style="width:28px; height:28px; border-radius:50%; background:#0f172a; border:2px solid ${badge.color}; color:${badge.color}; display:flex; align-items:center; justify-content:center; box-shadow:0 2px 8px rgba(0,0,0,0.6); cursor:pointer;">${badge.svg}</div>`,
          iconSize: [28, 28],
          iconAnchor: [14, 14],
        });

        const marker = L.marker([pit.lat, pit.lon], { icon: pitIcon }).addTo(trackGroup);

        // Hover tooltip for quick preview
        const stopTooltipEl = document.createElement('div');
        stopTooltipEl.style.cssText = 'font-family:monospace; font-size:11px; padding:2px 6px;';
        const mins = Math.round(pit.durationSeconds / 60);
        const hasDurationInName = /\(\d+\s*m(?:in)?\)/i.test(pit.name);
        stopTooltipEl.textContent = `${pit.name}${!hasDurationInName && mins > 0 ? ` (${mins} min)` : ''} — Click to edit`;
        marker.bindTooltip(stopTooltipEl, { direction: 'top', offset: [0, -14] });

        // Click opens StopEditorModal instead of a static popup
        marker.on('click', () => {
          onEditStop?.(pit);
        });
      });
    }

    // 7. Distance Milestone Markers (every 10 km or 25 km)
    if (showMilestones && pts.length > 1) {
      const totalDistKm = analysis.totalDistanceKm;
      const stepDist = totalDistKm > 60 ? 25 : 10;
      let nextMilestone = stepDist;
      for (let i = 1; i < pts.length; i++) {
        const ptDist = pts[i].distanceFromStartKm ?? 0;
        if (ptDist >= nextMilestone && ptDist < totalDistKm - 1) {
          const msLabel = `${Math.round(nextMilestone)} km`;
          const msIcon = L.divIcon({
            className: 'custom-milestone-marker',
            html: `<div style="padding:2px 6px; background:#0f172a; border:1.5px solid #38bdf8; color:#38bdf8; border-radius:6px; font-family:monospace; font-weight:800; font-size:10px; box-shadow:0 2px 6px rgba(0,0,0,0.6); white-space:nowrap; display:inline-flex; align-items:center; gap:3px;">${FLAG_SVG}<span>${msLabel}</span></div>`,
            iconSize: [52, 20],
            iconAnchor: [26, 10],
          });
          L.marker([pts[i].lat, pts[i].lon], { icon: msIcon })
            .addTo(trackGroup)
            .bindTooltip(`Milestone: ${msLabel} reached`, { direction: 'top', offset: [0, -10] });
          nextMilestone += stepDist;
        }
      }
    }

    const resizeTimer = setTimeout(() => {
      if (mapInstanceRef.current) {
        mapInstanceRef.current.invalidateSize();
      }
    }, 150);

    return () => {
      clearTimeout(resizeTimer);
    };

  }, [analysis, mapStyle, showPitStops, showPointDots, routeMode, turnaroundIndex, isLight, showMilestones]);

  // Clean up Leaflet map instance on component unmount
  useEffect(() => {
    return () => {
      if (mapInstanceRef.current) {
        safeDestroyLeafletMap(mapInstanceRef.current);
        mapInstanceRef.current = null;
      }
      if (mapContainerRef.current && (mapContainerRef.current as any)._leaflet_id) {
        delete (mapContainerRef.current as any)._leaflet_id;
      }
      trackLayerGroupRef.current = null;
      traveledPolylineRef.current = null;
      scrubberMarkerRef.current = null;
      focusedMarkerRef.current = null;
      friendMarkersRef.current.clear();
      tileLayerRef.current = null;
      overlayTileLayerRef.current = null;
      currentMapStyleRef.current = '';
      lastFittedViewKeyRef.current = '';
    };
  }, []);

  // Update scrubber cursor marker & Traveled route on map
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const map = mapInstanceRef.current;

    const pt = activePoints[currentIndex];
    if (pt) {
      const scrubPos: L.LatLngTuple = [pt.lat, pt.lon];
      const heading = pt.bearing !== null ? pt.bearing : 0;
      const speed = `${Math.round(pt.speedKmh)} km/h`;

      if (!scrubberMarkerRef.current) {
        const markerHtml = `
          <div style="position:relative; width:34px; height:34px; display:flex; align-items:center; justify-content:center;">
            <!-- Pulse halo -->
            <div style="position:absolute; inset:0; border-radius:50%; background:rgba(56,189,248,0.35); animation:ping 1.5s infinite;"></div>
            <!-- Rotating Heading Arrow -->
            <div class="scrubber-heading-arrow" style="position:relative; width:28px; height:28px; border-radius:50%; background:#0f172a; border:2px solid #38bdf8; display:flex; align-items:center; justify-content:center; box-shadow:0 0 14px #38bdf8; transform:rotate(${heading}deg);">
              <div style="width:0; height:0; border-left:4px solid transparent; border-right:4px solid transparent; border-bottom:10px solid #38bdf8; transform:translateY(-2px);"></div>
            </div>
            <!-- Floating live speed tag -->
            <div class="scrubber-speed-tag" style="position:absolute; top:-24px; left:50%; transform:translateX(-50%); background:#0f172a; border:1px solid #38bdf8; color:#38bdf8; font-family:monospace; font-size:10px; font-weight:900; padding:1px 6px; border-radius:3px; white-space:nowrap; box-shadow:0 2px 8px rgba(0,0,0,0.8);">
              ${speed}
            </div>
          </div>
        `;

        const cursorIcon = L.divIcon({
          className: 'scrubber-marker',
          html: markerHtml,
          iconSize: [34, 34],
          iconAnchor: [17, 17],
        });
        scrubberMarkerRef.current = L.marker(scrubPos, { icon: cursorIcon, zIndexOffset: 1000 }).addTo(map);
      } else {
        scrubberMarkerRef.current.setLatLng(scrubPos);
        const markerEl = scrubberMarkerRef.current.getElement();
        if (markerEl) {
          const arrowEl = markerEl.querySelector('.scrubber-heading-arrow') as HTMLElement | null;
          if (arrowEl) {
            arrowEl.style.transform = `rotate(${heading}deg)`;
          }
          const speedEl = markerEl.querySelector('.scrubber-speed-tag') as HTMLElement | null;
          if (speedEl) {
            speedEl.textContent = speed;
          }
        }
      }

      if (traveledPolylineRef.current) {
        traveledPolylineRef.current.setLatLngs(activeCoords.slice(0, currentIndex + 1));
      }
    }
  }, [currentIndex, activePoints, activeCoords]);

  // Center and highlight stop / coordinate when selected by user from list
  useEffect(() => {
    if (!mapInstanceRef.current) return;
    if (!focusedCoordinate) {
      if (focusedMarkerRef.current) {
        focusedMarkerRef.current.remove();
        focusedMarkerRef.current = null;
      }
      return;
    }
    const map = mapInstanceRef.current;
    setShowPitStops(true);
    map.flyTo([focusedCoordinate.lat, focusedCoordinate.lon], 15, { duration: 1.0 });

    if (focusedMarkerRef.current) {
      focusedMarkerRef.current.remove();
    }

    const beaconIcon = L.divIcon({
      className: 'focused-beacon-marker',
      html: `<div style="position:relative; width:44px; height:44px; display:flex; align-items:center; justify-content:center;">
        <div style="position:absolute; width:40px; height:40px; border-radius:50%; background:rgba(245, 158, 11, 0.4); animation:ping 1.5s cubic-bezier(0, 0, 0.2, 1) infinite;"></div>
        <div style="width:30px; height:30px; border-radius:50%; background:#0f172a; border:2px solid #f59e0b; color:#f59e0b; display:flex; align-items:center; justify-content:center; box-shadow:0 0 12px rgba(245,158,11,0.6); z-index:10;">
          ${PIN_BADGE_SVG}
        </div>
      </div>`,
      iconSize: [44, 44],
      iconAnchor: [22, 22],
    });

    const marker = L.marker([focusedCoordinate.lat, focusedCoordinate.lon], {
      icon: beaconIcon,
      zIndexOffset: 3000,
    }).addTo(map);

    if (focusedCoordinate.label) {
      const popupDiv = document.createElement('div');
      popupDiv.style.cssText = `font-family:monospace; font-size:12px; font-weight:bold; color:${isLight ? '#0f172a' : '#f1f5f9'}; padding:3px 6px;`;
      popupDiv.textContent = focusedCoordinate.label;
      marker.bindPopup(popupDiv).openPopup();
    }

    focusedMarkerRef.current = marker;
  }, [focusedCoordinate, isLight]);

  // Live Crew Friend Markers on Map
  const friendMarkersRef = useRef<Map<string, L.Marker>>(new Map());

  useEffect(() => {
    if (!mapInstanceRef.current) return;
    const map = mapInstanceRef.current;

    if (!groupMembers || groupMembers.length === 0) {
      friendMarkersRef.current.forEach(m => m.remove());
      friendMarkersRef.current.clear();
      return;
    }

    groupMembers.forEach(m => {
      if (!m.location) return;
      const pos: L.LatLngTuple = [m.location.lat, m.location.lon];
      const safeName = (m.name || 'Rider').trim() || 'Rider';
      const initial = safeName.slice(0, 1).toUpperCase();
      const color = sanitizeHexColor(m.color, '#ffe600');
      const speedText = `${Math.round(m.location.speedKmh)} km/h`;

      const html = `
        <div style="position:relative; width:32px; height:32px; display:flex; align-items:center; justify-content:center;">
          <div style="width:26px; height:26px; border-radius:50%; background:${color}; border:2px solid #000; box-shadow:0 0 10px ${color}; display:flex; align-items:center; justify-content:center; color:#000; font-family:monospace; font-weight:900; font-size:11px;">
            ${escapeHtml(initial)}
          </div>
          <div style="position:absolute; top:-20px; left:50%; transform:translateX(-50%); background:#0f172a; border:1px solid ${color}; color:${color}; font-family:monospace; font-size:9px; font-weight:bold; padding:0 4px; border-radius:3px; white-space:nowrap; box-shadow:0 2px 6px rgba(0,0,0,0.8);">
            ${escapeHtml(safeName)}: ${speedText}
          </div>
        </div>
      `;

      const icon = L.divIcon({
        className: `friend-marker-${sanitizeCssIdentifier(m.riderId, 'peer')}`,
        html,
        iconSize: [32, 32],
        iconAnchor: [16, 16],
      });

      let marker = friendMarkersRef.current.get(m.riderId);
      if (!marker) {
        marker = L.marker(pos, { icon, zIndexOffset: 900 }).addTo(map);
        friendMarkersRef.current.set(m.riderId, marker);
      } else {
        marker.setIcon(icon);
        marker.setLatLng(pos);
      }
    });

    friendMarkersRef.current.forEach((marker, id) => {
      if (!groupMembers.some(m => m.riderId === id)) {
        marker.remove();
        friendMarkersRef.current.delete(id);
      }
    });
  }, [groupMembers]);

  // Recenter map bounds
  const recenterMap = () => {
    if (!mapInstanceRef.current) return;
    const allCoords = analysis.points.map(p => [p.lat, p.lon] as L.LatLngTuple);
    if (allCoords.length > 0) {
      mapInstanceRef.current.fitBounds(allCoords, { padding: [36, 36] });
    }
  };

  // Styling helpers based on theme
  const cardBg = isLight ? 'bg-white border-slate-200 text-slate-900 shadow-slate-100' : 'bg-[#0d131a] border-[#1e2a38] text-white shadow-black/40';
  const maxTopSpeedRef = Math.max(analysis.maxSpeedKmh, 40);
  const lowThreshKmh = Math.round(maxTopSpeedRef * 0.55);
  const highThreshKmh = Math.round(maxTopSpeedRef * 0.80);

  return (
    <div className={`rounded-2xl border transition-all overflow-hidden flex flex-col shadow-xl ${cardBg}`}>
      <MapViewerToolbar
        isLight={isLight}
        turnaroundIndex={turnaroundIndex}
        routeMode={routeMode}
        showPitStops={showPitStops}
        pitStopCount={analysis.pitStops.length}
        onChangeRouteMode={setRouteMode}
        onTogglePitStops={() => setShowPitStops(prev => !prev)}
      />

      {/* Map DOM Element with Floating Controls */}
      <div className="relative w-full flex-1 min-h-0 [isolation:isolate]">
        <div
          ref={mapContainerRef}
          id="leaflet-map-canvas"
          className={`w-full h-[280px] sm:h-[360px] md:h-[440px] landscape:h-[220px] sm:landscape:h-[230px] transition-all ${
            isLight ? 'light-leaflet-container' : ''
          }`}
        />

        <MapViewerFloatingControls
          isLight={isLight}
          mapStyle={mapStyle}
          isLayersOpen={isLayersOpen}
          showMilestones={showMilestones}
          showHeatmapLegend={showHeatmapLegend}
          showPointDots={showPointDots}
          routeMode={routeMode}
          lowThreshKmh={lowThreshKmh}
          highThreshKmh={highThreshKmh}
          onToggleLayersOpen={() => setIsLayersOpen(prev => !prev)}
          onSelectMapStyle={style => {
            setMapStyle(style);
            setIsLayersOpen(false);
          }}
          onToggleMilestones={() => setShowMilestones(prev => !prev)}
          onToggleHeatmapLegend={() => setShowHeatmapLegend(prev => !prev)}
          onTogglePointDots={() => setShowPointDots(prev => !prev)}
          onHideHeatmapLegend={() => setShowHeatmapLegend(false)}
          onZoomIn={() => mapInstanceRef.current?.zoomIn()}
          onZoomOut={() => mapInstanceRef.current?.zoomOut()}
          onRecenter={recenterMap}
        />
      </div>

      <MapViewerScrubber
        isLight={isLight}
        isScrubberExpanded={isScrubberExpanded}
        isPlaying={isPlaying}
        playbackSpeed={playbackSpeed}
        isLooping={isLooping}
        followBike={followBike}
        currentIndex={currentIndex}
        currentPoint={currentPoint}
        currentGradient={currentGradient}
        activePoints={activePoints}
        totalDistanceKm={analysis.totalDistanceKm}
        maxSpeedKmh={analysis.maxSpeedKmh}
        pitStopCount={analysis.pitStops.length}
        pitStopNotches={pitStopNotches}
        hoverScrub={hoverScrub}
        elapsedSeconds={elapsedSeconds}
        totalDuration={totalDuration}
        speedProfileData={speedProfileData}
        elevationProfileData={elevationProfileData}
        scrubberBarRef={scrubberBarRef}
        getElapsedTime={getElapsedTime}
        onScrubChange={onScrubChange}
        onTogglePlaying={() => setIsPlaying(prev => !prev)}
        onSetExpanded={setIsScrubberExpanded}
        onSetPlaybackSpeed={setPlaybackSpeed}
        onToggleLooping={() => setIsLooping(prev => !prev)}
        onToggleFollowBike={() => setFollowBike(prev => !prev)}
        onScrubberClick={handleScrubberClick}
        onScrubberMouseMove={handleScrubberMouseMove}
        onScrubberMouseLeave={handleScrubberMouseLeave}
        onScrubberTouch={handleScrubberTouch}
        onScrubberTouchEnd={handleScrubberTouchEnd}
      />
    </div>
  );
};
