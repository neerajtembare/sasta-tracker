import React from 'react';
import {
  AlertTriangle,
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  CheckCircle2,
  CornerUpLeft,
  CornerUpRight,
  Flag,
  Navigation,
  RefreshCw,
  RotateCw,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { AppTheme, RideAnalysis, RouteTurnStep, UnitSystem } from '../../shared/types';
import { convertDistance } from '../../shared/units';
import { triggerHaptic } from '../../platform/audioChimes';
import { openActiveRouteNavigation } from '../../platform/navigation';
import {
  formatEtaCompact,
  formatTurnDistanceCompact,
  TurnGuidanceSnapshot,
} from './turnNavigator';

interface TurnNavBannerProps {
  activeRoute: RideAnalysis;
  guidance: TurnGuidanceSnapshot | null;
  fallbackGuidance?: {
    distanceRemainingKm: number;
    targetBearing: number;
    directionArrow: string;
  } | null;
  isNavVoiceMuted?: boolean;
  onToggleNavVoiceMuted?: () => void;
  isRerouting?: boolean;
  onReroute?: () => void;
  onOpenMapsNav?: () => void;
  onClearActiveRoute?: () => void;
  theme?: AppTheme;
  unitSystem?: UnitSystem;
  compact?: boolean;
  isCleanHud?: boolean;
}

function ManeuverIcon({ step, className }: { step: RouteTurnStep; className?: string }) {
  const type = (step.type || '').toLowerCase();
  const modifier = (step.modifier || '').toLowerCase();

  if (type === 'arrive') return <Flag className={className} />;
  if (type === 'roundabout' || type === 'rotary' || type === 'roundabout turn' || type.includes('exit roundabout')) {
    return <RotateCw className={className} />;
  }
  if (modifier === 'uturn') return <Undo2 className={className} />;
  if (modifier === 'slight right') return <ArrowUpRight className={className} />;
  if (modifier === 'slight left') return <ArrowUpLeft className={className} />;
  if (modifier === 'right' || modifier === 'sharp right') return <CornerUpRight className={className} />;
  if (modifier === 'left' || modifier === 'sharp left') return <CornerUpLeft className={className} />;
  return <ArrowUp className={className} />;
}

export const TurnNavBanner: React.FC<TurnNavBannerProps> = ({
  activeRoute,
  guidance,
  fallbackGuidance = null,
  isNavVoiceMuted = false,
  onToggleNavVoiceMuted,
  isRerouting = false,
  onReroute,
  onOpenMapsNav,
  onClearActiveRoute,
  theme = 'dark',
  unitSystem = 'metric',
  compact = false,
  isCleanHud = false,
}) => {
  const isLight = theme === 'light';
  const hasTurnGuidance = Boolean(guidance);
  const totalRemConverted = convertDistance(
    guidance ? guidance.remainingRouteKm : (fallbackGuidance ? fallbackGuidance.distanceRemainingKm : activeRoute.totalDistanceKm),
    unitSystem
  );

  const containerTone = guidance?.isOffRoute
    ? (isLight
      ? 'bg-amber-50/98 border-amber-400 text-slate-900'
      : 'bg-amber-950/92 border-amber-500/70 text-white')
    : (isLight
      ? 'bg-cyan-50/95 border-cyan-300 text-slate-900'
      : 'bg-cyan-950/55 border-cyan-500/50 text-white');

  const subTextClass = isLight ? 'text-cyan-800' : 'text-cyan-300';
  const mutedTextClass = isLight ? 'text-slate-600' : 'text-slate-400';

  return (
    <div
      data-testid="turn-nav-banner"
      className={`${compact ? 'px-2.5 py-2 rounded-xl backdrop-blur-md' : 'p-2 sm:p-2.5 landscape:py-1 landscape:px-2 rounded-xl sm:rounded-2xl'} border shadow-lg animate-in fade-in duration-200 ${containerTone}`}
    >
      <div className="flex items-center justify-between gap-2">
        {/* Left: Maneuver Glyph + Distance Countdown + Instruction */}
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
          <div
            className={`${compact ? 'w-9 h-9 rounded-lg' : 'w-8 h-8 sm:w-9 sm:h-9 landscape:w-7 landscape:h-7 rounded-lg sm:rounded-xl'} ${
              guidance?.arrived
                ? 'bg-emerald-400 text-slate-950'
                : guidance?.isOffRoute
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-cyan-400 text-slate-950'
            } flex items-center justify-center font-bold shrink-0 shadow-md`}
          >
            {guidance?.arrived ? (
              <CheckCircle2 className="w-4 h-4 sm:w-5 sm:h-5" />
            ) : guidance?.isOffRoute ? (
              <AlertTriangle className="w-4 h-4 sm:w-5 sm:h-5" />
            ) : guidance ? (
              <ManeuverIcon step={guidance.currentStep} className="w-4 h-4 sm:w-5 sm:h-5" />
            ) : fallbackGuidance ? (
              <span className="text-xs sm:text-sm">{fallbackGuidance.directionArrow}</span>
            ) : (
              <Flag className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            )}
          </div>

          <div className="min-w-0 flex-1">
            {hasTurnGuidance && guidance ? (
              <>
                <div className="flex items-baseline gap-1.5 truncate">
                  <span className={`font-mono telemetry-num font-black ${compact ? 'text-sm' : 'text-sm sm:text-base landscape:text-xs'} shrink-0 ${
                    guidance.isOffRoute
                      ? (isLight ? 'text-amber-800' : 'text-amber-300')
                      : subTextClass
                  }`}>
                    {guidance.arrived
                      ? 'Arrived'
                      : guidance.isOffRoute
                        ? 'Off route'
                        : formatTurnDistanceCompact(guidance.distanceToStepMeters, unitSystem)}
                  </span>
                  <span className={`font-bold ${compact ? 'text-xs' : 'text-xs sm:text-sm landscape:text-[11px]'} truncate`}>
                    {guidance.arrived
                      ? (activeRoute.name || 'Destination reached')
                      : guidance.isOffRoute
                        ? `${formatTurnDistanceCompact(guidance.offRouteMeters, unitSystem)} away from route`
                        : guidance.currentStep.instruction}
                  </span>
                </div>

                {!isCleanHud && (
                  <div className={`flex items-center gap-1.5 text-[10px] sm:text-[11px] landscape:text-[10px] font-mono telemetry-num truncate ${mutedTextClass}`}>
                    <span className="truncate font-sans font-semibold">{activeRoute.name || 'Route'}</span>
                    <span>•</span>
                    <span>{totalRemConverted.value.toFixed(1)} {totalRemConverted.unit} left</span>
                    {guidance.remainingDurationSeconds > 0 && (
                      <>
                        <span>•</span>
                        <span>{formatEtaCompact(guidance.remainingDurationSeconds)}</span>
                      </>
                    )}
                    {!compact && guidance.followingStep && !guidance.arrived && !guidance.isOffRoute && (
                      <span className="hidden sm:inline truncate">
                        • Then: {guidance.followingStep.instruction}
                      </span>
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="flex items-center gap-1.5 truncate">
                  <Flag className={`w-3 h-3 shrink-0 ${subTextClass}`} />
                  <span className="font-bold text-xs landscape:text-[11px] truncate">
                    {activeRoute.name || 'Target Destination'}
                  </span>
                </div>
                <div className={`flex items-center gap-2 text-[11px] landscape:text-[10px] font-mono telemetry-num ${subTextClass}`}>
                  {fallbackGuidance ? (
                    <>
                      <span className="font-black text-xs sm:text-sm landscape:text-xs">
                        {totalRemConverted.value.toFixed(1)} {totalRemConverted.unit}
                      </span>
                      <span className="opacity-75">• {fallbackGuidance.targetBearing}°</span>
                    </>
                  ) : (
                    <span>{totalRemConverted.value.toFixed(1)} {totalRemConverted.unit}</span>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        {/* Right: Re-route (when off-route) + Voice Mute + External Maps + Clear */}
        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          {guidance?.isOffRoute && onReroute && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(30);
                onReroute();
              }}
              disabled={isRerouting}
              aria-label="Recompute road route"
              title="Recalculate route from current location"
              className="px-2 py-1 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-[10px] sm:text-[11px] flex items-center gap-1 cursor-pointer transition-all active:scale-95 disabled:opacity-60"
            >
              <RefreshCw className={`w-3 h-3 ${isRerouting ? 'animate-spin' : ''}`} />
              <span>{isRerouting ? '...' : 'Re-route'}</span>
            </button>
          )}

          {hasTurnGuidance && onToggleNavVoiceMuted && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(20);
                onToggleNavVoiceMuted();
              }}
              aria-label={isNavVoiceMuted ? 'Unmute turn voice alerts' : 'Mute turn voice alerts'}
              title={isNavVoiceMuted ? 'Unmute turn-by-turn voice prompts' : 'Mute turn-by-turn voice prompts'}
              className={`p-1 sm:p-1.5 rounded-lg sm:rounded-xl border transition-colors cursor-pointer ${
                isNavVoiceMuted
                  ? (isLight ? 'border-slate-300 bg-slate-100 text-slate-500' : 'border-slate-700 bg-slate-900 text-slate-400')
                  : (isLight ? 'border-cyan-300 bg-white text-cyan-700 hover:bg-cyan-100' : 'border-cyan-500/40 bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/30')
              }`}
            >
              {isNavVoiceMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              triggerHaptic(20);
              if (onOpenMapsNav) {
                onOpenMapsNav();
              } else {
                openActiveRouteNavigation(activeRoute);
              }
            }}
            className={`px-2 sm:px-2.5 py-1 sm:py-1.5 rounded-lg sm:rounded-xl border text-[10px] sm:text-[11px] font-bold flex items-center gap-1 cursor-pointer transition-all active:scale-95 ${
              isLight
                ? 'bg-cyan-500 hover:bg-cyan-400 text-slate-950 border-cyan-400'
                : 'bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-300 border-cyan-500/40'
            }`}
            title="Open Google Maps Turn-by-Turn Navigation"
          >
            <Navigation className="w-3 h-3 sm:w-3.5 sm:h-3.5" />
            <span className={compact ? 'hidden sm:inline' : 'hidden xs:inline'}>Maps Nav</span>
          </button>

          {onClearActiveRoute && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic(20);
                onClearActiveRoute();
              }}
              aria-label="Cancel Route Target"
              className={`p-1 sm:p-1.5 rounded-lg sm:rounded-xl border transition-colors cursor-pointer ${
                isLight
                  ? 'border-slate-300 text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  : 'border-slate-700 text-slate-400 hover:text-white hover:bg-slate-800'
              }`}
              title="Cancel Route Target"
            >
              <X className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
