import type { ChimeType } from "../../types";

export type ChimeKind =
  | "work_complete"
  | "break_complete"
  | "break_guard_alert";

interface NoteSpec {
  frequency: number;
  startOffset: number;
  duration: number;
  gainScale?: number;
}

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!AudioCtx) return null;

  if (!audioCtx) {
    audioCtx = new AudioCtx();
  }
  return audioCtx;
}

/**
 * Unlocks / resumes the Web Audio API context on a user gesture (Start / Resume / Test)
 * so end-of-phase chimes are never blocked by autoplay policies.
 */
export function unlockAudioContext(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {
      // Ignore resume errors
    });
  }
}

function getNotes(kind: ChimeKind, chimeType: ChimeType): NoteSpec[] {
  if (kind === "break_guard_alert") {
    return [
      { frequency: 440.0, startOffset: 0, duration: 0.22, gainScale: 0.55 }, // A4
      { frequency: 349.23, startOffset: 0.16, duration: 0.32, gainScale: 0.5 }, // F4
    ];
  }

  if (chimeType === "bright") {
    return kind === "work_complete"
      ? [
          { frequency: 587.33, startOffset: 0, duration: 0.55, gainScale: 0.9 }, // D5
          { frequency: 880.0, startOffset: 0.14, duration: 0.75, gainScale: 1.0 }, // A5
          { frequency: 1174.66, startOffset: 0.28, duration: 1.05, gainScale: 0.85 }, // D6
        ]
      : [
          { frequency: 783.99, startOffset: 0, duration: 0.5, gainScale: 0.9 }, // G5
          { frequency: 1046.5, startOffset: 0.16, duration: 0.9, gainScale: 0.95 }, // C6
        ];
  }

  if (chimeType === "gentle") {
    return kind === "work_complete"
      ? [
          { frequency: 440.0, startOffset: 0, duration: 0.75, gainScale: 0.85 }, // A4
          { frequency: 554.37, startOffset: 0.2, duration: 0.85, gainScale: 0.9 }, // C#5
          { frequency: 659.25, startOffset: 0.4, duration: 1.25, gainScale: 0.95 }, // E5
        ]
      : [
          { frequency: 523.25, startOffset: 0, duration: 0.7, gainScale: 0.85 }, // C5
          { frequency: 659.25, startOffset: 0.22, duration: 1.0, gainScale: 0.9 }, // E5
        ];
  }

  // Default: "soft" — calm C major harmonic bell
  return kind === "work_complete"
    ? [
        { frequency: 523.25, startOffset: 0, duration: 0.65, gainScale: 0.9 }, // C5
        { frequency: 659.25, startOffset: 0.16, duration: 0.8, gainScale: 0.95 }, // E5
        { frequency: 783.99, startOffset: 0.32, duration: 1.2, gainScale: 1.0 }, // G5
      ]
    : [
        { frequency: 659.25, startOffset: 0, duration: 0.6, gainScale: 0.9 }, // E5
        { frequency: 783.99, startOffset: 0.18, duration: 0.95, gainScale: 0.95 }, // G5
      ];
}

export function playChime(
  kind: ChimeKind,
  options: { volume: number; chimeType: ChimeType },
): void {
  const volume = Math.min(1, Math.max(0, options.volume));
  if (volume <= 0.001) return;

  const ctx = getAudioContext();
  if (!ctx) return;

  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {
      // Ignore resume errors
    });
  }

  const now = ctx.currentTime + 0.02;
  const notes = getNotes(kind, options.chimeType);
  const masterPeak = 0.28 * volume;

  for (const note of notes) {
    const start = now + note.startOffset;
    const stop = start + note.duration;
    const peak = masterPeak * (note.gainScale ?? 1);

    // Primary sine oscillator (break guard alert always uses soft sine)
    const osc = ctx.createOscillator();
    osc.type =
      kind !== "break_guard_alert" && options.chimeType === "bright"
        ? "triangle"
        : "sine";
    osc.frequency.setValueAtTime(note.frequency, start);

    // Subtle soft harmonic overtone for bell-like warmth
    const harmonic = ctx.createOscillator();
    harmonic.type = "sine";
    harmonic.frequency.setValueAtTime(note.frequency * 2, start);

    const primaryGain = ctx.createGain();
    primaryGain.gain.setValueAtTime(0.0001, start);
    primaryGain.gain.linearRampToValueAtTime(peak, start + 0.025);
    primaryGain.gain.exponentialRampToValueAtTime(0.0001, stop);

    const harmonicGain = ctx.createGain();
    harmonicGain.gain.setValueAtTime(0.0001, start);
    harmonicGain.gain.linearRampToValueAtTime(peak * 0.18, start + 0.02);
    harmonicGain.gain.exponentialRampToValueAtTime(0.0001, start + note.duration * 0.65);

    osc.connect(primaryGain);
    primaryGain.connect(ctx.destination);

    harmonic.connect(harmonicGain);
    harmonicGain.connect(ctx.destination);

    osc.start(start);
    osc.stop(stop + 0.03);

    harmonic.start(start);
    harmonic.stop(stop + 0.03);
  }
}
