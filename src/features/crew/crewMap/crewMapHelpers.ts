import { triggerHaptic } from '../../../platform/audioChimes';
import { openGoogleMapsNavigation } from '../../../platform/navigation';
import { GroupMemberInfo } from '../useGroupRide';

export type MapLayerType = 'dark' | 'streets' | 'satellite' | 'sunlight';

export interface TrailingStats {
  distMeters: number;
  targetBearing: number;
  relativeAngle: number;
  direction: { arrow: string; label: string };
  speedKmh: number | undefined;
  isStopped: boolean;
}

export interface ConvoySpreadSummary {
  totalRiders: number;
  maxDist: number;
  farthestMember: GroupMemberInfo;
  state: 'tight' | 'stretched' | 'separated';
}

export function formatCrewSpeed(kmh: number): string {
  return `${Math.round(kmh)} km/h`;
}

export function formatCrewMeters(meters?: number): string {
  if (meters === undefined || meters === null) return '...';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

/**
 * Builds a DOM popup card with a safe native click listener so Leaflet popups never use inline onclick HTML strings.
 */
export function createNavPopupElement(opts: {
  title: string;
  titleFontSize: string;
  subtitle: string;
  subtitleColor: string;
  subtitleFontSize: string;
  buttonLabel: string;
  buttonBg: string;
  buttonFontSize: string;
  buttonPadding: string;
  lat: number;
  lon: number;
}): HTMLDivElement {
  const container = document.createElement('div');
  container.style.cssText = 'font-family:var(--font-chivo),sans-serif; text-align:center; padding:4px; min-width:140px;';

  const titleEl = document.createElement('div');
  titleEl.style.cssText = `font-weight:900; font-size:${opts.titleFontSize}; color:#fff; margin-bottom:2px;`;
  titleEl.textContent = opts.title;

  const subEl = document.createElement('div');
  subEl.style.cssText = `font-size:${opts.subtitleFontSize}; color:${opts.subtitleColor}; margin-bottom:6px;`;
  subEl.textContent = opts.subtitle;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.style.cssText = `width:100%; background:${opts.buttonBg}; color:#080c10; font-weight:900; font-size:${opts.buttonFontSize}; padding:${opts.buttonPadding}; border-radius:6px; border:none; cursor:pointer;`;
  btn.textContent = opts.buttonLabel;
  btn.addEventListener('click', e => {
    e.stopPropagation();
    triggerHaptic(30);
    openGoogleMapsNavigation(opts.lat, opts.lon);
  });

  container.append(titleEl, subEl, btn);
  return container;
}

export function getDirectionArrow(angle: number): { arrow: string; label: string } {
  if (angle >= 337.5 || angle < 22.5) return { arrow: '↑', label: 'AHEAD' };
  if (angle >= 22.5 && angle < 67.5) return { arrow: '↗', label: 'HALF-RIGHT' };
  if (angle >= 67.5 && angle < 112.5) return { arrow: '→', label: 'RIGHT' };
  if (angle >= 112.5 && angle < 157.5) return { arrow: '↘', label: 'BEHIND-RIGHT' };
  if (angle >= 157.5 && angle < 202.5) return { arrow: '↓', label: 'BEHIND' };
  if (angle >= 202.5 && angle < 247.5) return { arrow: '↙', label: 'BEHIND-LEFT' };
  if (angle >= 247.5 && angle < 292.5) return { arrow: '←', label: 'LEFT' };
  return { arrow: '↖', label: 'HALF-LEFT' };
}

/**
 * Counter-rotates upright badges inside a rotated map container while preserving X centering.
 */
export function applyUprightCounterRotation(root: ParentNode | null, counterRotationDeg: number): void {
  if (!root) return;
  const elements = root.querySelectorAll<HTMLElement>('.upright-counter-rotate');
  elements.forEach(el => {
    if (el.dataset.translateX === 'center' || el.style.transform.includes('translateX(-50%)')) {
      el.dataset.translateX = 'center';
      el.style.transform = `translateX(-50%) rotate(${counterRotationDeg}deg)`;
    } else {
      el.style.transform = `rotate(${counterRotationDeg}deg)`;
    }
  });
}
