/**
 * ThrottleLog — Push-to-Talk (PTT) Voice Blast Engine
 * 
 * Enables 1-tap, zero-friction walkie-talkie voice broadcasts across motorcycle squads.
 * Records short compressed audio notes (~8 KB for 5s) and auto-plays them through
 * riders' Bluetooth helmet intercoms (Sena, Cardo, BluArmor, AirPods) with realistic
 * two-way radio squelch chirps.
 */

import { triggerHaptic } from './audioChimes';
import { nativeRequestAudioFocus, nativeAbandonAudioFocus } from './nativeKeepAlive';

let audioCtx: AudioContext | null = null;
let audioContextUnlocked = false;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
  if (!AudioContextClass) return null;
  if (!audioCtx || audioCtx.state === 'closed') {
    audioCtx = new AudioContextClass();
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

/**
 * Prime audio playback pipeline on first user interaction so incoming
 * squad voice blasts can autoplay through helmet intercom without NotAllowedError.
 */
export function unlockAudio(): void {
  if (typeof window === 'undefined') return;
  const ctx = getAudioContext();
  if (ctx && ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  if (!audioContextUnlocked) {
    try {
      // 10ms silent WAV buffer to satisfy mobile browser user-gesture requirement
      const silentAudio = new Audio('data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=');
      silentAudio.volume = 0.01;
      silentAudio.play().then(() => {
        silentAudio.pause();
        silentAudio.remove();
        audioContextUnlocked = true;
      }).catch(() => {});
    } catch {}
  }
}

if (typeof window !== 'undefined') {
  const unlockEvents = ['touchstart', 'pointerdown', 'keydown', 'click'];
  const handleUserInteraction = () => {
    unlockAudio();
    unlockEvents.forEach(evt => window.removeEventListener(evt, handleUserInteraction, true));
  };
  unlockEvents.forEach(evt => window.addEventListener(evt, handleUserInteraction, { capture: true, once: true }));
}

/**
 * Synthesize a two-way radio walkie-talkie squelch burst (like a police/aviation radio).
 */
export function playRadioSquelch(type: 'open' | 'close' = 'open') {
  const ctx = getAudioContext();
  if (!ctx) return;

  try {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (type === 'open') {
      // Opening chirp: 750Hz -> 1050Hz ascending blip + soft click
      osc.type = 'sine';
      osc.frequency.setValueAtTime(750, now);
      osc.frequency.exponentialRampToValueAtTime(1050, now + 0.05);

      gain.gain.setValueAtTime(0.2, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

      osc.start(now);
      osc.stop(now + 0.07);
    } else {
      // Closing squelch: 950Hz -> 500Hz descending tail
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(950, now);
      osc.frequency.exponentialRampToValueAtTime(500, now + 0.05);

      gain.gain.setValueAtTime(0.18, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

      osc.start(now);
      osc.stop(now + 0.07);
    }
  } catch (err) {
    console.warn('Radio squelch audio warning:', err);
  }
}

export interface VoiceRecordingResult {
  audioBase64: string;
  durationMs: number;
  mimeType: string;
}

class PttVoiceRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private stream: MediaStream | null = null;
  private chunks: Blob[] = [];
  private startTime = 0;
  private timer: any = null;
  private isRecording = false;

  public get recording(): boolean {
    return this.isRecording;
  }

  public async start(onAutoStop?: (result: VoiceRecordingResult) => void): Promise<boolean> {
    if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone recording not supported on this device');
    }

    if (this.isRecording) return true;

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });

      let chosenMime = '';
      const candidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/aac',
        'audio/ogg;codecs=opus',
        'audio/ogg'
      ];
      for (const cand of candidates) {
        if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(cand)) {
          chosenMime = cand;
          break;
        }
      }

      const recorderOptions: MediaRecorderOptions = {
        audioBitsPerSecond: 16000,
      };
      if (chosenMime) {
        recorderOptions.mimeType = chosenMime;
      }

      this.mediaRecorder = new MediaRecorder(this.stream, recorderOptions);

      this.chunks = [];
      this.startTime = Date.now();
      this.isRecording = true;

      playRadioSquelch('open');
      triggerHaptic(60);

      this.mediaRecorder.ondataavailable = e => {
        if (e.data && e.data.size > 0) {
          this.chunks.push(e.data);
        }
      };

      this.mediaRecorder.start(250);

      // Max 8-second safety duration for motorcycle voice blasts
      this.timer = setTimeout(async () => {
        if (this.isRecording) {
          try {
            const res = await this.stop();
            if (onAutoStop && res) onAutoStop(res);
          } catch {}
        }
      }, 8000);

      return true;
    } catch (err) {
      this.cleanup();
      throw err;
    }
  }

  public stop(): Promise<VoiceRecordingResult | null> {
    return new Promise(resolve => {
      if (!this.isRecording || !this.mediaRecorder) {
        this.cleanup();
        resolve(null);
        return;
      }

      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }

      const recorder = this.mediaRecorder;
      const durationMs = Math.max(500, Date.now() - this.startTime);
      const mimeType = recorder.mimeType || 'audio/webm';

      recorder.onstop = () => {
        playRadioSquelch('close');
        triggerHaptic(40);

        const blob = new Blob(this.chunks, { type: mimeType });
        this.cleanup();

        const reader = new FileReader();
        reader.onloadend = () => {
          const result = typeof reader.result === 'string' ? reader.result : '';
          if (!result) {
            resolve(null);
            return;
          }
          // Extract pure base64 without data URI prefix
          const base64 = result.includes(',') ? result.split(',')[1] : result;
          resolve({
            audioBase64: base64,
            durationMs,
            mimeType,
          });
        };
        reader.onerror = () => resolve(null);
        reader.readAsDataURL(blob);
      };

      try {
        recorder.stop();
      } catch {
        this.cleanup();
        resolve(null);
      }
    });
  }

  public cancel() {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.cleanup();
  }

  private cleanup() {
    this.isRecording = false;
    const recorder = this.mediaRecorder;
    this.mediaRecorder = null;
    if (recorder) {
      recorder.ondataavailable = null;
      recorder.onstop = null;
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {}
      }
    }
    if (this.stream) {
      try {
        this.stream.getTracks().forEach(t => t.stop());
      } catch {}
      this.stream = null;
    }
    this.chunks = [];
  }
}

export const pttRecorder = new PttVoiceRecorder();

let currentAudioEl: HTMLAudioElement | null = null;

export function isValidVoiceBlastPayload(audioBase64: string, mimeType: string = 'audio/webm'): boolean {
  if (!audioBase64 || audioBase64.length > 140_000) return false;
  const cleanMime = (mimeType || 'audio/webm').trim();
  return (
    /^audio\/(?:webm|mp4|aac|ogg|wav)(?:\s*;\s*codecs=(?:"[a-z0-9.,_\s-]+"|[a-z0-9.,_-]+))?$/i.test(cleanMime) &&
    /^[A-Za-z0-9+/=]+$/.test(audioBase64)
  );
}

/**
 * Automatically plays an incoming voice blast from another rider through helmet intercom.
 */
export async function playVoiceBlastAudio(audioBase64: string, mimeType: string = 'audio/webm'): Promise<void> {
  if (typeof window === 'undefined' || !isValidVoiceBlastPayload(audioBase64, mimeType)) return;
  const cleanMime = (mimeType || 'audio/webm').trim();

  try {
    // Request Android native audio focus so background music ducks in Bluetooth helmet intercom
    nativeRequestAudioFocus().catch(() => {});

    // 1. Play walkie-talkie opening squelch tone
    playRadioSquelch('open');
    triggerHaptic([70, 40, 70]);

    // Small delay after squelch before voice starts
    await new Promise(r => setTimeout(r, 80));

    if (currentAudioEl) {
      try {
        currentAudioEl.pause();
        currentAudioEl.remove();
      } catch {}
      currentAudioEl = null;
    }

    const dataUri = `data:${cleanMime};base64,${audioBase64}`;
    const audio = new Audio(dataUri);
    currentAudioEl = audio;

    audio.volume = 1.0;

    let endedOrErrored = false;
    audio.onended = () => {
      if (endedOrErrored) return;
      endedOrErrored = true;
      nativeAbandonAudioFocus().catch(() => {});
      playRadioSquelch('close');
      if (currentAudioEl === audio) {
        currentAudioEl = null;
      }
    };

    audio.onerror = () => {
      if (endedOrErrored) return;
      endedOrErrored = true;
      nativeAbandonAudioFocus().catch(() => {});
      if (currentAudioEl === audio) {
        currentAudioEl = null;
      }
    };

    try {
      await audio.play();
    } catch (playErr) {
      if (!endedOrErrored) {
        endedOrErrored = true;
        nativeAbandonAudioFocus().catch(() => {});
      }
      if (currentAudioEl === audio) {
        currentAudioEl = null;
      }
      console.warn('Voice blast autoplay blocked or deferred by browser policy:', playErr);
      return;
    }
  } catch (err) {
    nativeAbandonAudioFocus().catch(() => {});
    console.warn('Voice blast audio playback failed:', err);
  }
}
