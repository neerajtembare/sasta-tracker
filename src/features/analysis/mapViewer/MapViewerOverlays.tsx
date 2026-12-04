import React from 'react';
import { Check, Crosshair, Layers, MapPin, X } from 'lucide-react';
import { triggerHaptic } from '../../../platform/audioChimes';
import { MapRouteMode, MapViewerStyle } from './mapViewerHelpers';

interface MapViewerToolbarProps {
  isLight: boolean;
  turnaroundIndex: number;
  routeMode: MapRouteMode;
  showPitStops: boolean;
  pitStopCount: number;
  onChangeRouteMode: (mode: MapRouteMode) => void;
  onTogglePitStops: () => void;
}

export const MapViewerToolbar: React.FC<MapViewerToolbarProps> = ({
  isLight,
  turnaroundIndex,
  routeMode,
  showPitStops,
  pitStopCount,
  onChangeRouteMode,
  onTogglePitStops,
}) => {
  const headerBg = isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#131b24] border-[#1e2a38]';
  const subText = isLight ? 'text-slate-600' : 'text-[#8f9ca8]';
  const buttonBg = isLight
    ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
    : 'bg-[#1c2633] border-[#2a3a4d] text-[#8f9ca8] hover:text-white';

  return (
    <div className={`px-3 sm:px-4 py-2 border-b flex items-center justify-between gap-2 flex-wrap ${headerBg}`}>
      <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap max-w-full">
        {turnaroundIndex > 0 && (
          <div className={`flex border rounded-lg p-0.5 text-[10px] font-mono ${isLight ? 'bg-slate-100 border-slate-300' : 'bg-[#0d131a] border-[#1e2a38]'}`}>
            <button
              type="button"
              onClick={() => onChangeRouteMode('all')}
              className={`px-2 py-1 rounded cursor-pointer transition-colors ${routeMode === 'all' ? 'bg-sky-500 text-slate-950 font-bold shadow-xs' : subText}`}
              title="Full ride with speed gradient"
            >
              <span className="hidden sm:inline">Speed Heatmap</span>
              <span className="sm:hidden">Heatmap</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeRouteMode('split')}
              className={`px-2 py-1 rounded cursor-pointer transition-colors ${routeMode === 'split' ? 'bg-sky-500 text-slate-950 font-bold shadow-xs' : subText}`}
              title="Distinguish Outbound (Cyan) vs Return (Rose) legs side-by-side"
            >
              <span className="hidden sm:inline">Split Out / Back</span>
              <span className="sm:hidden">Split</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeRouteMode('outbound')}
              className={`px-2 py-1 rounded cursor-pointer transition-colors hidden sm:inline-block ${routeMode === 'outbound' ? 'bg-sky-500 text-slate-950 font-bold shadow-xs' : subText}`}
              title="Only view outbound leg"
            >
              Outbound
            </button>
            <button
              type="button"
              onClick={() => onChangeRouteMode('return')}
              className={`px-2 py-1 rounded cursor-pointer transition-colors hidden sm:inline-block ${routeMode === 'return' ? 'bg-sky-500 text-slate-950 font-bold shadow-xs' : subText}`}
              title="Only view return leg"
            >
              Return
            </button>
          </div>
        )}

        <button
          type="button"
          id="btn-toggle-pit-stops"
          onClick={onTogglePitStops}
          className={`px-2 sm:px-2.5 py-1 text-[11px] font-mono rounded-lg border transition-colors cursor-pointer flex items-center gap-1 ${showPitStops ? 'bg-amber-500 text-slate-950 font-bold border-amber-400' : buttonBg}`}
          title="Toggle stationary pit stop pins on the map"
          aria-label="Toggle pit stops"
        >
          <MapPin className="w-3 h-3" />
          <span>Stops ({pitStopCount})</span>
        </button>
      </div>
    </div>
  );
};

interface MapViewerFloatingControlsProps {
  isLight: boolean;
  mapStyle: MapViewerStyle;
  isLayersOpen: boolean;
  showMilestones: boolean;
  showHeatmapLegend: boolean;
  showPointDots: boolean;
  routeMode: MapRouteMode;
  lowThreshKmh: number;
  highThreshKmh: number;
  onToggleLayersOpen: () => void;
  onSelectMapStyle: (style: MapViewerStyle) => void;
  onToggleMilestones: () => void;
  onToggleHeatmapLegend: () => void;
  onTogglePointDots: () => void;
  onHideHeatmapLegend: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onRecenter: () => void;
}

const STYLE_OPTIONS: Array<{ id: MapViewerStyle; label: string }> = [
  { id: 'osm', label: 'Street' },
  { id: 'satellite', label: 'Satellite' },
  { id: 'dark', label: 'Dark' },
  { id: 'sunlight', label: 'Sunlight' },
];

export const MapViewerFloatingControls: React.FC<MapViewerFloatingControlsProps> = ({
  isLight,
  mapStyle,
  isLayersOpen,
  showMilestones,
  showHeatmapLegend,
  showPointDots,
  routeMode,
  lowThreshKmh,
  highThreshKmh,
  onToggleLayersOpen,
  onSelectMapStyle,
  onToggleMilestones,
  onToggleHeatmapLegend,
  onTogglePointDots,
  onHideHeatmapLegend,
  onZoomIn,
  onZoomOut,
  onRecenter,
}) => (
  <>
    {/* Floating Map Layer FAB */}
    <div className="absolute top-3 right-3 z-[400]">
      <button
        type="button"
        onClick={onToggleLayersOpen}
        title="Switch Map Style (Street / Satellite / Dark)"
        aria-label="Switch map tile style"
        className={`w-9 h-9 rounded-full border shadow-xl flex items-center justify-center transition-all cursor-pointer active:scale-95 ${isLight
          ? 'bg-white/95 hover:bg-slate-50 text-sky-700 border-slate-300'
          : 'bg-slate-900/90 hover:bg-slate-800 text-cyan-400 border-slate-700/80'
          }`}
      >
        <Layers className="w-4 h-4" />
      </button>

      {isLayersOpen && (
        <div className={`absolute right-0 top-11 border rounded-xl p-1.5 shadow-2xl flex flex-col gap-1 w-40 backdrop-blur-md animate-in fade-in zoom-in-95 duration-150 ${isLight ? 'bg-white/95 border-slate-300' : 'bg-slate-900/95 border-slate-700'
          }`}>
          {STYLE_OPTIONS.map(opt => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onSelectMapStyle(opt.id)}
              className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-mono font-bold transition-all cursor-pointer ${mapStyle === opt.id
                ? 'bg-sky-500 text-slate-950'
                : isLight ? 'text-slate-700 hover:bg-slate-100' : 'text-slate-300 hover:bg-slate-800'
                }`}
            >
              <span>{opt.label}</span>
              {mapStyle === opt.id && <Check className="w-3.5 h-3.5" />}
            </button>
          ))}

          <div className={`my-0.5 border-t ${isLight ? 'border-slate-200' : 'border-slate-800'}`} />

          <button
            type="button"
            id="btn-toggle-milestones"
            onClick={onToggleMilestones}
            className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-mono font-bold transition-all cursor-pointer ${showMilestones
              ? isLight ? 'bg-sky-50 text-sky-700' : 'bg-sky-500/20 text-sky-300'
              : isLight ? 'text-slate-700 hover:bg-slate-100' : 'text-slate-300 hover:bg-slate-800'
              }`}
          >
            <span>Km Markers</span>
            {showMilestones && <Check className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            id="btn-toggle-heatmap-legend"
            onClick={onToggleHeatmapLegend}
            className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-mono font-bold transition-all cursor-pointer ${showHeatmapLegend
              ? isLight ? 'bg-emerald-50 text-emerald-700' : 'bg-emerald-500/20 text-emerald-300'
              : isLight ? 'text-slate-700 hover:bg-slate-100' : 'text-slate-300 hover:bg-slate-800'
              }`}
          >
            <span>Speed Legend</span>
            {showHeatmapLegend && <Check className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            id="btn-toggle-track-dots"
            onClick={onTogglePointDots}
            className={`flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-mono font-bold transition-all cursor-pointer ${showPointDots
              ? isLight ? 'bg-amber-50 text-amber-800' : 'bg-amber-500/20 text-amber-300'
              : isLight ? 'text-slate-700 hover:bg-slate-100' : 'text-slate-300 hover:bg-slate-800'
              }`}
          >
            <span>Track Dots</span>
            {showPointDots && <Check className="w-3.5 h-3.5" />}
          </button>
        </div>
      )}
    </div>

    {/* Floating Zoom (desktop) & Recenter Controls on Bottom Right */}
    <div className="absolute bottom-4 right-3 z-[400] flex flex-col gap-1.5">
      <button
        type="button"
        onClick={() => {
          triggerHaptic(15);
          onZoomIn();
        }}
        title="Zoom In"
        aria-label="Zoom in map"
        className={`hidden md:flex w-9 h-9 rounded-xl border shadow-xl items-center justify-center font-black text-lg cursor-pointer active:scale-95 transition-all ${isLight ? 'bg-white/95 hover:bg-slate-50 text-sky-700 border-slate-300' : 'bg-slate-900/90 hover:bg-slate-800 text-sky-400 border-slate-700/80'
          }`}
      >
        +
      </button>
      <button
        type="button"
        onClick={() => {
          triggerHaptic(15);
          onZoomOut();
        }}
        title="Zoom Out"
        aria-label="Zoom out map"
        className={`hidden md:flex w-9 h-9 rounded-xl border shadow-xl items-center justify-center font-black text-lg cursor-pointer active:scale-95 transition-all ${isLight ? 'bg-white/95 hover:bg-slate-50 text-sky-700 border-slate-300' : 'bg-slate-900/90 hover:bg-slate-800 text-sky-400 border-slate-700/80'
          }`}
      >
        −
      </button>
      <button
        type="button"
        onClick={() => {
          triggerHaptic(20);
          onRecenter();
        }}
        title="Recenter track"
        aria-label="Recenter route on map"
        className={`w-9 h-9 rounded-xl border shadow-xl flex items-center justify-center transition-all cursor-pointer active:scale-95 ${isLight ? 'bg-white/95 hover:bg-slate-50 text-sky-700 border-slate-300' : 'bg-slate-900/90 hover:bg-slate-800 text-sky-400 border-slate-700/80'
          }`}
      >
        <Crosshair className="w-4 h-4" />
      </button>
    </div>

    {/* Floating Speed Heatmap Legend */}
    {showHeatmapLegend && routeMode === 'all' && (
      <div className={`absolute top-3 left-3 z-[400] max-w-[calc(100%-3.75rem)] flex-wrap backdrop-blur-md border rounded-lg px-2 py-1 shadow-xl flex items-center gap-x-2 gap-y-1 text-[10px] font-mono select-none ${isLight ? 'bg-white/95 border-slate-300 text-slate-700' : 'bg-slate-900/90 border-slate-700/80 text-slate-300'
        }`}>
        <span className="font-bold hidden sm:inline">Speed:</span>
        <div className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500 inline-block shadow-xs" />
          <span className="telemetry-num">&le; {lowThreshKmh} km/h</span>
        </div>
        <div className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-sm bg-amber-400 inline-block shadow-xs" />
          <span className="telemetry-num">{lowThreshKmh}–{highThreshKmh} km/h</span>
        </div>
        <div className="flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-sm bg-rose-500 inline-block shadow-xs" />
          <span className="telemetry-num">&gt; {highThreshKmh} km/h</span>
        </div>
        <button
          type="button"
          onClick={onHideHeatmapLegend}
          aria-label="Hide speed heatmap legend"
          className={`ml-0.5 cursor-pointer ${isLight ? 'text-slate-600 hover:text-slate-900' : 'text-slate-400 hover:text-white'}`}
          title="Hide legend"
        >
          <X className="w-3 h-3" />
        </button>
      </div>
    )}
  </>
);
