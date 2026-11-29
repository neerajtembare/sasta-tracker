import React from 'react';
import {
  ArrowDownRight,
  ChevronDown,
  ChevronUp,
  Coffee,
  Crosshair,
  FastForward,
  Gauge,
  MapPin,
  Mountain,
  Pause,
  Play,
  Repeat,
  Rewind,
  RotateCcw,
  TrendingUp,
  Zap,
} from 'lucide-react';
import { TrackPoint } from '../../../shared/types';
import {
  ElevationProfileData,
  formatTrackClock,
  getSpeedColor,
  HoverScrubState,
  PitStopNotch,
  SpeedProfileData,
} from './mapViewerHelpers';

interface MapViewerScrubberProps {
  isLight: boolean;
  isScrubberExpanded: boolean;
  isPlaying: boolean;
  playbackSpeed: number;
  isLooping: boolean;
  followBike: boolean;
  currentIndex: number;
  currentPoint: TrackPoint;
  currentGradient: number;
  activePoints: TrackPoint[];
  totalDistanceKm: number;
  maxSpeedKmh: number;
  pitStopCount: number;
  pitStopNotches: PitStopNotch[];
  hoverScrub: HoverScrubState | null;
  elapsedSeconds: number;
  totalDuration: number;
  speedProfileData: SpeedProfileData | null;
  elevationProfileData: ElevationProfileData | null;
  scrubberBarRef: React.RefObject<HTMLDivElement | null>;
  getElapsedTime: (index: number) => number;
  onScrubChange: (index: number | null) => void;
  onTogglePlaying: () => void;
  onSetExpanded: (expanded: boolean) => void;
  onSetPlaybackSpeed: (speed: number) => void;
  onToggleLooping: () => void;
  onToggleFollowBike: () => void;
  onScrubberClick: (e: React.MouseEvent<HTMLDivElement>) => void;
  onScrubberMouseMove: (e: React.MouseEvent<HTMLDivElement>) => void;
  onScrubberMouseLeave: () => void;
  onScrubberTouch: (e: React.TouchEvent<HTMLDivElement>) => void;
  onScrubberTouchEnd: () => void;
}

export const MapViewerScrubber: React.FC<MapViewerScrubberProps> = ({
  isLight,
  isScrubberExpanded,
  isPlaying,
  playbackSpeed,
  isLooping,
  followBike,
  currentIndex,
  currentPoint,
  currentGradient,
  activePoints,
  totalDistanceKm,
  maxSpeedKmh,
  pitStopCount,
  pitStopNotches,
  hoverScrub,
  elapsedSeconds,
  totalDuration,
  speedProfileData,
  elevationProfileData,
  scrubberBarRef,
  getElapsedTime,
  onScrubChange,
  onTogglePlaying,
  onSetExpanded,
  onSetPlaybackSpeed,
  onToggleLooping,
  onToggleFollowBike,
  onScrubberClick,
  onScrubberMouseMove,
  onScrubberMouseLeave,
  onScrubberTouch,
  onScrubberTouchEnd,
}) => {
  const scrubBarBg = isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#131b24] border-[#1e2a38]';
  const subText = isLight ? 'text-slate-600' : 'text-[#8f9ca8]';
  const buttonBg = isLight
    ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
    : 'bg-[#1c2633] border-[#2a3a4d] text-[#8f9ca8] hover:text-white';
  const progressPct = (currentIndex / Math.max(1, activePoints.length - 1)) * 100;

  const scrubInteractionProps = {
    onClick: onScrubberClick,
    onMouseMove: onScrubberMouseMove,
    onMouseLeave: onScrubberMouseLeave,
    onTouchStart: onScrubberTouch,
    onTouchMove: onScrubberTouch,
    onTouchEnd: onScrubberTouchEnd,
  };

  const gradientTextClass =
    currentGradient > 2
      ? isLight ? 'text-emerald-700 font-bold' : 'text-emerald-400 font-bold'
      : currentGradient < -2
        ? isLight ? 'text-amber-700 font-bold' : 'text-amber-400 font-bold'
        : subText;

  return (
    <div className={`p-3 sm:p-4 border-t space-y-2.5 transition-all ${scrubBarBg}`}>
      {!isScrubberExpanded ? (
        <div className="flex items-center justify-between gap-2 sm:gap-3">
          <button
            type="button"
            id="btn-scrubber-play-compact"
            onClick={onTogglePlaying}
            aria-label={isPlaying ? 'Pause ride simulation' : 'Play ride simulation'}
            className={`p-2 rounded-xl font-bold text-xs flex items-center justify-center transition-all shadow-md cursor-pointer shrink-0 ${isPlaying
              ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
              : 'bg-sky-500 hover:bg-sky-400 text-slate-950'
              }`}
            title={isPlaying ? 'Pause simulation (Space)' : 'Play simulation (Space)'}
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
          </button>

          <div
            ref={scrubberBarRef}
            id="scrubber-bar-track-compact"
            {...scrubInteractionProps}
            className={`relative flex-1 h-3 rounded-full cursor-pointer overflow-hidden border shadow-inner group touch-none select-none ${isLight ? 'bg-slate-200 border-slate-300' : 'bg-slate-900 border-slate-700/60'
              }`}
            title="Click or drag to scrub route"
          >
            <div
              className="h-full bg-gradient-to-r from-sky-500 to-cyan-400 rounded-full transition-all"
              style={{ width: `${progressPct}%` }}
            />

            {pitStopNotches.map(pit => (
              <div
                key={pit.id}
                className="absolute top-0 bottom-0 w-1 bg-amber-400 pointer-events-none z-10"
                style={{ left: `${pit.pct}%` }}
              />
            ))}

            <div
              className="absolute top-1/2 -translate-y-1/2 w-3.5 h-3.5 bg-white rounded-full border-2 border-sky-400 shadow-[0_0_8px_#38bdf8] pointer-events-none -ml-1.5 transition-all"
              style={{ left: `${progressPct}%` }}
            />
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 font-mono text-xs telemetry-num">
            <span className={`font-black ${isLight ? 'text-sky-700' : 'text-sky-400'}`}>
              {Math.round(currentPoint.speedKmh)} <span className="text-[10px] font-normal">km/h</span>
            </span>
            <span className={`text-[11px] ${subText} hidden sm:inline`}>•</span>
            <span className={`text-[11px] hidden sm:inline-flex items-center gap-1 ${gradientTextClass}`}>
              <Mountain className="w-3 h-3" />
              <span>{currentGradient > 0 ? `+${currentGradient.toFixed(1)}%` : `${currentGradient.toFixed(1)}%`}</span>
            </span>
            <span className={`text-[11px] ${subText} hidden sm:inline`}>•</span>
            <span className={`text-[11px] ${subText} hidden sm:inline`}>
              {currentPoint.distanceFromStartKm.toFixed(1)} km
            </span>
          </div>

          <button
            type="button"
            id="btn-scrubber-expand"
            onClick={() => onSetExpanded(true)}
            aria-label="Expand full playback controls"
            className={`px-2.5 py-1.5 rounded-lg border transition-colors cursor-pointer flex items-center gap-1 text-[11px] font-mono shrink-0 ${buttonBg}`}
            title="Expand full playback controls"
          >
            <ChevronUp className={`w-3.5 h-3.5 ${isLight ? 'text-sky-700' : 'text-sky-400'}`} />
            <span className="hidden sm:inline font-bold">Full Controls</span>
          </button>
        </div>
      ) : (
        <div className="space-y-2.5 animate-in fade-in duration-150">
          {/* Floating Scrubber Mini-HUD for Mobile Thumb Scrubbing */}
          <div className={`flex items-center justify-between text-[11px] sm:text-xs font-mono px-2.5 py-1.5 rounded-lg border transition-colors telemetry-num ${isLight
            ? 'bg-sky-50 border-sky-200 text-sky-900 shadow-sm'
            : 'bg-sky-500/10 border-sky-500/20 text-sky-300'
            }`}>
            <div className="flex items-center gap-2 font-bold truncate">
              <span className={`inline-flex items-center gap-1 ${isLight ? 'text-sky-700' : 'text-sky-400'}`}>
                <Zap className="w-3 h-3" />
                {currentPoint.speedKmh.toFixed(1)} km/h
              </span>
              <span className="opacity-30">|</span>
              <span className="inline-flex items-center gap-1">
                <Mountain className="w-3 h-3" />
                {currentPoint.ele !== null ? `${Math.round(currentPoint.ele)}m` : '—'}
              </span>
              <span className="opacity-30">|</span>
              <span className={gradientTextClass}>
                {currentGradient > 0 ? `+${currentGradient.toFixed(1)}%` : `${currentGradient.toFixed(1)}%`}
              </span>
            </div>
            <div className="flex items-center gap-2 font-bold shrink-0">
              <span className={`inline-flex items-center gap-1 ${isLight ? 'text-amber-700' : 'text-amber-400'}`}>
                <Gauge className="w-3 h-3" />
                {currentPoint.estimatedLeanAngle ? `${Math.round(currentPoint.estimatedLeanAngle)}° lean` : '0°'}
              </span>
              <span className="opacity-30">|</span>
              <span className={`inline-flex items-center gap-1 ${isLight ? 'text-slate-700' : 'text-slate-300'}`}>
                <MapPin className="w-3 h-3" />
                {currentPoint.distanceFromStartKm.toFixed(1)} km
              </span>
              <button
                type="button"
                id="btn-scrubber-hud-collapse"
                onClick={() => onSetExpanded(false)}
                aria-label="Collapse playback bar"
                className={`ml-1 p-1 rounded cursor-pointer transition-colors ${isLight ? 'hover:bg-sky-200/70 text-slate-600 hover:text-slate-900' : 'hover:bg-slate-700/30 text-slate-400 hover:text-white'
                  }`}
                title="Collapse scrubber bar"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Speed Scrubber Container with Hover Tooltip */}
          <div className="space-y-1 relative">
            {hoverScrub && (
              <div
                className={`absolute -top-11 z-40 -translate-x-1/2 pointer-events-none px-2.5 py-1 rounded-lg border shadow-2xl font-mono text-[10px] whitespace-nowrap flex items-center gap-2 telemetry-num ${isLight ? 'bg-white text-slate-900 border-sky-400' : 'bg-[#0f172a] text-white border-sky-400/60'
                  }`}
                style={{ left: `${hoverScrub.pct}%` }}
              >
                <div className="flex items-center gap-1 font-bold">
                  <div
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ background: getSpeedColor(hoverScrub.pt.speedKmh, maxSpeedKmh) }}
                  />
                  <span className={isLight ? 'text-sky-700' : 'text-sky-400'}>{hoverScrub.pt.speedKmh.toFixed(1)} km/h</span>
                </div>
                <span className={subText}>|</span>
                <span>{hoverScrub.pt.distanceFromStartKm.toFixed(1)} km</span>
                <span className={subText}>|</span>
                <span>{formatTrackClock(getElapsedTime(hoverScrub.idx))}</span>
              </div>
            )}

            <div
              ref={scrubberBarRef}
              id="scrubber-bar-track-expanded"
              {...scrubInteractionProps}
              className={`relative w-full h-3.5 rounded-lg cursor-pointer overflow-hidden border shadow-inner group touch-none select-none ${isLight ? 'bg-slate-200 border-slate-300' : 'bg-slate-900 border-slate-700/80'
                }`}
              title="Click or drag to scrub route"
            >
              <div
                className="h-full bg-gradient-to-r from-sky-500 to-cyan-400 rounded-lg transition-all"
                style={{ width: `${progressPct}%` }}
              />

              {pitStopNotches.map(pit => (
                <div
                  key={pit.id}
                  onClick={e => {
                    e.stopPropagation();
                    const globalIdx = activePoints.findIndex(p => Math.abs(p.distanceFromStartKm - pit.distanceKm) < 0.2);
                    if (globalIdx >= 0) onScrubChange(globalIdx);
                  }}
                  title={`Stop: ${pit.name} at ${pit.distanceKm.toFixed(1)} km`}
                  className="absolute top-0 bottom-0 w-1.5 bg-amber-400 border-x border-black/80 hover:w-2.5 hover:bg-amber-300 transition-all z-20 cursor-pointer"
                  style={{ left: `${pit.pct}%` }}
                />
              ))}

              <div
                className="absolute top-1/2 -translate-y-1/2 w-4 h-4 bg-white rounded-full border-2 border-sky-400 shadow-[0_0_12px_#38bdf8] pointer-events-none -ml-2 transition-all z-30 flex items-center justify-center"
                style={{ left: `${progressPct}%` }}
              >
                <div className="w-1.5 h-1.5 rounded-full bg-sky-500" />
              </div>
            </div>

            <div className="flex items-center justify-between text-[10px] sm:text-[11px] font-mono gap-1 telemetry-num">
              <div className="flex items-center gap-1.5 shrink-0">
                <span className={`font-bold ${isLight ? 'text-sky-700' : 'text-sky-400'}`}>{formatTrackClock(elapsedSeconds)}</span>
                <span className={subText}>/</span>
                <span className={subText}>{formatTrackClock(totalDuration)}</span>
              </div>

              {pitStopCount > 0 && (
                <div className={`hidden md:flex items-center gap-1 text-[10px] font-mono ${isLight ? 'text-amber-700' : 'text-amber-400/90'}`}>
                  <Coffee className="w-3 h-3" />
                  <span>{pitStopCount} chapter stops marked on track</span>
                </div>
              )}

              <div className="flex items-center gap-1.5 sm:gap-3 truncate text-right">
                <span className="truncate">
                  {currentPoint.distanceFromStartKm.toFixed(1)} km / {totalDistanceKm.toFixed(1)} km
                </span>
                <span className={`shrink-0 ${subText}`}>
                  ({Math.round(progressPct)}%)
                </span>
              </div>
            </div>

            {/* DUAL TELEMETRY PROFILES: SPEED GRAPH + ELEVATION GRAPH */}
            <div className="space-y-2 pt-2 pb-1">
              {speedProfileData && (
                <div>
                  <div className={`flex items-center justify-between text-[10px] font-mono pb-0.5 px-1 telemetry-num ${subText}`}>
                    <span className="flex items-center gap-1">
                      <Zap className="w-3 h-3" />
                      <span>Min:</span>
                      <strong className={isLight ? 'text-emerald-700' : 'text-emerald-400'}>{speedProfileData.minSpeed} {speedProfileData.speedUnit}</strong>
                    </span>
                    <span className={`text-[10px] font-bold tracking-wider uppercase flex items-center gap-1 ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>
                      Speed Profile <span className={`${subText} font-normal hidden sm:inline`}>(Avg: {speedProfileData.avgSpeed} {speedProfileData.speedUnit})</span>
                    </span>
                    <span className="flex items-center gap-1">
                      <TrendingUp className="w-3 h-3" />
                      <span>Peak:</span>
                      <strong className={isLight ? 'text-emerald-700' : 'text-emerald-400'}>{speedProfileData.maxSpeed} {speedProfileData.speedUnit}</strong>
                    </span>
                  </div>
                  <div
                    id="speed-profile-interactive-strip"
                    className={`relative w-full h-11 rounded-lg border overflow-hidden cursor-pointer group shadow-inner touch-none select-none ${isLight ? 'bg-slate-100 border-slate-300' : 'bg-slate-950/80 border-slate-800'
                      }`}
                    {...scrubInteractionProps}
                    title="Click or drag to scrub speed profile"
                  >
                    <svg viewBox="0 0 100 44" preserveAspectRatio="none" className="w-full h-full">
                      <defs>
                        <linearGradient id="speedProfileGradient" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={isLight ? '#059669' : '#10b981'} stopOpacity="0.4" />
                          <stop offset="100%" stopColor={isLight ? '#059669' : '#10b981'} stopOpacity="0.04" />
                        </linearGradient>
                      </defs>
                      <polygon points={speedProfileData.areaPath} fill="url(#speedProfileGradient)" />
                      <polyline
                        points={speedProfileData.pointsStr}
                        fill="none"
                        stroke={isLight ? '#059669' : '#10b981'}
                        strokeWidth="1.5"
                        vectorEffect="non-scaling-stroke"
                      />
                    </svg>
                    <div
                      className="absolute inset-y-0 w-0.5 bg-amber-500 shadow-[0_0_8px_#f59e0b] pointer-events-none transition-all z-10"
                      style={{ left: `${progressPct}%` }}
                    />
                  </div>
                </div>
              )}

              {elevationProfileData && (
                <div>
                  <div className={`flex items-center justify-between text-[10px] font-mono pb-0.5 px-1 telemetry-num ${subText}`}>
                    <span className="flex items-center gap-1">
                      <ArrowDownRight className="w-3 h-3" />
                      <span>Min:</span>
                      <strong className={isLight ? 'text-sky-700' : 'text-sky-300'}>{elevationProfileData.minEle}{elevationProfileData.elevUnit}</strong>
                    </span>
                    <span className={`text-[10px] font-bold tracking-wider uppercase flex items-center gap-1 ${isLight ? 'text-sky-700' : 'text-sky-400'}`}>
                      Elevation Profile <span className={`${subText} font-normal hidden sm:inline`}>(+{elevationProfileData.elevGain}{elevationProfileData.elevUnit} Gain)</span>
                    </span>
                    <span className="flex items-center gap-1">
                      <Mountain className="w-3 h-3" />
                      <span>Max:</span>
                      <strong className={isLight ? 'text-sky-700' : 'text-sky-300'}>{elevationProfileData.maxEle}{elevationProfileData.elevUnit}</strong>
                    </span>
                  </div>
                  <div
                    id="elevation-profile-interactive-strip"
                    className={`relative w-full h-11 rounded-lg border overflow-hidden cursor-pointer group shadow-inner touch-none select-none ${isLight ? 'bg-slate-100 border-slate-300' : 'bg-slate-950/80 border-slate-800'
                      }`}
                    {...scrubInteractionProps}
                    title="Click or drag to scrub elevation profile"
                  >
                    <svg viewBox="0 0 100 44" preserveAspectRatio="none" className="w-full h-full">
                      <defs>
                        <linearGradient id="eleProfileGradient" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={isLight ? '#0284c7' : '#38bdf8'} stopOpacity="0.4" />
                          <stop offset="100%" stopColor={isLight ? '#0284c7' : '#38bdf8'} stopOpacity="0.04" />
                        </linearGradient>
                      </defs>
                      <polygon points={elevationProfileData.areaPath} fill="url(#eleProfileGradient)" />
                      <polyline
                        points={elevationProfileData.pointsStr}
                        fill="none"
                        stroke={isLight ? '#0284c7' : '#38bdf8'}
                        strokeWidth="1.5"
                        vectorEffect="non-scaling-stroke"
                      />
                    </svg>
                    <div
                      className="absolute inset-y-0 w-0.5 bg-amber-500 shadow-[0_0_8px_#f59e0b] pointer-events-none transition-all z-10"
                      style={{ left: `${progressPct}%` }}
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Playback Controls and Telemetry Snapshot */}
          <div className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-1.5 border-t ${isLight ? 'border-slate-200' : 'border-slate-800'}`}>
            <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
              <button
                type="button"
                id="btn-scrubber-reset"
                onClick={() => onScrubChange(0)}
                title="Reset to Start (Home)"
                aria-label="Reset playback to start"
                className={`p-2 rounded-lg border transition-colors cursor-pointer ${buttonBg}`}
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                id="btn-scrubber-rewind"
                onClick={() => onScrubChange(Math.max(0, currentIndex - 20))}
                title="Step Back 20 fixes (Shift+Left)"
                aria-label="Rewind 20 track points"
                className={`p-2 rounded-lg border transition-colors cursor-pointer ${buttonBg}`}
              >
                <Rewind className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                id="btn-scrubber-play-expanded"
                onClick={onTogglePlaying}
                title={isPlaying ? 'Pause Simulation (Space)' : 'Play Simulation (Space)'}
                aria-label={isPlaying ? 'Pause simulation' : 'Play simulation'}
                className={`px-3.5 py-1.5 rounded-lg font-bold text-xs flex items-center gap-1.5 transition-all shadow-md cursor-pointer ${isPlaying
                  ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                  : 'bg-sky-500 hover:bg-sky-400 text-slate-950'
                  }`}
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5 fill-current" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                <span>{isPlaying ? 'Pause' : 'Play'}</span>
              </button>

              <button
                type="button"
                id="btn-scrubber-ffwd"
                onClick={() => onScrubChange(Math.min(activePoints.length - 1, currentIndex + 20))}
                title="Step Forward 20 fixes (Shift+Right)"
                aria-label="Fast-forward 20 track points"
                className={`p-2 rounded-lg border transition-colors cursor-pointer ${buttonBg}`}
              >
                <FastForward className="w-3.5 h-3.5" />
              </button>

              <div className={`flex border rounded-lg p-0.5 text-[10px] font-mono ${isLight ? 'bg-slate-100 border-slate-300' : 'bg-[#0d131a] border-[#1e2a38]'}`}>
                {[1, 2, 5, 10].map(spd => (
                  <button
                    type="button"
                    key={spd}
                    id={`btn-scrubber-speed-${spd}`}
                    onClick={() => onSetPlaybackSpeed(spd)}
                    className={`px-1.5 py-0.5 rounded cursor-pointer ${playbackSpeed === spd ? 'bg-sky-500 text-slate-950 font-bold' : subText}`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>

              <button
                type="button"
                id="btn-scrubber-loop"
                onClick={onToggleLooping}
                title="Loop playback continuously"
                aria-label="Toggle loop playback"
                aria-pressed={isLooping}
                className={`px-2 py-1 rounded-lg border transition-colors cursor-pointer text-[10px] font-mono flex items-center gap-1 ${isLooping
                  ? isLight ? 'bg-sky-50 border-sky-300 text-sky-700 font-bold' : 'bg-sky-500/15 border-sky-500/40 text-sky-300 font-bold'
                  : buttonBg
                  }`}
              >
                <Repeat className="w-3 h-3" />
                <span className="hidden sm:inline">Loop</span>
              </button>

              <button
                type="button"
                id="btn-scrubber-follow"
                onClick={onToggleFollowBike}
                title="Keep camera centered on rider marker"
                aria-label="Toggle follow marker camera"
                aria-pressed={followBike}
                className={`px-2 py-1 rounded-lg border transition-colors cursor-pointer text-[10px] font-mono flex items-center gap-1 ${followBike
                  ? isLight ? 'bg-emerald-50 border-emerald-300 text-emerald-700 font-bold' : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300 font-bold'
                  : buttonBg
                  }`}
              >
                <Crosshair className="w-3 h-3" />
                <span className="hidden sm:inline">Follow</span>
              </button>
            </div>

            <div className="flex items-center justify-end">
              <button
                type="button"
                id="btn-scrubber-collapse"
                onClick={() => onSetExpanded(false)}
                aria-label="Minimize scrubber controls"
                className={`p-1.5 rounded-lg border transition-colors cursor-pointer text-[10px] font-mono flex items-center gap-1 ${buttonBg}`}
                title="Collapse scrubber to compact bar"
              >
                <ChevronDown className={`w-3.5 h-3.5 ${isLight ? 'text-slate-600' : 'text-slate-400'}`} />
                <span className="hidden sm:inline">Minimize</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
