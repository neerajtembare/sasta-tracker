import React, { lazy, Suspense } from 'react';
import {
  Activity,
  BarChart3,
  Bike as BikeIcon,
  History,
  Map as MapIcon,
  Navigation,
  Play,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import type { AnalysisSubTab, AppTab } from '../../App';
import { GroupMemberInfo } from '../../hooks/useGroupRide';
import { AppTheme, PitStop, RideAnalysis, UnitSystem } from '../../types';
import { getGarageRides, SavedRide } from '../../utils/storage';
import { formatDurationSummary } from '../../utils/units';
import { CorneringProfileCard } from '../CorneringProfileCard';
import { ErrorBoundary } from '../ErrorBoundary';
import { HeroScrubPoint, HeroTelemetry } from '../HeroTelemetry';
import { JourneyTimeline } from '../JourneyTimeline';
import { RideInsightsCard } from '../RideInsightsCard';
import { SpeedTrapsAndSectors } from '../SpeedTrapsAndSectors';
import { SpeedZoneHistogram } from '../SpeedZoneHistogram';

const MapViewer = lazy(() => import('../MapViewer').then(m => ({ default: m.MapViewer })));
const TelemetryCharts = lazy(() => import('../TelemetryCharts').then(m => ({ default: m.TelemetryCharts })));

interface AppAnalysisViewProps {
  analysis: RideAnalysis | null;
  analysisSubTab: AnalysisSubTab;
  scrubIndex: number | null;
  activeScrubPoint: HeroScrubPoint | null;
  focusedCoordinate: { lat: number; lon: number; label?: string } | null;
  currentRideId: string | null;
  theme: AppTheme;
  unitSystem: UnitSystem;
  groupMembers: GroupMemberInfo[];
  onSetCurrentTab: (tab: AppTab) => void;
  onSetAnalysisSubTab: (subTab: AnalysisSubTab) => void;
  onSetScrubIndex: (idx: number | null) => void;
  onSetFocusedCoordinate: (coord: { lat: number; lon: number; label?: string } | null) => void;
  onOpenGarage: () => void;
  onFileLoaded: (gpxText: string, fileName?: string, rideId?: string | null) => void;
  onTriggerUpload: () => void;
  onLoadSample: () => void;
  onCloseTrack: () => void;
  onOpenEditName: () => void;
  onOpenAddStop: () => void;
  onOpenEditStop: (stop: PitStop) => void;
  onDeleteStop: (stopId: string) => void;
  onOpenShare: () => void;
  onOpenReport: () => void;
  onOpenCompare: () => void;
  onOpenDiagnostics: () => void;
  onOpenCalibration: () => void;
  onSaveToGarage: () => void;
}

export const AppAnalysisView: React.FC<AppAnalysisViewProps> = ({
  analysis,
  analysisSubTab,
  scrubIndex,
  activeScrubPoint,
  focusedCoordinate,
  currentRideId,
  theme,
  unitSystem,
  groupMembers,
  onSetCurrentTab,
  onSetAnalysisSubTab,
  onSetScrubIndex,
  onSetFocusedCoordinate,
  onOpenGarage,
  onFileLoaded,
  onTriggerUpload,
  onLoadSample,
  onCloseTrack,
  onOpenEditName,
  onOpenAddStop,
  onOpenEditStop,
  onDeleteStop,
  onOpenShare,
  onOpenReport,
  onOpenCompare,
  onOpenDiagnostics,
  onOpenCalibration,
  onSaveToGarage,
}) => {
  const isLight = theme === 'light';

  if (!analysis) {
    const savedRides: SavedRide[] = getGarageRides();
    return (
      <div className="max-w-2xl mx-auto space-y-4 animate-in fade-in duration-300">
        <div
          className={`p-4 sm:p-5 rounded-3xl border shadow-lg space-y-4 ${
            isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-[#0d131a] border-[#1e2a38] text-white'
          }`}
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div
                className={`w-10 h-10 rounded-2xl border flex items-center justify-center shrink-0 ${
                  isLight ? 'bg-sky-50 border-sky-200 text-sky-700' : 'bg-sky-500/15 border-sky-500/30 text-sky-400'
                }`}
              >
                <BarChart3 className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-heading font-black text-base uppercase tracking-wider">My Rides Library</h2>
                <p className={`text-[11px] font-sans ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                  Tap any recorded ride to open speed curves, corner lean, and GPX map
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenGarage}
              className={`px-3 py-1.5 rounded-xl border text-xs font-bold cursor-pointer shrink-0 ${
                isLight
                  ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
              }`}
            >
              Garage &amp; Backups
            </button>
          </div>

          {savedRides.length > 0 ? (
            <div className="space-y-2">
              {savedRides.map(r => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onFileLoaded(r.gpxContent, r.name, r.id)}
                  className={`w-full text-left p-3.5 rounded-2xl border flex items-center justify-between gap-3 cursor-pointer transition-all active:scale-[0.99] ${
                    isLight
                      ? 'bg-slate-50 hover:bg-sky-50 border-slate-200 hover:border-sky-300 text-slate-900'
                      : 'bg-[#131b24] hover:bg-[#19232f] border-[#1e2a38] hover:border-sky-500/40 text-white'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                        isLight ? 'bg-white border-slate-200 text-sky-700' : 'bg-sky-500/10 border-sky-500/30 text-sky-400'
                      }`}
                    >
                      <Navigation className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="font-bold text-xs truncate">{r.name}</div>
                      <div className={`text-[11px] flex items-center gap-1.5 flex-wrap telemetry-num ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
                        <span>{r.distanceKm.toFixed(1)} km</span>
                        {r.durationSeconds ? (
                          <>
                            <span>•</span>
                            <span>{formatDurationSummary(r.durationSeconds)}</span>
                          </>
                        ) : null}
                        <span>•</span>
                        <span className={isLight ? 'text-rose-700 font-bold' : 'text-rose-400 font-bold'}>
                          Max {Math.round(r.maxSpeedKmh)} km/h
                        </span>
                        <span>•</span>
                        <span>{r.date}</span>
                      </div>
                    </div>
                  </div>
                  <Play className={`w-4 h-4 shrink-0 ${isLight ? 'text-sky-700' : 'text-sky-400'}`} />
                </button>
              ))}
            </div>
          ) : (
            <div
              className={`p-6 rounded-2xl border border-dashed text-center space-y-2 ${
                isLight ? 'bg-slate-50 border-slate-300 text-slate-600' : 'bg-black/30 border-slate-800 text-slate-400'
              }`}
            >
              <p className="font-bold text-xs">No saved rides in your Garage yet</p>
              <p className="text-[11px]">Record a ride from the Cockpit, import a GPX track, or try the demo route.</p>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={onTriggerUpload}
              className={`py-2.5 px-3 rounded-xl border font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer ${
                isLight
                  ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-800'
                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
              }`}
            >
              <UploadCloud className="w-4 h-4" />
              <span>Import GPX</span>
            </button>
            <button
              type="button"
              onClick={onLoadSample}
              className={`py-2.5 px-3 rounded-xl border font-bold text-xs flex items-center justify-center gap-1.5 cursor-pointer ${
                isLight
                  ? 'bg-cyan-50 hover:bg-cyan-100 border-cyan-300 text-cyan-800'
                  : 'bg-cyan-500/15 hover:bg-cyan-500/25 border-cyan-500/40 text-cyan-300'
              }`}
            >
              <Sparkles className="w-4 h-4" />
              <span>Explore Demo Ride</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <ErrorBoundary theme={theme} sectionLabel="Ride Telemetry" onResetToHome={() => onSetCurrentTab('home')}>
      <div className="space-y-4 animate-in fade-in duration-300">
        {/* Single Slim Contextual Header Strip */}
        <div
          className={`px-3 py-2 rounded-xl border flex items-center justify-between gap-2 text-xs font-sans shadow-xs ${
            isLight ? 'bg-white border-slate-200 text-slate-800' : 'bg-[#0d131a] border-[#1e2a38] text-slate-200'
          }`}
        >
          <button
            type="button"
            onClick={onCloseTrack}
            className={`px-2.5 py-1 rounded-lg border font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
              isLight
                ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-sky-700'
                : 'bg-[#131b24] hover:bg-[#1a2530] border-[#1e2a38] text-sky-400'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            <span>All Saved Rides</span>
          </button>

          <button
            type="button"
            onClick={onTriggerUpload}
            className={`px-2.5 py-1 rounded-lg border font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
              isLight
                ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700'
                : 'bg-[#131b24] hover:bg-[#1a2530] border-[#1e2a38] text-slate-300'
            }`}
          >
            <UploadCloud className="w-3.5 h-3.5" />
            <span>Import GPX</span>
          </button>
        </div>

        {/* Hero Metrics Bar with Edit Ride Name, Calibration & Share Story */}
        <HeroTelemetry
          analysis={analysis}
          activeScrubPoint={activeScrubPoint}
          onEditRideName={onOpenEditName}
          onOpenStops={onOpenAddStop}
          onOpenShare={onOpenShare}
          onOpenReport={onOpenReport}
          onOpenCompare={onOpenCompare}
          onOpenDiagnostics={onOpenDiagnostics}
          onSaveToGarage={onSaveToGarage}
          isSavedInGarage={currentRideId !== null}
          theme={theme}
          unitSystem={unitSystem}
        />

        {/* Sticky Segmented Sub-Tab Switcher */}
        <div
          className={`sticky top-[calc(var(--safe-top,0px)+3.5rem)] z-30 py-2 -mx-3 px-3 sm:-mx-6 sm:px-6 backdrop-blur-md transition-colors ${
            isLight ? 'bg-slate-100/90' : 'bg-[#080c10]/90'
          }`}
        >
          <div
            className={`grid grid-cols-4 items-center p-1 rounded-xl border text-[11px] sm:text-xs font-mono font-bold shadow-md gap-1 ${
              isLight ? 'bg-white border-slate-200 text-slate-600' : 'bg-[#0d131a] border-[#1e2a38] text-[#8f9ca8]'
            }`}
          >
            <button
              onClick={() => onSetAnalysisSubTab('map')}
              className={`flex items-center justify-center gap-1 sm:gap-1.5 py-2 px-1.5 sm:px-3 rounded-lg transition-all cursor-pointer whitespace-nowrap min-w-0 ${
                analysisSubTab === 'map'
                  ? 'bg-sky-500 text-slate-950 shadow-sm font-black'
                  : isLight ? 'hover:bg-slate-100 text-slate-700' : 'hover:bg-[#15202b] text-slate-300'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Map</span>
            </button>

            <button
              onClick={() => onSetAnalysisSubTab('telemetry')}
              className={`flex items-center justify-center gap-1 sm:gap-1.5 py-2 px-1.5 sm:px-3 rounded-lg transition-all cursor-pointer whitespace-nowrap min-w-0 ${
                analysisSubTab === 'telemetry'
                  ? 'bg-sky-500 text-slate-950 shadow-sm font-black'
                  : isLight ? 'hover:bg-slate-100 text-slate-700' : 'hover:bg-[#15202b] text-slate-300'
              }`}
            >
              <Activity className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden truncate">Speed</span>
              <span className="hidden sm:inline truncate">Speed &amp; Lean</span>
            </button>

            <button
              onClick={() => onSetAnalysisSubTab('timeline')}
              className={`flex items-center justify-center gap-1 sm:gap-1.5 py-2 px-1.5 sm:px-3 rounded-lg transition-all cursor-pointer whitespace-nowrap relative min-w-0 ${
                analysisSubTab === 'timeline'
                  ? 'bg-sky-500 text-slate-950 shadow-sm font-black'
                  : isLight ? 'hover:bg-slate-100 text-slate-700' : 'hover:bg-[#15202b] text-slate-300'
              }`}
            >
              <History className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden truncate">Stops</span>
              <span className="hidden sm:inline truncate">Timeline</span>
              {analysis.pitStops.length > 0 && (
                <span
                  className={`px-1 py-0.5 rounded-full text-[9px] font-bold shrink-0 ${
                    analysisSubTab === 'timeline'
                      ? 'bg-slate-950 text-sky-400'
                      : isLight
                        ? 'bg-amber-50 text-amber-800 border border-amber-300'
                        : 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                  }`}
                >
                  {analysis.pitStops.length}
                </span>
              )}
            </button>

            <button
              onClick={() => onSetAnalysisSubTab('bike')}
              className={`flex items-center justify-center gap-1 sm:gap-1.5 py-2 px-1.5 sm:px-3 rounded-lg transition-all cursor-pointer whitespace-nowrap min-w-0 ${
                analysisSubTab === 'bike'
                  ? 'bg-sky-500 text-slate-950 shadow-sm font-black'
                  : isLight ? 'hover:bg-slate-100 text-slate-700' : 'hover:bg-[#15202b] text-slate-300'
              }`}
            >
              <BikeIcon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Insights</span>
            </button>
          </div>
        </div>

        {/* SUB-TAB 1: Map Route & Scrubber View */}
        {analysisSubTab === 'map' && (
          <div className="space-y-4 animate-in fade-in duration-200">
            <Suspense fallback={null}>
              <MapViewer
                analysis={analysis}
                scrubIndex={scrubIndex}
                onScrubChange={onSetScrubIndex}
                onEditStop={onOpenEditStop}
                focusedCoordinate={focusedCoordinate}
                theme={theme}
                onOpenDiagnostics={onOpenDiagnostics}
                groupMembers={groupMembers}
              />
            </Suspense>
          </div>
        )}

        {/* SUB-TAB 2: Telemetry, Lean Profile & Histograms */}
        {analysisSubTab === 'telemetry' && (
          <div className="space-y-4 sm:space-y-6 animate-in fade-in duration-200">
            <CorneringProfileCard analysis={analysis} theme={theme} />
            <SpeedZoneHistogram analysis={analysis} theme={theme} />
            <Suspense fallback={null}>
              <TelemetryCharts
                analysis={analysis}
                scrubIndex={scrubIndex}
                onScrubChange={onSetScrubIndex}
                theme={theme}
                unitSystem={unitSystem}
              />
            </Suspense>
          </div>
        )}

        {/* SUB-TAB 3: Chronological Journey Timeline & Strava Splits */}
        {analysisSubTab === 'timeline' && (
          <div className="space-y-4 sm:space-y-6 animate-in fade-in duration-200">
            <JourneyTimeline
              analysis={analysis}
              onSelectCoordinate={(lat, lon, label) => {
                onSetFocusedCoordinate({ lat, lon, label });
                onSetAnalysisSubTab('map');
              }}
              onOpenAddStop={onOpenAddStop}
              onEditStop={onOpenEditStop}
              onDeleteStop={onDeleteStop}
              theme={theme}
            />

            <SpeedTrapsAndSectors
              analysis={analysis}
              onSelectCoordinate={(lat, lon, label) => {
                onSetFocusedCoordinate({ lat, lon, label });
                onSetAnalysisSubTab('map');
              }}
              onOpenAddStop={onOpenAddStop}
              onEditStop={onOpenEditStop}
              onDeleteStop={onDeleteStop}
              theme={theme}
              unitSystem={unitSystem}
            />
          </div>
        )}

        {/* SUB-TAB 4: Motorcycle Machine & Fuel Economics */}
        {analysisSubTab === 'bike' && (
          <div className="space-y-4 sm:space-y-6 animate-in fade-in duration-200">
            <RideInsightsCard
              analysis={analysis}
              onOpenCalibration={onOpenCalibration}
              theme={theme}
            />
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
};
