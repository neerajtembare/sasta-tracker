import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Mic, X, Volume2, Radio } from 'lucide-react';
import { pttRecorder, VoiceRecordingResult } from '../../platform/voiceBlast';
import { triggerHaptic } from '../../platform/audioChimes';
import { ActiveVoiceBlast } from './useGroupRide';
import { requestNativeMicrophonePermission } from '../../platform/nativeKeepAlive';
import { AppTheme } from '../../shared/types';

interface VoiceBlastPttButtonProps {
  onSendVoiceBlast: (audioBase64: string, durationMs: number, mimeType?: string) => void;
  disabled?: boolean;
  className?: string;
  compact?: boolean;
  theme?: AppTheme;
}

export const VoiceBlastPttButton: React.FC<VoiceBlastPttButtonProps> = ({
  onSendVoiceBlast,
  disabled = false,
  className = '',
  compact = false,
  theme = 'dark',
}) => {
  const isLight = theme === 'light';
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [micError, setMicError] = useState<string | null>(null);

  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const micErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pressStartTimeRef = useRef<number>(0);
  const activePointerIdRef = useRef<number | null>(null);
  const releaseCleanupRef = useRef<(() => void) | null>(null);
  const isRecordingRef = useRef(false);
  const isStartingRef = useRef(false);
  const pendingCancelRef = useRef(false);
  const isMountedRef = useRef(true);

  isRecordingRef.current = isRecording;

  // Clear timer, global pointer listener, and abort any active capture on unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      pendingCancelRef.current = true;
      if (releaseCleanupRef.current) {
        releaseCleanupRef.current();
        releaseCleanupRef.current = null;
      }
      if (timerRef.current) clearInterval(timerRef.current);
      if (micErrorTimerRef.current) clearTimeout(micErrorTimerRef.current);
      if (pttRecorder.recording) {
        pttRecorder.cancel();
      }
    };
  }, []);

  const handleStartRecording = useCallback(async () => {
    if (disabled || isRecordingRef.current || isStartingRef.current) return;
    isStartingRef.current = true;
    pendingCancelRef.current = false;
    setMicError(null);
    if (micErrorTimerRef.current) {
      clearTimeout(micErrorTimerRef.current);
      micErrorTimerRef.current = null;
    }

    try {
      await requestNativeMicrophonePermission();
      if (!isMountedRef.current || pendingCancelRef.current) {
        return;
      }

      const started = await pttRecorder.start((result: VoiceRecordingResult) => {
        // Auto-stop at 8s limit
        if (isMountedRef.current) {
          setIsRecording(false);
        }
        isRecordingRef.current = false;
        if (timerRef.current) {
          clearInterval(timerRef.current);
          timerRef.current = null;
        }
        if (result && result.audioBase64) {
          onSendVoiceBlast(result.audioBase64, result.durationMs, result.mimeType);
        }
      });

      if (!isMountedRef.current || pendingCancelRef.current) {
        if (started) pttRecorder.cancel();
        return;
      }

      if (started) {
        isRecordingRef.current = true;
        setIsRecording(true);
        setRecordSeconds(0);
        if (timerRef.current) clearInterval(timerRef.current);
        timerRef.current = setInterval(() => {
          setRecordSeconds(s => s + 1);
        }, 1000);
      }
    } catch (err: any) {
      console.warn('Microphone start error:', err);
      isRecordingRef.current = false;
      if (isMountedRef.current) {
        setIsRecording(false);
        const isDenied = err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError';
        setMicError(isDenied ? 'Mic access denied. Please allow microphone permission in phone settings.' : 'Could not access mic.');
        triggerHaptic(50);
        micErrorTimerRef.current = setTimeout(() => {
          micErrorTimerRef.current = null;
          if (isMountedRef.current) setMicError(null);
        }, 4000);
      }
    } finally {
      isStartingRef.current = false;
    }
  }, [disabled, onSendVoiceBlast]);

  const handleStopAndSend = useCallback(async () => {
    if (isStartingRef.current && !isRecordingRef.current) {
      pendingCancelRef.current = true;
      return;
    }
    if (!isRecordingRef.current && !pttRecorder.recording) return;
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    isRecordingRef.current = false;
    setIsRecording(false);

    try {
      const result = await pttRecorder.stop();
      if (result && result.audioBase64) {
        onSendVoiceBlast(result.audioBase64, result.durationMs, result.mimeType);
      }
    } catch (err) {
      console.warn('Microphone stop error:', err);
    }
  }, [onSendVoiceBlast]);

  const handleCancel = useCallback((e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    pendingCancelRef.current = true;
    activePointerIdRef.current = null;
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    isRecordingRef.current = false;
    setIsRecording(false);
    pttRecorder.cancel();
    triggerHaptic(25);
  }, []);

  // Track pointerup/pointercancel globally while pressed so hold-to-talk still finishes
  // cleanly even when React swaps the idle button for the recording pill mid-hold
  const handlePointerDown = (e: React.PointerEvent) => {
    if (disabled || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (activePointerIdRef.current !== null) return;
    activePointerIdRef.current = e.pointerId;
    pressStartTimeRef.current = Date.now();

    if (typeof window !== 'undefined') {
      if (releaseCleanupRef.current) releaseCleanupRef.current();
      const pointerId = e.pointerId;
      const cleanup = () => {
        window.removeEventListener('pointerup', onWinPointerUp);
        window.removeEventListener('pointercancel', onWinPointerCancel);
        if (releaseCleanupRef.current === cleanup) {
          releaseCleanupRef.current = null;
        }
      };
      const onWinPointerUp = (upEvt: PointerEvent) => {
        if (upEvt.pointerId !== pointerId) return;
        cleanup();
        activePointerIdRef.current = null;
        const elapsed = Date.now() - pressStartTimeRef.current;
        if (elapsed >= 450 && (isRecordingRef.current || isStartingRef.current)) {
          handleStopAndSend();
        }
      };
      const onWinPointerCancel = (cancelEvt: PointerEvent) => {
        if (cancelEvt.pointerId !== pointerId) return;
        cleanup();
        activePointerIdRef.current = null;
        if (isStartingRef.current) {
          pendingCancelRef.current = true;
        }
      };
      window.addEventListener('pointerup', onWinPointerUp);
      window.addEventListener('pointercancel', onWinPointerCancel);
      releaseCleanupRef.current = cleanup;
    }

    if (!isRecordingRef.current && !isStartingRef.current) {
      handleStartRecording();
    }
  };

  // Keyboard activation fallback (mouse/touch uses unified Pointer Events above)
  const handleClick = (e: React.MouseEvent) => {
    if (e.detail !== 0) return;
    if (!isRecordingRef.current && !isStartingRef.current) {
      handleStartRecording();
    } else {
      handleStopAndSend();
    }
  };

  if (isRecording) {
    return (
      <div className={`relative flex items-center gap-1.5 animate-in fade-in zoom-in-95 duration-150 ${className}`}>
        {/* Active Recording Pill */}
        <button
          type="button"
          onClick={handleStopAndSend}
          className="h-9 px-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-mono text-xs font-black flex items-center gap-2 shadow-lg shadow-rose-900/50 ring-2 ring-rose-400 animate-pulse cursor-pointer transition-all active:scale-95"
          title="Tap to finish and broadcast voice blast to crew"
        >
          <span className="w-2.5 h-2.5 rounded-full bg-white animate-ping" />
          <Mic className="w-3.5 h-3.5 fill-current" />
          <span className="tabular-nums">0:0{Math.min(8, recordSeconds)} / 0:08</span>
          <span className="bg-rose-800/80 px-1.5 py-0.5 rounded text-[10px] uppercase font-bold tracking-wider">
            TAP SEND
          </span>
        </button>

        {/* Cancel Recording */}
        <button
          type="button"
          onClick={handleCancel}
          className="h-9 w-9 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-white flex items-center justify-center cursor-pointer transition-colors"
          title="Cancel Voice Note"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return (
    <div className={`relative inline-flex items-center ${className}`}>
      <button
        type="button"
        disabled={disabled}
        onClick={handleClick}
        onPointerDown={handlePointerDown}
        className={`rounded-xl font-mono text-xs font-black flex items-center gap-1.5 cursor-pointer shadow-md transition-all active:scale-95 select-none touch-none ${
          compact
            ? isLight
              ? 'h-8 px-2 sm:px-2.5 bg-cyan-50 hover:bg-cyan-100 border border-cyan-300 text-cyan-800'
              : 'h-8 px-2 sm:px-2.5 bg-cyan-500/20 hover:bg-cyan-500/35 border border-cyan-400/50 text-cyan-300'
            : 'h-9 px-3.5 bg-gradient-to-r from-cyan-500 to-sky-500 hover:from-cyan-400 hover:to-sky-400 text-slate-950 shadow-cyan-500/25'
        } ${disabled ? 'opacity-50 cursor-not-allowed' : ''}`}
        title="Push-to-Talk: Tap (or hold) to record up to 8s walkie-talkie voice note to Squad Intercom"
      >
        <Radio className="w-3.5 h-3.5 shrink-0" />
        <span>{compact ? 'PTT' : 'PTT Voice'}</span>
      </button>

      {/* Permission / Mic Error Toast */}
      {micError && (
        <div className="absolute bottom-full mb-2 left-1/2 -translate-x-1/2 z-50 p-2 rounded-xl bg-rose-950/95 border border-rose-500 text-rose-200 font-sans text-[11px] font-bold shadow-2xl whitespace-nowrap animate-in fade-in">
          {micError}
        </div>
      )}
    </div>
  );
};

interface VoiceBlastBannerProps {
  activeBlast: ActiveVoiceBlast | null;
  onDismiss?: () => void;
  theme?: AppTheme;
}

export const VoiceBlastBanner: React.FC<VoiceBlastBannerProps> = ({
  activeBlast,
  onDismiss,
  theme = 'dark',
}) => {
  if (!activeBlast) return null;
  const isLight = theme === 'light';

  return (
    <div className={`p-2 sm:p-2.5 rounded-xl backdrop-blur-md border-2 font-mono text-xs shadow-2xl flex items-center justify-between gap-3 animate-in slide-in-from-top-2 duration-200 ${
      isLight
        ? 'bg-white/95 border-cyan-500 text-slate-900 shadow-slate-300/60'
        : 'bg-slate-950/95 border-cyan-400 text-white shadow-cyan-950/60'
    }`}>
      <div className="flex items-center gap-2 truncate">
        {/* Animated Sound Wave Equalizer Bars */}
        <div className={`flex items-end gap-0.5 h-5 px-1 py-0.5 rounded border shrink-0 ${
          isLight ? 'bg-cyan-50 border-cyan-300' : 'bg-cyan-950/80 border-cyan-500/40'
        }`}>
          <span className="w-1 bg-cyan-500 rounded-full animate-[bounce_0.7s_infinite_100ms] h-3.5" />
          <span className="w-1 bg-cyan-400 rounded-full animate-[bounce_0.6s_infinite_200ms] h-4.5" />
          <span className="w-1 bg-cyan-500 rounded-full animate-[bounce_0.8s_infinite_50ms] h-2.5" />
          <span className="w-1 bg-cyan-400 rounded-full animate-[bounce_0.65s_infinite_150ms] h-4" />
        </div>

        <div className="truncate text-left">
          <div className="flex items-center gap-1.5 truncate">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: activeBlast.color || '#00f0ff' }}
            />
            <span className={`font-bold truncate ${isLight ? 'text-cyan-800' : 'text-cyan-300'}`}>
              {activeBlast.riderName}
            </span>
            {activeBlast.bikeModel && (
              <span className={`text-[10px] truncate hidden sm:inline ${isLight ? 'text-slate-500' : 'text-slate-400'}`}>
                ({activeBlast.bikeModel})
              </span>
            )}
          </div>
          <div className={`text-[10px] flex items-center gap-1 ${isLight ? 'text-slate-600' : 'text-slate-300'}`}>
            <Volume2 className="w-3 h-3 text-cyan-400 animate-pulse" />
            <span>Voice Intercom Playing in Helmet...</span>
          </div>
        </div>
      </div>

      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="text-slate-400 hover:text-white text-xs px-1 cursor-pointer"
          title="Dismiss"
        >
          ✕
        </button>
      )}
    </div>
  );
};
