import React, { useState, useEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { Bike, Check, ShieldCheck, Sparkles } from 'lucide-react';
import { triggerHaptic } from '../../platform/audioChimes';
import { readMigratedStorageKey, writeMigratedStorageKey } from '../../shared/units';
import { AppTheme } from '../../shared/types';
import { restoreVaultFromPickedDocument } from '../garage/persistentVault';
import { getRiderProfile } from '../garage/riderProfile';

interface FirstLaunchNameModalProps {
  currentName: string;
  currentBike?: string;
  currentColor: string;
  onSaveProfile: (name: string, bike: string, color: string) => void;
  onDismissed?: () => void;
  theme?: AppTheme;
}

const COLOR_PRESETS = [
  '#00f0ff', // Cyan
  '#10b981', // Emerald
  '#f59e0b', // Amber
  '#ff3366', // Coral
  '#a855f7', // Purple
  '#38bdf8', // Sky Blue
  '#f97316', // Orange
];

export const FirstLaunchNameModal: React.FC<FirstLaunchNameModalProps> = ({
  currentName,
  currentBike = '',
  currentColor,
  onSaveProfile,
  onDismissed,
  theme = 'dark',
}) => {
  const isLight = theme === 'light';
  const [isOpen, setIsOpen] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [bikeInput, setBikeInput] = useState(currentBike);
  const [selectedColor, setSelectedColor] = useState(currentColor);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  useEffect(() => {
    const syncOpenState = () => {
      try {
        const onboarded = readMigratedStorageKey('throttlelog_name_onboarded', 'sasta_name_onboarded');
        const profile = getRiderProfile();
        const effectiveName = currentName && currentName.toLowerCase() !== 'rider' ? currentName : profile.callsign;
        if (onboarded || (effectiveName && effectiveName.toLowerCase() !== 'rider')) {
          setIsOpen(false);
        } else {
          setIsOpen(true);
        }
      } catch {}
    };
    syncOpenState();
    window.addEventListener('throttlelog-hud-prefs', syncOpenState);
    return () => window.removeEventListener('throttlelog-hud-prefs', syncOpenState);
  }, [currentName]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    triggerHaptic(30);
    const cleanName = nameInput.trim() || 'Rider';
    const cleanBike = bikeInput.trim() || 'Motorcycle';
    writeMigratedStorageKey({ key: 'throttlelog_rider_name', value: cleanName, legacyKey: 'sasta_rider_name' });
    writeMigratedStorageKey({ key: 'throttlelog_name_onboarded', value: 'true', legacyKey: 'sasta_name_onboarded' });
    onSaveProfile(cleanName, cleanBike, selectedColor);
    setIsOpen(false);
    onDismissed?.();
  };

  const handleSkip = () => {
    triggerHaptic(20);
    writeMigratedStorageKey({ key: 'throttlelog_name_onboarded', value: 'true', legacyKey: 'sasta_name_onboarded' });
    const randomTag = `Rider-${Math.floor(100 + Math.random() * 900)}`;
    onSaveProfile(randomTag, bikeInput.trim() || 'Motorcycle', selectedColor);
    setIsOpen(false);
    onDismissed?.();
  };

  return (
    <div className="fixed inset-0 z-[9000] flex items-center justify-center p-3 sm:p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
      <div
        className={`w-full max-w-sm rounded-3xl p-4 sm:p-5 border shadow-2xl font-sans space-y-4 max-h-[90dvh] overflow-y-auto no-scrollbar ${
          isLight ? 'bg-white border-slate-300 text-slate-800' : 'bg-[#0d131a] border-cyan-500/50 text-white'
        }`}
      >
        <div className={`flex items-center gap-2.5 pb-2.5 border-b ${isLight ? 'border-slate-200' : 'border-slate-800'}`}>
          <div className={`w-10 h-10 rounded-2xl border flex items-center justify-center shrink-0 ${
            isLight ? 'bg-cyan-50 border-cyan-300 text-cyan-700' : 'bg-cyan-500/20 border-cyan-500/40 text-cyan-400'
          }`}>
            <Bike className="w-5 h-5" />
          </div>
          <div>
            <h2 className={`font-heading font-black text-sm tracking-wider uppercase flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
              <span>Welcome to ThrottleLog</span>
              <Sparkles className={`w-3.5 h-3.5 ${isLight ? 'text-cyan-700' : 'text-cyan-400'}`} />
            </h2>
            <p className={`text-[11px] ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>Set your rider callsign and bike</p>
          </div>
        </div>

        <p className={`text-xs font-sans leading-relaxed ${isLight ? 'text-slate-600' : 'text-slate-300'}`}>
          Personalize your ride logs and optional squad callouts. Solo rides always stay private on your phone unless you enable Crew Radar.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className={`text-[10px] font-bold block mb-1 uppercase tracking-wider ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
              Your Callsign / Name *
            </label>
            <input
              type="text"
              autoFocus
              required
              value={nameInput}
              onChange={(e) => setNameInput(e.target.value)}
              placeholder="e.g. Rahul / Amit / Neeraj"
              maxLength={16}
              className={`w-full px-3 py-2.5 rounded-xl border font-bold text-sm focus:outline-hidden focus:border-cyan-400 placeholder:text-slate-500 ${
                isLight ? 'bg-slate-50 border-slate-300 text-slate-900' : 'bg-black/50 border-slate-700 text-white'
              }`}
            />
          </div>

          <div>
            <label className={`text-[10px] font-bold block mb-1 uppercase tracking-wider ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
              Motorcycle Model (Optional)
            </label>
            <input
              type="text"
              value={bikeInput}
              onChange={(e) => setBikeInput(e.target.value)}
              placeholder="e.g. Hunter 350 / Duke 390"
              maxLength={20}
              className={`w-full px-3 py-2 rounded-xl border text-xs focus:outline-hidden focus:border-cyan-400 placeholder:text-slate-500 ${
                isLight ? 'bg-slate-50 border-slate-300 text-slate-900' : 'bg-black/50 border-slate-700 text-white'
              }`}
            />
          </div>

          <div>
            <label className={`text-[10px] font-bold block mb-1 uppercase tracking-wider ${isLight ? 'text-slate-600' : 'text-slate-400'}`}>
              Radar Pin Color
            </label>
            <div className="flex items-center gap-2 flex-wrap">
              {COLOR_PRESETS.map((color) => (
                <button
                  key={color}
                  type="button"
                  onClick={() => setSelectedColor(color)}
                  className={`w-7 h-7 rounded-full border-2 transition-all cursor-pointer ${
                    selectedColor === color
                      ? (isLight ? 'scale-110 border-slate-900 ring-2 ring-cyan-500/60' : 'scale-110 border-white ring-2 ring-cyan-400/50')
                      : 'border-transparent opacity-70 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: color }}
                />
              ))}
            </div>
          </div>

          <div className="pt-2 space-y-2">
            <button
              type="submit"
              className="w-full py-3 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 shadow-lg shadow-cyan-500/20 cursor-pointer transition-all active:scale-95"
            >
              <Check className="w-4 h-4 stroke-[3]" />
              <span>Start Riding</span>
            </button>

            <button
              type="button"
              onClick={handleSkip}
              className={`w-full py-1.5 text-center text-[11px] cursor-pointer font-bold transition-colors ${
                isLight ? 'text-slate-600 hover:text-slate-900' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Skip for now
            </button>

            {Capacitor.isNativePlatform() && (
              <div className="pt-1 border-t border-slate-500/20 space-y-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    triggerHaptic(20);
                    setRestoreError(null);
                    try {
                      const res = await restoreVaultFromPickedDocument();
                      if (!res.cancelled) {
                        const restored = getRiderProfile();
                        writeMigratedStorageKey({ key: 'throttlelog_name_onboarded', value: 'true', legacyKey: 'sasta_name_onboarded' });
                        onSaveProfile(restored.callsign || 'Rider', restored.bikeModel || 'Motorcycle', restored.color || '#00f0ff');
                        setIsOpen(false);
                        onDismissed?.();
                      }
                    } catch (err: any) {
                      setRestoreError(err?.message || 'Could not restore backup file.');
                    }
                  }}
                  className={`w-full py-2 px-3 rounded-xl border text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                    isLight
                      ? 'bg-emerald-50 hover:bg-emerald-100 border-emerald-300 text-emerald-800'
                      : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-300'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Restore Local Backup (Documents/ThrottleLog)</span>
                </button>
                {restoreError && (
                  <p className="text-[10px] text-rose-400 text-center">{restoreError}</p>
                )}
              </div>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
