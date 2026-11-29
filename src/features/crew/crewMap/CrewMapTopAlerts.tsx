import React from 'react';
import {
  AlertTriangle,
  Crown,
  Navigation,
  Share2,
  ShieldCheck,
  X,
} from 'lucide-react';
import { CrewNotification, GroupMemberInfo, SosAlert } from '../useGroupRide';
import { triggerHaptic } from '../../../platform/audioChimes';
import { openGoogleMapsNavigation } from '../../../platform/navigation';
import { speakAlert } from '../../../platform/tts';
import {
  ConvoySpreadSummary,
  formatCrewMeters,
  TrailingStats,
} from './crewMapHelpers';

interface CrewMapTopAlertsProps {
  isLight: boolean;
  isOnRadar: boolean;
  isHost: boolean;
  hasActiveCallout: boolean;
  myRiderId?: string;
  myRiderName: string;
  hasMyLocation: boolean;
  members: GroupMemberInfo[];
  leaderId?: string | null;
  trailedRiderId?: string | null;
  trailedMember: GroupMemberInfo | null;
  trailingStats: TrailingStats | null;
  squadLeader: GroupMemberInfo | undefined;
  convoySpreadData: ConvoySpreadSummary | null;
  sosAlert?: SosAlert | null;
  activeSosAlerts?: SosAlert[];
  crewNotification?: CrewNotification | null;
  onDismissSos?: (targetRiderId?: string) => void;
  onCancelSos?: () => void;
  onTrailRider?: (targetRiderId: string | null) => void;
  onClaimSquadLeader?: () => void;
  onDismissCrewNotification?: () => void;
  onFitAllRiders: () => void;
}

export const CrewMapTopAlerts: React.FC<CrewMapTopAlertsProps> = ({
  isLight,
  isOnRadar,
  isHost,
  hasActiveCallout,
  myRiderId,
  myRiderName,
  hasMyLocation,
  members,
  leaderId,
  trailedRiderId,
  trailedMember,
  trailingStats,
  squadLeader,
  convoySpreadData,
  sosAlert,
  activeSosAlerts,
  crewNotification,
  onDismissSos,
  onCancelSos,
  onTrailRider,
  onClaimSquadLeader,
  onDismissCrewNotification,
  onFitAllRiders,
}) => {
  const showAnything =
    sosAlert ||
    (trailedMember && trailingStats) ||
    !hasMyLocation ||
    (isOnRadar && !trailedRiderId && convoySpreadData) ||
    (isOnRadar && crewNotification) ||
    (isOnRadar && !trailedRiderId && squadLeader && squadLeader.riderId !== 'me') ||
    (isOnRadar && !squadLeader && !isHost && members.some(m => m.isOnline !== false) && onClaimSquadLeader);

  if (!showAnything) return null;

  return (
    <div
      id="map-top-alert-stack"
      style={{
        top: !sosAlert && hasActiveCallout
          ? 'calc(var(--safe-top, 0px) + 9.75rem)'
          : 'calc(var(--safe-top, 0px) + 4.1rem)',
        left: 'max(0.6rem, var(--safe-left, 0px))',
        right: 'max(0.6rem, var(--safe-right, 0px))',
      }}
      className="absolute z-30 pointer-events-none flex flex-col items-center gap-1.5"
    >
      {/* 1. SOS BANNER OVERLAY (Highest Priority) */}
      {sosAlert && (() => {
        const isMySos = myRiderId && sosAlert.fromId
          ? sosAlert.fromId === myRiderId
          : Boolean(
              (sosAlert.fromId && sosAlert.fromId === myRiderName) ||
              (sosAlert.fromName && sosAlert.fromName.trim().toLowerCase() === (myRiderName || '').trim().toLowerCase())
            );
        return (
          <div className="pointer-events-auto w-full max-w-md animate-in slide-in-from-top-2 duration-200">
            <div className={`w-full p-2.5 rounded-2xl backdrop-blur-md border-2 font-sans text-xs shadow-2xl flex items-center justify-between gap-2 ${isMySos
              ? isLight ? 'bg-amber-50/98 border-amber-500 text-amber-950' : 'bg-amber-950/95 border-amber-500 text-white'
              : isLight ? 'bg-rose-50/98 border-rose-500 text-rose-950' : 'bg-rose-950/95 border-rose-500 text-white'
              }`}>
              <div className="flex items-center gap-1.5 truncate">
                <AlertTriangle className={`w-4 h-4 shrink-0 animate-pulse ${isLight ? 'text-rose-700' : 'text-rose-400'}`} />
                <span className={`font-bold truncate text-[11px] ${isMySos
                  ? isLight ? 'text-amber-900' : 'text-amber-300'
                  : isLight ? 'text-rose-800' : 'text-rose-300'
                  }`}>
                  {isMySos ? 'YOU BROADCAST EMERGENCY SOS' : `EMERGENCY SOS: ${sosAlert.fromName}`}
                  {activeSosAlerts && activeSosAlerts.length > 1 ? ` (+${activeSosAlerts.length - 1} more)` : ''}
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {isMySos ? (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic(50);
                      if (onCancelSos) onCancelSos();
                      else if (onDismissSos) onDismissSos();
                    }}
                    className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs flex items-center gap-1.5 shadow-md shadow-emerald-950/40 cursor-pointer transition-all active:scale-95 animate-pulse"
                    title="Notify entire squad that you are safe"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>I&apos;m Safe / Cancel SOS</span>
                  </button>
                ) : (() => {
                  const hasSosCoords =
                    Number.isFinite(sosAlert.lat) &&
                    Number.isFinite(sosAlert.lon) &&
                    !(sosAlert.lat === 0 && sosAlert.lon === 0);
                  const waText = hasSosCoords
                    ? `${sosAlert.fromName}, we received your emergency SOS! The squad is en route to your GPS location: https://maps.google.com/?q=${sosAlert.lat.toFixed(6)},${sosAlert.lon.toFixed(6)}`
                    : `${sosAlert.fromName}, we received your emergency SOS alert! Responding now — awaiting your live GPS fix.`;
                  return (
                    <>
                      <a
                        href={`https://wa.me/?text=${encodeURIComponent(waText)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[10px] flex items-center gap-1 cursor-pointer transition-all active:scale-95"
                        title="Send WhatsApp emergency confirmation to rider"
                      >
                        <Share2 className="w-3 h-3" />
                        <span>WhatsApp</span>
                      </a>
                      {hasSosCoords ? (
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic(30);
                            openGoogleMapsNavigation(sosAlert.lat, sosAlert.lon, sosAlert.fromName);
                          }}
                          className="px-2 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-[10px] flex items-center gap-1 cursor-pointer transition-all active:scale-95"
                          title="Navigate to emergency location in Google Maps"
                        >
                          <Navigation className="w-3 h-3" />
                          <span>Navigate</span>
                        </button>
                      ) : (
                        <span className="px-2 py-1 rounded-lg bg-slate-700/80 text-slate-300 font-bold text-[10px]">
                          No GPS Fix
                        </span>
                      )}
                      {onDismissSos && (
                        <button
                          type="button"
                          onClick={() => onDismissSos(sosAlert.fromId)}
                          title="Dismiss alert locally"
                          aria-label="Dismiss SOS alert"
                          className={`p-1 rounded-lg border cursor-pointer transition-all active:scale-95 ${isLight
                            ? 'bg-white hover:bg-slate-100 border-slate-300 text-slate-700'
                            : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-300'
                            }`}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </>
                  );
                })()}
              </div>
            </div>
          </div>
        );
      })()}

      {/* 2. TRAILING RIDER LIVE GUIDANCE HUD */}
      {trailedMember && trailingStats && (
        <div className="pointer-events-auto w-full max-w-md animate-in slide-in-from-top-2 duration-150">
          <div className={`w-full px-3 py-2 rounded-2xl backdrop-blur-xl border-2 border-amber-500/80 font-sans shadow-2xl flex items-center justify-between gap-2 ${isLight ? 'bg-white/95 text-slate-900' : 'bg-slate-950/95 text-white'
            }`}>
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-amber-500 text-slate-950 font-black text-base flex items-center justify-center shrink-0 shadow-md">
                {trailingStats.direction.arrow}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 truncate">
                  <span className={`font-heading font-black text-xs truncate flex items-center gap-1 ${isLight ? 'text-amber-700' : 'text-amber-300'}`}>
                    {(trailedMember.isHost || trailedMember.riderId === leaderId) ? (
                      <Crown className="w-3.5 h-3.5 shrink-0" />
                    ) : (
                      <Navigation className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span className="truncate">{trailedMember.name}</span>
                  </span>
                  <span className={`text-[10px] font-bold shrink-0 ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                    {trailingStats.direction.label}
                  </span>
                </div>
                <div className={`text-[11px] flex items-center gap-2 telemetry-num ${isLight ? 'text-slate-700' : 'text-slate-300'}`}>
                  <span className={`font-black ${isLight ? 'text-cyan-700' : 'text-cyan-400'}`}>
                    {formatCrewMeters(trailingStats.distMeters)}
                  </span>
                  <span>•</span>
                  <span className={isLight ? 'text-slate-600' : 'text-slate-400'}>
                    {trailingStats.isStopped
                      ? 'STOPPED'
                      : `${Math.round(trailingStats.speedKmh || 0)} km/h`}
                  </span>
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {trailedMember.location && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic(25);
                    openGoogleMapsNavigation(trailedMember.location!.lat, trailedMember.location!.lon, trailedMember.name);
                  }}
                  className="p-1.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-slate-950 font-bold text-xs flex items-center gap-1 cursor-pointer transition-all active:scale-95 shadow-md"
                  title="Open Google Maps navigation to rider"
                  aria-label="Open Google Maps navigation to rider"
                >
                  <Navigation className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic(30);
                  onTrailRider?.(null);
                  speakAlert('Stopped trailing rider');
                }}
                className={`p-1.5 rounded-xl border cursor-pointer transition-all active:scale-95 ${isLight
                  ? 'bg-slate-100 hover:bg-rose-50 border-slate-300 hover:border-rose-400 text-slate-600 hover:text-rose-700'
                  : 'bg-slate-800 hover:bg-rose-950 border-slate-700 hover:border-rose-500 text-slate-300 hover:text-rose-300'
                  }`}
                title="Stop trailing"
                aria-label="Stop trailing rider"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3. Cold-Start Satellite Acquisition Pill */}
      {!hasMyLocation && (
        <div className={`px-3 py-1 rounded-full backdrop-blur-md border font-sans text-[11px] font-bold shadow-xl flex items-center gap-1.5 whitespace-nowrap animate-in fade-in ${isLight
          ? 'bg-amber-50/95 border-amber-400 text-amber-900'
          : 'bg-slate-950/92 border-amber-500/50 text-amber-300'
          }`}>
          <span className="w-2 h-2 rounded-full bg-amber-500" />
          <span>Acquiring GPS fix...</span>
        </div>
      )}

      {/* 4. INROADS-STYLE CONVOY PACK SPREAD HUD (1-TAP FIT ALL RIDERS) */}
      {isOnRadar && !trailedRiderId && convoySpreadData && (
        <button
          type="button"
          onClick={onFitAllRiders}
          className={`pointer-events-auto px-3.5 py-1.5 rounded-full backdrop-blur-md border shadow-xl font-sans text-[11px] font-bold flex items-center gap-2 cursor-pointer transition-all active:scale-95 whitespace-nowrap animate-in fade-in telemetry-num ${convoySpreadData.state === 'separated'
            ? isLight ? 'bg-rose-50/95 border-rose-400 text-rose-900 animate-pulse' : 'bg-rose-950/95 border-rose-500 text-rose-200 animate-pulse shadow-rose-950/60'
            : convoySpreadData.state === 'stretched'
              ? isLight ? 'bg-amber-50/95 border-amber-400 text-amber-900' : 'bg-amber-950/95 border-amber-500/70 text-amber-200 shadow-amber-950/40'
              : isLight ? 'bg-white/95 border-emerald-400 text-slate-900' : 'bg-slate-950/95 border-emerald-500/60 text-white shadow-emerald-950/30'
            }`}
          title="Tap to fit all convoy riders into map view"
        >
          <span className={`w-2 h-2 rounded-full shrink-0 ${convoySpreadData.state === 'separated'
            ? 'bg-rose-500 animate-ping'
            : convoySpreadData.state === 'stretched'
              ? 'bg-amber-500'
              : 'bg-emerald-500'
            }`} />
          {convoySpreadData.state === 'separated' ? (
            <span>
              <span className={`font-black ${isLight ? 'text-rose-700' : 'text-rose-400'}`}>PACK SPREAD</span>
              <span className="mx-1 text-slate-400">•</span>
              <span>{convoySpreadData.farthestMember.name} {formatCrewMeters(convoySpreadData.maxDist)} behind</span>
            </span>
          ) : convoySpreadData.state === 'stretched' ? (
            <span>
              <span className={`font-black ${isLight ? 'text-amber-800' : 'text-amber-400'}`}>CONVOY STRETCHED</span>
              <span className="mx-1 text-slate-400">•</span>
              <span>{convoySpreadData.totalRiders} riders · {formatCrewMeters(convoySpreadData.maxDist)}</span>
            </span>
          ) : (
            <span>
              <span className={`font-black ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>CONVOY TIGHT</span>
              <span className="mx-1 text-slate-400">•</span>
              <span>{convoySpreadData.totalRiders} riders · {formatCrewMeters(convoySpreadData.maxDist)}</span>
            </span>
          )}
        </button>
      )}

      {/* 5. CREW EVENT NOTIFICATION TOAST (Join / Leave / Host Closed) */}
      {isOnRadar && crewNotification && (
        <div className="pointer-events-auto w-full sm:max-w-sm animate-in slide-in-from-top-2 duration-200">
          <div className={`p-2.5 rounded-xl backdrop-blur-md border shadow-xl flex items-center justify-between gap-2 font-sans text-xs ${crewNotification.type === 'join'
            ? isLight ? 'bg-emerald-50/95 border-emerald-400 text-emerald-900' : 'bg-emerald-950/92 border-emerald-500/60 text-emerald-200 shadow-emerald-950/40'
            : crewNotification.type === 'leave'
              ? isLight ? 'bg-white/95 border-slate-300 text-slate-800' : 'bg-slate-900/92 border-slate-700 text-slate-300 shadow-black/40'
              : isLight ? 'bg-cyan-50/95 border-cyan-400 text-cyan-900' : 'bg-cyan-950/92 border-cyan-500/60 text-cyan-200 shadow-cyan-950/40'
            }`}>
            <span className="font-bold truncate">{crewNotification.text}</span>
            {onDismissCrewNotification && (
              <button
                type="button"
                onClick={onDismissCrewNotification}
                aria-label="Dismiss notification"
                className={`p-0.5 cursor-pointer ${isLight ? 'text-slate-500 hover:text-slate-900' : 'text-slate-400 hover:text-white'}`}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* 6. 1-TAP FOLLOW SQUAD LEADER PILL (WHEN NOT TRAILING) */}
      {isOnRadar && !trailedRiderId && squadLeader && squadLeader.riderId !== 'me' && (
        <button
          type="button"
          onClick={() => {
            triggerHaptic(30);
            onTrailRider?.(squadLeader.riderId);
            speakAlert(`Now trailing ride leader ${squadLeader.name}`);
          }}
          className={`pointer-events-auto px-3.5 py-1.5 rounded-full border font-sans text-xs font-black shadow-xl flex items-center gap-1.5 cursor-pointer transition-all active:scale-95 backdrop-blur-md animate-in slide-in-from-top-1 duration-150 telemetry-num ${isLight
            ? 'bg-white/95 hover:bg-amber-50 border-amber-400 text-amber-800'
            : 'bg-slate-950/92 hover:bg-slate-900 border-amber-500/70 text-amber-300'
            }`}
        >
          <Crown className="w-3.5 h-3.5 shrink-0" />
          <span>Follow Leader ({squadLeader.name})</span>
          {squadLeader.distanceFromMeMeters !== undefined && (
            <span className={`text-[10px] px-1.5 rounded ${isLight ? 'text-amber-800 bg-amber-100' : 'text-amber-300 bg-amber-500/20'
              }`}>
              {formatCrewMeters(squadLeader.distanceFromMeMeters)}
            </span>
          )}
        </button>
      )}

      {/* 6B. CLAIM RIDE LEAD PILL (When squad has members & no active lead assigned) */}
      {isOnRadar && !squadLeader && !isHost && members.some(m => m.isOnline !== false) && onClaimSquadLeader && (
        <button
          type="button"
          onClick={() => {
            triggerHaptic(30);
            onClaimSquadLeader();
          }}
          className={`pointer-events-auto px-3.5 py-1.5 rounded-full border font-sans text-xs font-black shadow-xl flex items-center gap-1.5 cursor-pointer transition-all active:scale-95 backdrop-blur-md animate-in slide-in-from-top-1 duration-150 ${isLight
            ? 'bg-white/95 hover:bg-amber-50 border-amber-400 text-amber-800'
            : 'bg-slate-950/92 hover:bg-slate-900 border-amber-500/60 text-amber-300'
            }`}
          title="Designate yourself as Ride Lead for this squad"
        >
          <Crown className="w-3.5 h-3.5 shrink-0" />
          <span>Claim Ride Lead</span>
        </button>
      )}
    </div>
  );
};
