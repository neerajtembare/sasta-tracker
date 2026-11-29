import React, { lazy, Suspense } from 'react';
import type { AnalysisSubTab } from '../../App';
import { AppTheme, PitStop, RideAnalysis, TrackPoint, UnitSystem } from '../../types';
import { CrashEvent } from '../../utils/crashDetection';
import { BackgroundTrackingMode, StartupScreen } from '../../utils/riderProfile';
import { CrashAlertModal } from '../CrashAlertModal';
import { DownloadAppModal } from '../DownloadAppModal';
import { FirstLaunchNameModal } from '../FirstLaunchNameModal';
import { PermissionsModal } from '../PermissionsModal';
import { RideCalibrationModal } from '../RideCalibrationModal';
import { RideDetailsEditorModal } from '../RideDetailsEditorModal';
import { SoloRideStartModal } from '../SoloRideStartModal';
import { StopEditorModal } from '../StopEditorModal';

const GarageModal = lazy(() => import('../GarageModal').then(m => ({ default: m.GarageModal })));
const TrackComparisonModal = lazy(() => import('../TrackComparisonModal').then(m => ({ default: m.TrackComparisonModal })));
const CloudSyncModal = lazy(() => import('../CloudSyncModal').then(m => ({ default: m.CloudSyncModal })));
const RideStoryModal = lazy(() => import('../RideStoryModal').then(m => ({ default: m.RideStoryModal })));
const RideReportModal = lazy(() => import('../RideReportModal').then(m => ({ default: m.RideReportModal })));
const RideDiagnosticsModal = lazy(() => import('../RideDiagnosticsModal').then(m => ({ default: m.RideDiagnosticsModal })));
const RiderProfileModal = lazy(() => import('../RiderProfileModal').then(m => ({ default: m.RiderProfileModal })));
const GoogleMapsImportModal = lazy(() => import('../GoogleMapsImportModal').then(m => ({ default: m.GoogleMapsImportModal })));

interface AppModalHostProps {
  theme: AppTheme;
  unitSystem: UnitSystem;
  analysis: RideAnalysis | null;
  stopToEdit: PitStop | null;
  defaultStopPoint: TrackPoint | null;
  isGarageOpen: boolean;
  isCompareModalOpen: boolean;
  isCloudSyncOpen: boolean;
  isStopEditorOpen: boolean;
  isRideNameEditorOpen: boolean;
  isCalibrationOpen: boolean;
  isShareModalOpen: boolean;
  isReportModalOpen: boolean;
  isDiagnosticsOpen: boolean;
  isDownloadModalOpen: boolean;
  isPermissionsModalOpen: boolean;
  isSoloRideModalOpen: boolean;
  isProfileModalOpen: boolean;
  isGoogleMapsModalOpen: boolean;
  crashModalEvent: CrashEvent | null;
  deferredInstallPrompt: any;
  sharedIntentText: string | null;
  backgroundMode: BackgroundTrackingMode;
  riderName: string;
  bikeModel?: string;
  myColor: string;
  isOnRadar: boolean;
  isCrewConnected: boolean;
  isTrackingActive: boolean;
  roomCode: string;
  myLocation: { lat: number; lon: number } | null;
  mountMode: 'handlebar' | 'pocket';
  mountOrientation: 'auto' | 'portrait' | 'landscape';
  isVoiceBlastMuted: boolean;
  onCloseGarage: () => void;
  onCloseCompare: () => void;
  onCloseCloudSync: () => void;
  onCloseStopEditor: () => void;
  onCloseRideNameEditor: () => void;
  onCloseCalibration: () => void;
  onCloseShareModal: () => void;
  onCloseReportModal: () => void;
  onCloseDiagnostics: () => void;
  onCloseDownloadModal: () => void;
  onClosePermissionsModal: () => void;
  onCloseSoloRideModal: () => void;
  onCloseProfileModal: () => void;
  onCloseGoogleMapsModal: () => void;
  onClearSharedIntentText: () => void;
  onFileLoaded: (gpxText: string, fileName?: string, rideId?: string | null) => void;
  onLoadSample: () => void;
  onCloseTrack: () => void;
  onOpenCompare: () => void;
  onOpenCloudSync: () => void;
  onOpenPermissions: () => void;
  onOpenDownloadApp: () => void;
  onOpenFaq: () => void;
  onSaveStop: (savedStop: PitStop) => void;
  onDeleteStop: (stopId: string) => void;
  onSaveRideName: (newName: string) => void;
  onSaveCalibration: (calib: {
    userDistanceOverrideKm?: number | null;
    bikeModel?: string;
    fuelMileageKmpl?: number;
    fuelPricePerLiter?: number;
    customFuelLiters?: number | null;
    userNotes?: string;
  }) => void;
  onSetFocusedCoordinate: (coord: { lat: number; lon: number; label?: string } | null) => void;
  onSetAnalysisSubTab: (subTab: AnalysisSubTab) => void;
  onSetScrubIndex: (idx: number | null) => void;
  onTriggerPwaInstall: () => void;
  onCancelCrashSos: () => void;
  onConfirmCrashSos: () => void;
  onSaveRiderProfile: (name: string, bike?: string, color?: string) => void;
  onSetBackgroundMode: (mode: BackgroundTrackingMode) => void;
  onStartSoloRideWithOptions: (options: { mountMode: 'handlebar' | 'pocket'; view: 'map' | 'cockpit' }) => void;
  onStartGpsTracking: () => void;
  onToggleRadar: (enable: boolean) => void;
  onJoinRoom: (code: string) => void;
  onSetMountOrientation: (orient: 'auto' | 'portrait' | 'landscape') => void;
  onToggleVoiceBlastMuted: () => void;
  onToggleTheme: () => void;
  onStartupScreenChanged: (screen: StartupScreen) => void;
  onRouteGeneratedFromGoogleMaps: (route: RideAnalysis, shouldBroadcastToCrew: boolean) => void;
}

export const AppModalHost: React.FC<AppModalHostProps> = props => {
  const {
    theme,
    unitSystem,
    analysis,
    stopToEdit,
    defaultStopPoint,
    isGarageOpen,
    isCompareModalOpen,
    isCloudSyncOpen,
    isStopEditorOpen,
    isRideNameEditorOpen,
    isCalibrationOpen,
    isShareModalOpen,
    isReportModalOpen,
    isDiagnosticsOpen,
    isDownloadModalOpen,
    isPermissionsModalOpen,
    isSoloRideModalOpen,
    isProfileModalOpen,
    isGoogleMapsModalOpen,
    crashModalEvent,
    deferredInstallPrompt,
    sharedIntentText,
    backgroundMode,
    riderName,
    bikeModel = '',
    myColor,
    isOnRadar,
    isCrewConnected,
    isTrackingActive,
    roomCode,
    myLocation,
    mountMode,
    mountOrientation,
    isVoiceBlastMuted,
    onCloseGarage,
    onCloseCompare,
    onCloseCloudSync,
    onCloseStopEditor,
    onCloseRideNameEditor,
    onCloseCalibration,
    onCloseShareModal,
    onCloseReportModal,
    onCloseDiagnostics,
    onCloseDownloadModal,
    onClosePermissionsModal,
    onCloseSoloRideModal,
    onCloseProfileModal,
    onCloseGoogleMapsModal,
    onClearSharedIntentText,
    onFileLoaded,
    onLoadSample,
    onCloseTrack,
    onOpenCompare,
    onOpenCloudSync,
    onOpenPermissions,
    onOpenDownloadApp,
    onOpenFaq,
    onSaveStop,
    onDeleteStop,
    onSaveRideName,
    onSaveCalibration,
    onSetFocusedCoordinate,
    onSetAnalysisSubTab,
    onSetScrubIndex,
    onTriggerPwaInstall,
    onCancelCrashSos,
    onConfirmCrashSos,
    onSaveRiderProfile,
    onSetBackgroundMode,
    onStartSoloRideWithOptions,
    onStartGpsTracking,
    onToggleRadar,
    onJoinRoom,
    onSetMountOrientation,
    onToggleVoiceBlastMuted,
    onToggleTheme,
    onStartupScreenChanged,
    onRouteGeneratedFromGoogleMaps,
  } = props;

  return (
    <>
      {isGarageOpen && (
        <Suspense fallback={null}>
          <GarageModal
            isOpen={isGarageOpen}
            onClose={onCloseGarage}
            currentAnalysis={analysis}
            onSelectRide={(gpxText, name, id) => {
              onFileLoaded(gpxText, name, id);
            }}
            onLoadSample={onLoadSample}
            onCloseTrack={onCloseTrack}
            onOpenCompare={onOpenCompare}
            onOpenCloudSync={onOpenCloudSync}
            theme={theme}
          />
        </Suspense>
      )}

      {isCompareModalOpen && (
        <Suspense fallback={null}>
          <TrackComparisonModal
            isOpen={isCompareModalOpen}
            onClose={onCloseCompare}
            currentAnalysis={analysis}
            theme={theme}
          />
        </Suspense>
      )}

      {isCloudSyncOpen && (
        <Suspense fallback={null}>
          <CloudSyncModal
            isOpen={isCloudSyncOpen}
            onClose={onCloseCloudSync}
            theme={theme}
          />
        </Suspense>
      )}

      {analysis && (
        <StopEditorModal
          isOpen={isStopEditorOpen}
          onClose={onCloseStopEditor}
          stopToEdit={stopToEdit}
          onSaveStop={onSaveStop}
          onDeleteStop={onDeleteStop}
          defaultPoint={defaultStopPoint}
          totalDistanceKm={analysis.totalDistanceKm}
          theme={theme}
        />
      )}

      {analysis && (
        <RideDetailsEditorModal
          isOpen={isRideNameEditorOpen}
          onClose={onCloseRideNameEditor}
          currentName={analysis.name}
          onSaveName={onSaveRideName}
          theme={theme}
        />
      )}

      {analysis && (
        <RideCalibrationModal
          isOpen={isCalibrationOpen}
          onClose={onCloseCalibration}
          analysis={analysis}
          onSaveCalibration={onSaveCalibration}
          theme={theme}
        />
      )}

      {analysis && isShareModalOpen && (
        <Suspense fallback={null}>
          <RideStoryModal
            isOpen={isShareModalOpen}
            onClose={onCloseShareModal}
            analysis={analysis}
            theme={theme}
          />
        </Suspense>
      )}

      {analysis && isReportModalOpen && (
        <Suspense fallback={null}>
          <RideReportModal
            isOpen={isReportModalOpen}
            onClose={onCloseReportModal}
            analysis={analysis}
            theme={theme}
          />
        </Suspense>
      )}

      {analysis && isDiagnosticsOpen && (
        <Suspense fallback={null}>
          <RideDiagnosticsModal
            isOpen={isDiagnosticsOpen}
            onClose={onCloseDiagnostics}
            analysis={analysis}
            theme={theme}
            onSelectCoordinate={(lat, lon, label) => {
              onSetFocusedCoordinate({ lat, lon, label });
              onSetAnalysisSubTab('map');
            }}
            onScrubToIndex={idx => {
              onSetScrubIndex(idx);
              onSetAnalysisSubTab('map');
            }}
          />
        </Suspense>
      )}

      <DownloadAppModal
        isOpen={isDownloadModalOpen}
        onClose={onCloseDownloadModal}
        theme={theme}
        deferredInstallPrompt={deferredInstallPrompt}
        onInstallPwaPrompt={onTriggerPwaInstall}
      />

      <CrashAlertModal
        isOpen={crashModalEvent !== null}
        crashEvent={crashModalEvent}
        onCancel={onCancelCrashSos}
        onConfirmSos={onConfirmCrashSos}
        unitSystem={unitSystem}
        theme={theme}
      />

      <FirstLaunchNameModal
        currentName={riderName}
        currentBike={bikeModel}
        currentColor={myColor}
        onSaveProfile={onSaveRiderProfile}
        theme={theme}
      />

      <PermissionsModal
        isOpen={isPermissionsModalOpen}
        onClose={onClosePermissionsModal}
        theme={theme}
        onApplyBackgroundMode={onSetBackgroundMode}
      />

      <SoloRideStartModal
        isOpen={isSoloRideModalOpen}
        onClose={onCloseSoloRideModal}
        onStartSoloRide={onStartSoloRideWithOptions}
        currentMountMode={mountMode}
        theme={theme}
      />

      {isProfileModalOpen && (
        <Suspense fallback={null}>
          <RiderProfileModal
            isOpen={isProfileModalOpen}
            onClose={onCloseProfileModal}
            riderName={riderName}
            bikeModel={bikeModel}
            myColor={myColor}
            isOnRadar={isOnRadar}
            onToggleRadar={() => {
              const turningOn = !isOnRadar;
              if (turningOn && !isTrackingActive) {
                onStartGpsTracking();
              }
              onToggleRadar(turningOn);
            }}
            roomCode={roomCode}
            onJoinRoom={onJoinRoom}
            myLocation={myLocation}
            activeRoute={analysis}
            gpsMountOrientation={mountOrientation}
            onSetMountOrientation={onSetMountOrientation}
            backgroundMode={backgroundMode}
            onSetBackgroundMode={onSetBackgroundMode}
            isVoiceBlastMuted={isVoiceBlastMuted}
            onToggleVoiceBlastMuted={onToggleVoiceBlastMuted}
            onSaveProfile={onSaveRiderProfile}
            theme={theme}
            onToggleTheme={onToggleTheme}
            onOpenCloudSync={onOpenCloudSync}
            onOpenPermissions={onOpenPermissions}
            onOpenDownloadApp={onOpenDownloadApp}
            onOpenFaq={onOpenFaq}
            onStartupScreenChanged={onStartupScreenChanged}
          />
        </Suspense>
      )}

      {isGoogleMapsModalOpen && (
        <Suspense fallback={null}>
          <GoogleMapsImportModal
            isOpen={isGoogleMapsModalOpen}
            onClose={() => {
              onCloseGoogleMapsModal();
              onClearSharedIntentText();
            }}
            myLocation={myLocation}
            onRouteGenerated={onRouteGeneratedFromGoogleMaps}
            theme={theme}
            unitSystem={unitSystem}
            isCrewConnected={isCrewConnected}
            initialSharedText={sharedIntentText}
          />
        </Suspense>
      )}
    </>
  );
};
