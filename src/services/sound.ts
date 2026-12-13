let sharedCtx: AudioContext | null = null;
let listenersBound = false;

function ensureAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtor) return null;
  if (!sharedCtx) {
    sharedCtx = new AudioCtor();
  }
  return sharedCtx;
}

export function bindNotificationAudioUnlock(): void {
  if (typeof window === "undefined" || listenersBound) return;
  listenersBound = true;
  const unlock = () => {
    const ctx = ensureAudioContext();
    if (ctx && ctx.state === "suspended") {
      void ctx.resume().catch(() => {});
    }
  };
  window.addEventListener("pointerdown", unlock, { passive: true });
  window.addEventListener("keydown", unlock, { passive: true });
}

type ToneOptions = {
  freq: number;
  startOffset: number;
  duration: number;
  peakGain: number;
  type?: OscillatorType;
};

function scheduleTone(ctx: AudioContext, now: number, opts: ToneOptions): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = opts.type ?? "sine";
  osc.frequency.setValueAtTime(opts.freq, now + opts.startOffset);
  gain.gain.setValueAtTime(0.0001, now + opts.startOffset);
  gain.gain.exponentialRampToValueAtTime(opts.peakGain, now + opts.startOffset + 0.018);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + opts.startOffset + opts.duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now + opts.startOffset);
  osc.stop(now + opts.startOffset + opts.duration + 0.02);
}

function activeAudioContext(): AudioContext | null {
  const ctx = ensureAudioContext();
  if (!ctx) return null;
  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
  return ctx;
}

/**
 * Plays a calm two-tone Web Audio chime for normal task, leave, and general portal alerts.
 */
export function playNotificationSound(): void {
  try {
    if (typeof document !== "undefined") {
      document.documentElement.dataset.lastNotificationChime = String(Date.now());
    }
    const ctx = activeAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    scheduleTone(ctx, now, { freq: 880, startOffset: 0, duration: 0.16, peakGain: 0.09, type: "sine" });
    scheduleTone(ctx, now, { freq: 1174.66, startOffset: 0.12, duration: 0.24, peakGain: 0.11, type: "sine" });
  } catch {
    // Ignore autoplay/audio restrictions gracefully without breaking UI updates.
  }
}

/**
 * Plays a distinct multi-pulse rising alarm chime when a scheduled meeting starts within 5 minutes.
 */
export function playMeetingAlarmSound(eventId?: number): void {
  try {
    if (typeof document !== "undefined") {
      document.documentElement.dataset.lastMeetingAlarmChime = String(Date.now());
      if (eventId) {
        document.documentElement.dataset.lastMeetingAlarmEventId = String(eventId);
      }
      const prevCount = Number(document.documentElement.dataset.meetingAlarmCount || "0");
      document.documentElement.dataset.meetingAlarmCount = String(prevCount + 1);
    }
    const ctx = activeAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    // Three rapid conference-bell ring bursts in triangle+harmonic timbre so it stands apart from normal chimes.
    const pulseOffsets = [0, 0.42, 0.84];
    for (const base of pulseOffsets) {
      scheduleTone(ctx, now, { freq: 1046.5, startOffset: base, duration: 0.11, peakGain: 0.15, type: "triangle" });
      scheduleTone(ctx, now, { freq: 1318.51, startOffset: base + 0.09, duration: 0.11, peakGain: 0.16, type: "triangle" });
      scheduleTone(ctx, now, { freq: 1567.98, startOffset: base + 0.18, duration: 0.17, peakGain: 0.17, type: "triangle" });
      scheduleTone(ctx, now, { freq: 2093.0, startOffset: base + 0.18, duration: 0.15, peakGain: 0.05, type: "sine" });
    }
  } catch {
    // Ignore autoplay/audio restrictions gracefully without breaking UI updates.
  }
}
