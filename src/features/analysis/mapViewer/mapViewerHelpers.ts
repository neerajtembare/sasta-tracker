import { PitStop, TrackPoint } from '../../../shared/types';

export const PIN_BADGE_SVG = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>`;
export const TURNAROUND_SVG = `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11"/></svg>`;
export const FLAG_SVG = `<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/></svg>`;

export function getCategoryBadgeSpec(cat: string): { label: string; color: string; svg: string } {
  switch (cat) {
    case 'chai':
      return {
        label: 'Tea Break',
        color: '#f59e0b',
        svg: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4Z"/><line x1="6" x2="6" y1="2" y2="4"/><line x1="10" x2="10" y1="2" y2="4"/><line x1="14" x2="14" y1="2" y2="4"/></svg>`,
      };
    case 'fuel':
      return {
        label: 'Fuel',
        color: '#10b981',
        svg: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><line x1="3" x2="15" y1="22" y2="22"/><line x1="4" x2="14" y1="9" y2="9"/><path d="M14 22V4a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v18"/><path d="M14 13h2a2 2 0 0 1 2 2v2a2 2 0 0 0 2 2a2 2 0 0 0 2-2V9.83a2 2 0 0 0-.59-1.42L18 5"/></svg>`,
      };
    case 'dhaba':
      return {
        label: 'Food Stop',
        color: '#fb923c',
        svg: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2v0a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/></svg>`,
      };
    case 'scenic':
      return {
        label: 'Scenic',
        color: '#38bdf8',
        svg: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/></svg>`,
      };
    case 'mechanic':
      return {
        label: 'Service',
        color: '#a78bfa',
        svg: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>`,
      };
    case 'rest':
      return {
        label: 'Rest',
        color: '#f43f5e',
        svg: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9 9h6v6H9z"/></svg>`,
      };
    case 'traffic':
      return {
        label: 'Traffic',
        color: '#facc15',
        svg: `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect width="10" height="18" x="7" y="3" rx="2"/><circle cx="12" cy="8" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="16" r="1.5"/></svg>`,
      };
    default:
      return {
        label: 'Stop',
        color: '#f59e0b',
        svg: PIN_BADGE_SVG,
      };
  }
}

export function getSpeedColor(speedKmh: number, maxSpeedKmh: number): string {
  if (speedKmh < 2.0) return '#64748b'; // Slate: Stationary
  const top = Math.max(maxSpeedKmh, 40);
  const ratio = Math.min(1, Math.max(0, speedKmh / top));
  if (ratio < 0.25) return '#0284c7'; // Deep Sky
  if (ratio < 0.55) return '#10b981'; // Emerald
  if (ratio < 0.80) return '#f59e0b'; // Amber
  return '#f43f5e'; // Coral Rose
}

export function formatTrackClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  if (h > 0) {
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
  }
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export type MapViewerStyle = 'osm' | 'satellite' | 'dark' | 'sunlight';
export type MapRouteMode = 'all' | 'split' | 'outbound' | 'return';

export interface HoverScrubState {
  pct: number;
  pt: TrackPoint;
  idx: number;
  x: number;
}

export interface SpeedProfileData {
  minSpeed: number;
  maxSpeed: number;
  avgSpeed: number;
  speedUnit: string;
  pointsStr: string;
  areaPath: string;
}

export interface ElevationProfileData {
  minEle: number;
  maxEle: number;
  elevGain: number;
  elevUnit: string;
  pointsStr: string;
  areaPath: string;
}

export type PitStopNotch = PitStop & { pct: number };
