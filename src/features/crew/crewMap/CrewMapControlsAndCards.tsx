import React from 'react';
import {
  AlertTriangle,
  Battery,
  Coffee,
  Compass,
  Crosshair,
  Crown,
  Fuel,
  Layers,
  Navigation,
  X,
} from 'lucide-react';
import { GroupMemberInfo } from '../useGroupRide';
import { triggerHaptic } from '../../../platform/audioChimes';
import { CALLOUT_PRESETS, CalloutPreset } from '../../../platform/callouts';
import { openGoogleMapsNavigation } from '../../../platform/navigation';
import { speakAlert } from '../../../platform/tts';
import {
  formatCrewMeters,
  formatCrewSpeed,
  MapLayerType,
} from './crewMapHelpers';

interface StopIntentPromptCardProps {
  isLight: boolean;
  onDismiss: () => void;
  onSendCallout?: (preset: CalloutPreset) => void;
}

export const StopIntentPromptCard: React.FC<StopIntentPromptCardProps> = ({
  isLight,
  onDismiss,
  onSendCallout,
}) => {
  const triggerStopPreset = (type: string, fallbackIndex: number) => {
    triggerHaptic(30);
    const preset = CALLOUT_PRESETS.find(p => p.type === type) || CALLOUT_PRESETS[fallbackIndex];
    if (onSendCallout) onSendCallout(preset);
    onDismiss();
  };

  return (
    <div
      style={{
        bottom: 'max(5.5rem, calc(var(--safe-bottom, 0px) + 5.2rem))',
        left: 'max(1rem, var(--safe-left, 0px))',
        right: 'max(1rem, var(--safe-right, 0px))',
      }}
      className="absolute z-40 flex justify-center pointer-events-none animate-in slide-in-from-bottom-2 duration-200"
    >
      <div className={`pointer-events-auto max-w-sm w-full p-2.5 rounded-2xl border shadow-2xl backdrop-blur-md font-sans text-xs flex flex-col gap-2 ${isLight
        ? 'bg-white/95 border-cyan-500/60 text-slate-900'
        : 'bg-slate-950/95 border-cyan-500/60 text-white'
        }`}>
        <div className={`flex items-center justify-between ${isLight ? 'text-slate-700' : 'text-slate-300'}`}>
          <span className={`font-heading font-black text-[11px] uppercase tracking-wider flex items-center gap-1.5 ${isLight ? 'text-cyan-700' : 'text-cyan-300'}`}>
            <AlertTriangle className="w-3.5 h-3.5" />
            <span>Cruising Paused • Broadcast Stop?</span>
          </span>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss stop prompt"
            className={`p-0.5 cursor-pointer ${isLight ? 'text-slate-500 hover:text-slate-900' : 'text-slate-400 hover:text-white'}`}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => triggerStopPreset('fuel', 0)}
            className={`flex-1 py-1.5 px-2 rounded-xl border font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer transition-all active:scale-95 ${isLight
              ? 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-800'
              : 'bg-amber-500/20 hover:bg-amber-500/30 border-amber-500/50 text-amber-300'
              }`}
          >
            <Fuel className="w-3.5 h-3.5" /> Fuel
          </button>
          <button
            type="button"
            onClick={() => triggerStopPreset('chai', 1)}
            className={`flex-1 py-1.5 px-2 rounded-xl border font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer transition-all active:scale-95 ${isLight
              ? 'bg-orange-50 hover:bg-orange-100 border-orange-300 text-orange-800'
              : 'bg-orange-500/20 hover:bg-orange-500/30 border-orange-500/50 text-orange-300'
              }`}
          >
            <Coffee className="w-3.5 h-3.5" /> Chai
          </button>
          <button
            type="button"
            onClick={() => triggerStopPreset('regroup', 2)}
            className={`flex-1 py-1.5 px-2 rounded-xl border font-bold text-[11px] flex items-center justify-center gap-1.5 cursor-pointer transition-all active:scale-95 ${isLight
              ? 'bg-cyan-50 hover:bg-cyan-100 border-cyan-300 text-cyan-800'
              : 'bg-cyan-500/20 hover:bg-cyan-500/30 border-cyan-500/50 text-cyan-300'
              }`}
          >
            <Compass className="w-3.5 h-3.5" /> Regroup
          </button>
        </div>
      </div>
    </div>
  );
};

interface CrewMapFloatingControlsProps {
  isLight: boolean;
  hasActiveRoute: boolean;
  mapLayer: MapLayerType;
  orientationMode: 'course' | 'north';
  effectiveCourseHeading: number | null;
  isRecenteredOnMe: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onCycleMapLayer: () => void;
  onToggleOrientation: () => void;
  onRecenterMe: () => void;
}

export const CrewMapFloatingControls: React.FC<CrewMapFloatingControlsProps> = ({
  isLight,
  hasActiveRoute,
  mapLayer,
  orientationMode,
  effectiveCourseHeading,
  isRecenteredOnMe,
  onZoomIn,
  onZoomOut,
  onCycleMapLayer,
  onToggleOrientation,
  onRecenterMe,
}) => (
  <div
    style={{
      bottom: hasActiveRoute
        ? 'max(8.25rem, calc(var(--safe-bottom, 0px) + 7.95rem))'
        : 'max(4.5rem, calc(var(--safe-bottom, 0px) + 4.2rem))',
      right: 'max(0.75rem, var(--safe-right, 0px))',
    }}
    className="absolute z-40 flex flex-col items-center gap-2 pointer-events-auto"
  >
    {/* Zoom In / Out hidden on <768px phones and compact landscape so controls stay clear of TopMapCapsule; pinch-to-zoom works on mobile */}
    <div className="flex flex-col gap-1.5 mb-0.5">
      <div className="hidden md:flex mobile-landscape-hidden flex-col gap-1.5">
        <button
          type="button"
          onClick={() => {
            triggerHaptic(15);
            onZoomIn();
          }}
          className={`w-11 h-11 rounded-2xl backdrop-blur-md border shadow-xl flex items-center justify-center cursor-pointer transition-all active:scale-90 text-xl font-black ${isLight
            ? 'bg-white/95 border-slate-300 text-slate-800 hover:bg-slate-100 hover:border-slate-400'
            : 'bg-slate-950/90 border-slate-700 text-slate-200 hover:text-white hover:border-slate-500'
            }`}
          title="Zoom In (Map)"
          aria-label="Zoom In"
        >
          +
        </button>
        <button
          type="button"
          onClick={() => {
            triggerHaptic(15);
            onZoomOut();
          }}
          className={`w-11 h-11 rounded-2xl backdrop-blur-md border shadow-xl flex items-center justify-center cursor-pointer transition-all active:scale-90 text-xl font-black ${isLight
            ? 'bg-white/95 border-slate-300 text-slate-800 hover:bg-slate-100 hover:border-slate-400'
            : 'bg-slate-950/90 border-slate-700 text-slate-200 hover:text-white hover:border-slate-500'
            }`}
          title="Zoom Out (Map)"
          aria-label="Zoom Out"
        >
          −
        </button>
      </div>
      <button
        type="button"
        onClick={() => {
          triggerHaptic(20);
          onCycleMapLayer();
        }}
        className={`w-12 h-12 min-w-[48px] min-h-[48px] rounded-2xl backdrop-blur-md border shadow-xl flex items-center justify-center cursor-pointer transition-all active:scale-90 ${isLight
          ? 'bg-white/95 border-slate-300 text-cyan-700 hover:bg-slate-100 hover:border-slate-400'
          : 'bg-slate-950/90 border-slate-700 text-cyan-400 hover:text-white hover:border-slate-500'
          }`}
        title={`Map Style: ${mapLayer.toUpperCase()} • Tap to cycle Dark / Streets / Sunlight / Satellite`}
        aria-label={`Cycle map style (currently ${mapLayer})`}
      >
        <Layers className="w-5 h-5" />
      </button>
    </div>

    {/* Google Maps-style Compass / Heading Follow Mode Toggle */}
    <button
      type="button"
      onClick={onToggleOrientation}
      className={`w-12 h-12 min-w-[48px] min-h-[48px] rounded-full backdrop-blur-md border shadow-2xl flex flex-col items-center justify-center cursor-pointer transition-all active:scale-90 ${orientationMode === 'course'
        ? isLight
          ? 'bg-cyan-50/95 border-cyan-500 text-cyan-700 ring-2 ring-cyan-400/40'
          : 'bg-slate-950/95 border-cyan-400 text-cyan-300 ring-2 ring-cyan-400/30'
        : isLight
          ? 'bg-white/95 border-slate-300 text-slate-600 hover:border-slate-400'
          : 'bg-slate-950/90 border-slate-700 text-slate-400 hover:border-slate-500'
        }`}
      title={orientationMode === 'course' ? 'Course-Up (Map rotates with bike) • Tap for North-Up' : 'North-Up • Tap for Course-Up (Direction Follow)'}
      aria-label="Toggle Map Orientation"
    >
      <div
        style={{
          transform: `rotate(${orientationMode === 'course' && effectiveCourseHeading !== null ? -effectiveCourseHeading : 0}deg)`,
          transition: 'transform 0.25s ease',
        }}
        className="flex flex-col items-center justify-center pointer-events-none"
      >
        <div className="w-0 h-0 border-l-[4px] border-l-transparent border-r-[4px] border-r-transparent border-b-[9px] border-b-rose-500" />
        <div className="w-0 h-0 border-l-[4px] border-l-transparent border-r-[4px] border-r-transparent border-t-[9px] border-t-slate-400" />
      </div>
      <span className={`text-[8px] font-black tracking-tighter mt-0.5 leading-none ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
        {orientationMode === 'course' ? 'HDG' : 'N'}
      </span>
    </button>

    {/* Recenter FAB (Single Google Maps location button) */}
    <button
      type="button"
      onClick={onRecenterMe}
      className={`w-12 h-12 min-w-[48px] min-h-[48px] rounded-full backdrop-blur-md border shadow-2xl flex items-center justify-center cursor-pointer transition-all active:scale-90 relative ${isRecenteredOnMe
        ? 'bg-cyan-500 border-cyan-300 text-slate-950 shadow-cyan-500/40 ring-2 ring-cyan-400/50'
        : isLight
          ? 'bg-white/95 border-slate-300 text-cyan-600 hover:bg-cyan-50 hover:border-cyan-500'
          : 'bg-slate-950/90 border-slate-700 text-cyan-400 hover:bg-slate-900 hover:border-cyan-400'
        }`}
      title="Recenter on My Location (GPS)"
      aria-label="Recenter Map"
    >
      <Crosshair className={`w-5 h-5 ${isRecenteredOnMe ? 'stroke-[2.6]' : 'stroke-[2.2]'}`} />
      {!isRecenteredOnMe && (
        <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-cyan-400 animate-pulse" />
      )}
    </button>
  </div>
);

interface FocusedRiderCardProps {
  isLight: boolean;
  member: GroupMemberInfo;
  leaderId?: string | null;
  trailedRiderId?: string | null;
  onClose: () => void;
  onTrailRider?: (targetRiderId: string | null) => void;
  onSetSquadLeader?: (targetRiderId: string, targetName: string) => void;
}

export const FocusedRiderCard: React.FC<FocusedRiderCardProps> = ({
  isLight,
  member,
  leaderId,
  trailedRiderId,
  onClose,
  onTrailRider,
  onSetSquadLeader,
}) => (
  <div
    style={{
      bottom: 'max(4.8rem, calc(var(--safe-bottom, 0px) + 4.5rem))',
      left: 'max(0.6rem, var(--safe-left, 0px))',
      right: 'max(4.5rem, calc(var(--safe-right, 0px) + 4.25rem))',
    }}
    className="absolute z-40 pointer-events-none flex justify-center animate-in slide-in-from-bottom-2 duration-150"
  >
    <div className={`pointer-events-auto w-full max-w-md p-3 sm:p-3.5 rounded-2xl backdrop-blur-xl border shadow-2xl space-y-2.5 font-sans ${isLight ? 'bg-white/98 border-slate-300 text-slate-900' : 'bg-slate-950/98 border-cyan-500/40 text-white'
      }`}>
      <div className={`flex items-center justify-between pb-1.5 border-b ${isLight ? 'border-slate-200' : 'border-slate-800'}`}>
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="w-3 h-3 rounded-full shrink-0"
            style={{ backgroundColor: member.color || '#00f0ff' }}
          />
          <div className="truncate">
            <div className={`font-bold text-xs truncate flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
              <span>{member.name}</span>
              {member.bikeModel && (
                <span className={`text-[10px] font-normal ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>({member.bikeModel})</span>
              )}
              {(member.isHost || member.riderId === leaderId) && (
                <span className={`px-1.5 py-0.5 rounded border text-[9px] font-black inline-flex items-center gap-1 ${isLight ? 'bg-amber-50 text-amber-800 border-amber-300' : 'bg-amber-500/20 text-amber-400 border-amber-500/40'
                  }`}>
                  <Crown className="w-2.5 h-2.5" /> LEAD
                </span>
              )}
              {trailedRiderId === member.riderId && (
                <span className={`px-1.5 py-0.5 rounded border text-[9px] font-black animate-pulse inline-flex items-center gap-1 ${isLight ? 'bg-cyan-50 text-cyan-800 border-cyan-300' : 'bg-cyan-500/20 text-cyan-400 border-cyan-500/40'
                  }`}>
                  <Compass className="w-2.5 h-2.5" /> TRAILING
                </span>
              )}
            </div>
            <div className={`text-[10px] flex items-center gap-2 telemetry-num ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
              <span>
                {member.isOnline
                  ? (member.location?.speedKmh && member.location.speedKmh >= 2.5
                    ? `Cruising at ${formatCrewSpeed(member.location.speedKmh)}`
                    : 'Stopped')
                  : 'Offline'}
              </span>
              {member.location?.batteryPct !== undefined && (
                <span className="inline-flex items-center gap-0.5">
                  <Battery className="w-3 h-3" /> {member.location.batteryPct}%
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="text-right telemetry-num">
            <div className={`font-black text-xs ${isLight ? 'text-cyan-700' : 'text-cyan-400'}`}>
              {formatCrewMeters(member.distanceFromMeMeters)}
            </div>
            <div className="text-[9px] text-slate-500">Separation</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`p-1 rounded-lg cursor-pointer ml-1 ${isLight ? 'text-slate-500 hover:text-slate-900' : 'text-slate-400 hover:text-white'
              }`}
            title="Close card"
            aria-label="Close rider card"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="flex items-center gap-2 pt-0.5">
        <button
          type="button"
          onClick={() => {
            triggerHaptic(25);
            if (trailedRiderId === member.riderId) {
              onTrailRider?.(null);
              speakAlert(`Stopped trailing ${member.name}`);
            } else {
              onTrailRider?.(member.riderId);
              speakAlert(`Now trailing ${member.name}`);
            }
          }}
          className={`flex-1 py-2 px-3 rounded-xl font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-all active:scale-95 shadow-md ${trailedRiderId === member.riderId
            ? 'bg-amber-500 text-slate-950 font-black shadow-amber-500/30'
            : 'bg-cyan-600 hover:bg-cyan-500 text-slate-950'
            }`}
        >
          {trailedRiderId === member.riderId ? (
            <><X className="w-3.5 h-3.5" /> Stop Trailing</>
          ) : (
            <><Compass className="w-3.5 h-3.5" /> Trail Rider</>
          )}
        </button>

        {!(member.isHost || member.riderId === leaderId) && onSetSquadLeader && (
          <button
            type="button"
            onClick={() => {
              triggerHaptic(30);
              onSetSquadLeader(member.riderId, member.name);
            }}
            className={`py-2 px-3 rounded-xl border font-bold text-xs flex items-center gap-1 cursor-pointer transition-all active:scale-95 ${isLight
              ? 'bg-slate-100 hover:bg-amber-50 border-slate-300 hover:border-amber-400 text-slate-700 hover:text-amber-800'
              : 'bg-slate-800 hover:bg-amber-950/60 border-slate-700 hover:border-amber-500/50 text-slate-200 hover:text-amber-300'
              }`}
            title="Make this rider the squad leader"
          >
            <Crown className="w-3.5 h-3.5" /> Make Lead
          </button>
        )}

        {member.location && (
          <button
            type="button"
            onClick={() => {
              triggerHaptic(30);
              openGoogleMapsNavigation(member.location!.lat, member.location!.lon, member.name);
            }}
            className={`p-2 rounded-xl border font-bold text-xs flex items-center justify-center cursor-pointer transition-all active:scale-95 ${isLight
              ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700 hover:text-slate-900'
              : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200 hover:text-white'
              }`}
            title="Navigate directly to rider in Google Maps"
            aria-label="Navigate directly to rider in Google Maps"
          >
            <Navigation className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  </div>
);
