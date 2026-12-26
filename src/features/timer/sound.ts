import type { ChimeType, PreCountdownSoundStyle } from "../../types";

export type ChimeKind =
  | "work_complete"
  | "break_complete"
  | "break_guard_alert"
  | "pre_countdown_notice"
  | "pre_countdown_tick"
  | "pre_countdown_final";

interface NoteSpec {
  frequency: number;
  startOffset: number;
  duration: number;
  gainScale?: number;
  /** 倍音オシレーターのゲイン比率（省略時は 0.18、極小ティック音等では抑える） */
  harmonicRatio?: number;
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

  // 10秒前の柔らかい予告音（作業の集中を驚かせない温かみのある上昇2音）
  if (kind === "pre_countdown_notice") {
    return [
      {
        frequency: 698.46,
        startOffset: 0,
        duration: 0.28,
        gainScale: 0.42,
        harmonicRatio: 0.12,
      }, // F5
      {
        frequency: 880.0,
        startOffset: 0.11,
        duration: 0.42,
        gainScale: 0.45,
        harmonicRatio: 0.12,
      }, // A5
    ];
  }

  // 10〜4秒用の極小で耳障りでない秒針風ティック音
  if (kind === "pre_countdown_tick") {
    return [
      {
        frequency: 520.0,
        startOffset: 0,
        duration: 0.055,
        gainScale: 0.18,
        harmonicRatio: 0.05,
      },
    ];
  }

  // 残り 3・2・1 秒用の少し音程を上げた控えめカウント音
  if (kind === "pre_countdown_final") {
    return [
      {
        frequency: 783.99,
        startOffset: 0,
        duration: 0.16,
        gainScale: 0.48,
        harmonicRatio: 0.12,
      }, // G5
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

/**
 * 指定した音符列を Web Audio API の基準時刻 `baseStart` からサンプル精度でスケジュール再生する。
 * 短いティック音でもクリックノイズやタイムスタンプ逆転が起きないよう、アタック時間を音長に応じてクランプする。
 */
function scheduleNotes(
  ctx: AudioContext,
  notes: NoteSpec[],
  baseStart: number,
  volume: number,
  oscType: OscillatorType,
): void {
  const masterPeak = 0.28 * volume;

  for (const note of notes) {
    const start = baseStart + note.startOffset;
    const stop = start + note.duration;
    const attack = Math.min(0.025, note.duration * 0.25);
    const harmonicAttack = Math.min(0.02, note.duration * 0.22);
    const harmonicStop = Math.max(start + harmonicAttack + 0.005, start + note.duration * 0.65);
    const peak = Math.max(0.0002, masterPeak * (note.gainScale ?? 1));
    const harmonicRatio = note.harmonicRatio ?? 0.18;

    const osc = ctx.createOscillator();
    osc.type = oscType;
    osc.frequency.setValueAtTime(note.frequency, start);

    const harmonic = ctx.createOscillator();
    harmonic.type = "sine";
    harmonic.frequency.setValueAtTime(note.frequency * 2, start);

    const primaryGain = ctx.createGain();
    primaryGain.gain.setValueAtTime(0.0001, start);
    primaryGain.gain.linearRampToValueAtTime(peak, start + attack);
    primaryGain.gain.exponentialRampToValueAtTime(0.0001, stop);

    const harmonicGain = ctx.createGain();
    harmonicGain.gain.setValueAtTime(0.0001, start);
    harmonicGain.gain.linearRampToValueAtTime(
      Math.max(0.0002, peak * harmonicRatio),
      start + harmonicAttack,
    );
    harmonicGain.gain.exponentialRampToValueAtTime(0.0001, harmonicStop);

    osc.connect(primaryGain);
    primaryGain.connect(ctx.destination);

    harmonic.connect(harmonicGain);
    harmonicGain.connect(ctx.destination);

    osc.start(start);
    osc.stop(stop + 0.03);

    harmonic.start(start);
    harmonic.stop(harmonicStop + 0.03);
  }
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
  // 警告音および 10 秒前予告カウントダウン音は刺激を抑えるため常に柔らかい sine 波形を使う
  const isPhaseEndChime = kind === "work_complete" || kind === "break_complete";
  const oscType: OscillatorType =
    isPhaseEndChime && options.chimeType === "bright" ? "triangle" : "sine";

  scheduleNotes(ctx, notes, now, volume, oscType);
}

/**
 * 設定画面のテスト再生ボタン用に、選択中の `preCountdownSoundStyle` を短くプレビュー再生する。
 * `setTimeout` ではなく Web Audio API の `currentTime` でスケジュールするため、
 * 画面遷移時のタイマーリークがなく正確なリズムで試聴できる。
 */
export function playPreCountdownPreview(
  style: PreCountdownSoundStyle,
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
  const noticeNotes = getNotes("pre_countdown_notice", options.chimeType);
  const tickNotes = getNotes("pre_countdown_tick", options.chimeType);
  const finalNotes = getNotes("pre_countdown_final", options.chimeType);

  if (style === "accent") {
    // 10秒前予告音 1 回 -> 残り 3・2・1 秒カウント音の短いダイジェスト
    scheduleNotes(ctx, noticeNotes, now, volume, "sine");
    scheduleNotes(ctx, finalNotes, now + 0.72, volume, "sine");
    scheduleNotes(ctx, finalNotes, now + 1.22, volume, "sine");
    scheduleNotes(ctx, finalNotes, now + 1.72, volume, "sine");
    return;
  }

  // tick スタイル: 極小ティック音 3 回 -> 残り 3・2・1 秒カウント音
  scheduleNotes(ctx, tickNotes, now, volume, "sine");
  scheduleNotes(ctx, tickNotes, now + 0.38, volume, "sine");
  scheduleNotes(ctx, tickNotes, now + 0.76, volume, "sine");
  scheduleNotes(ctx, finalNotes, now + 1.18, volume, "sine");
  scheduleNotes(ctx, finalNotes, now + 1.62, volume, "sine");
  scheduleNotes(ctx, finalNotes, now + 2.06, volume, "sine");
}
