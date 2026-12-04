import React, { useState, useEffect, useRef } from 'react';
import { AlertTriangle, CheckCircle, ShieldAlert } from 'lucide-react';
import { triggerHaptic, playSosChime } from '../../platform/audioChimes';
import { CrashEvent } from './crashDetection';
import { AppTheme } from '../../shared/types';
import { convertSpeed } from '../../shared/units';

interface CrashAlertModalProps {
  isOpen: boolean;
  crashEvent: CrashEvent | null;
  onCancel: () => void;
  onConfirmSos: () => void;
  unitSystem?: 'metric' | 'imperial';
  theme?: AppTheme;
}

export const CrashAlertModal: React.FC<CrashAlertModalProps> = ({
  isOpen,
  crashEvent,
  onCancel,
  onConfirmSos,
  unitSystem = 'metric',
  theme = 'dark',
}) => {
  const isLight = theme === 'light';
  const [secondsRemaining, setSecondsRemaining] = useState(30);
  const sirenIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const hasDispatchedRef = useRef(false);
  const hasTickedRef = useRef(false);
  const onConfirmSosRef = useRef(onConfirmSos);
  onConfirmSosRef.current = onConfirmSos;

  const stopSirenAndDispatch = () => {
    if (hasDispatchedRef.current) return;
    hasDispatchedRef.current = true;
    if (sirenIntervalRef.current) {
      clearInterval(sirenIntervalRef.current);
      sirenIntervalRef.current = null;
    }
    onConfirmSosRef.current();
  };

  useEffect(() => {
    if (!isOpen) {
      hasDispatchedRef.current = false;
      hasTickedRef.current = false;
      setSecondsRemaining(30);
      if (sirenIntervalRef.current) {
        clearInterval(sirenIntervalRef.current);
        sirenIntervalRef.current = null;
      }
      return;
    }

    hasDispatchedRef.current = false;
    hasTickedRef.current = false;
    setSecondsRemaining(30);

    // Play urgent siren chime & haptic immediately
    playSosChime();
    triggerHaptic([200, 100, 200, 100, 400]);

    // Repeat siren chime every 5 seconds until cancelled or dispatched
    sirenIntervalRef.current = setInterval(() => {
      playSosChime();
      triggerHaptic([200, 100, 200, 100, 400]);
    }, 5000);

    const timer = setInterval(() => {
      hasTickedRef.current = true;
      setSecondsRemaining(prev => (prev <= 1 ? 0 : prev - 1));
    }, 1000);

    return () => {
      clearInterval(timer);
      if (sirenIntervalRef.current) {
        clearInterval(sirenIntervalRef.current);
        sirenIntervalRef.current = null;
      }
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !hasTickedRef.current || secondsRemaining > 0) return;
    stopSirenAndDispatch();
  }, [isOpen, secondsRemaining]);

  if (!isOpen) return null;

  return (
    <div
      style={{
        paddingTop: 'max(1rem, env(safe-area-inset-top))',
        paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
      }}
      className="fixed inset-0 z-[10000] flex items-center justify-center p-4 bg-black/90 backdrop-blur-md animate-in fade-in"
    >
      <div 
        onClick={e => e.stopPropagation()}
        className={`w-full max-w-sm max-h-[90dvh] overflow-y-auto rounded-3xl border-2 border-rose-500 p-5 shadow-2xl font-sans text-center space-y-4 pointer-events-auto ${
          isLight ? 'bg-white text-slate-900 shadow-rose-900/30' : 'bg-slate-950 text-white shadow-rose-950/80'
        }`}
      >
        {/* Pulsing Siren Icon */}
        <div className="w-16 h-16 mx-auto rounded-full bg-rose-500/20 border-2 border-rose-500 text-rose-500 flex items-center justify-center animate-pulse">
          <ShieldAlert className="w-9 h-9" />
        </div>

        <div className="space-y-1">
          <h2 className={`text-xl font-heading font-black tracking-wider uppercase ${isLight ? 'text-rose-700' : 'text-rose-400'}`}>
            Severe Impact Detected!
          </h2>
          <p className={`text-xs telemetry-num ${isLight ? 'text-slate-600' : 'text-slate-300'}`}>
            {crashEvent 
              ? (() => {
                  const spd = convertSpeed(crashEvent.preImpactSpeedKmh, unitSystem);
                  return `${crashEvent.peakG}G impact recorded at ${Math.round(spd.value)} ${spd.unit}.`;
                })()
              : 'Sudden stop and impact registered.'}
          </p>
        </div>

        {/* Countdown Ring & Timer */}
        <div className="py-2">
          <div className={`text-4xl font-heading font-black telemetry-num ${isLight ? 'text-slate-900' : 'text-white'}`}>
            0:{secondsRemaining < 10 ? `0${secondsRemaining}` : secondsRemaining}
          </div>
          <div className={`text-[11px] font-bold mt-1 telemetry-num ${isLight ? 'text-rose-700' : 'text-rose-300'}`}>
            Auto-sending EMERGENCY SOS to squad in {secondsRemaining}s
          </div>
        </div>

        {/* Big Glove-Friendly Actions */}
        <div className="space-y-2 pt-1">
          {/* Big Green Cancel Button */}
          <button
            type="button"
            onClick={onCancel}
            className="w-full h-14 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-heading font-black text-sm flex items-center justify-center gap-2 shadow-xl shadow-emerald-950/50 cursor-pointer transition-all active:scale-95"
          >
            <CheckCircle className="w-5 h-5" />
            <span>I AM OKAY — CANCEL</span>
          </button>

          {/* Big Red Instant SOS Button */}
          <button
            type="button"
            onClick={stopSirenAndDispatch}
            className="w-full h-12 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-rose-950 cursor-pointer transition-all active:scale-95"
          >
            <AlertTriangle className="w-4 h-4" />
            <span>SEND SOS RIGHT NOW</span>
          </button>
        </div>
      </div>
    </div>
  );
};
