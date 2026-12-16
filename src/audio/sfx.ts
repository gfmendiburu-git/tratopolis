/**
 * Unified lightweight procedural Web Audio SFX engine for Tratópolis.
 * Uses acoustic filtered-noise percussion (for realistic footsteps, jump takeoffs/landings,
 * wooden dice knocks, foil tears, and jail clangs) plus warm tonal marimba/coin chimes.
 * Zero external audio assets required; fails silently if Web Audio is unavailable.
 */

const SFX_MUTE_STORAGE_KEY = 'tratopolis_sfx_muted';

let sharedAudioCtx: AudioContext | null = null;
let cachedNoiseBuffer: AudioBuffer | null = null;
let sfxMutedCache: boolean | null = null;

export function isSfxMuted(): boolean {
  if (sfxMutedCache !== null) return sfxMutedCache;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      sfxMutedCache = window.localStorage.getItem(SFX_MUTE_STORAGE_KEY) === '1';
      return sfxMutedCache;
    }
  } catch {
    // Ignore storage access errors
  }
  sfxMutedCache = false;
  return false;
}

export function setSfxMuted(muted: boolean): void {
  sfxMutedCache = muted;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(SFX_MUTE_STORAGE_KEY, muted ? '1' : '0');
    }
  } catch {
    // Ignore storage access errors
  }
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined' || isSfxMuted()) return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx) {
    sharedAudioCtx = new Ctor();
  }
  if (sharedAudioCtx.state === 'suspended') {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

/** Reusable 1-second white noise buffer to avoid allocating AudioBuffers on every footstep */
function getNoiseBuffer(ctx: AudioContext): AudioBuffer {
  if (cachedNoiseBuffer && cachedNoiseBuffer.sampleRate === ctx.sampleRate) {
    return cachedNoiseBuffer;
  }
  const len = ctx.sampleRate;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  cachedNoiseBuffer = buf;
  return buf;
}

/** Plays a shaped filtered noise burst — the core building block of realistic percussion/foley */
function triggerNoiseBurst(
  ctx: AudioContext,
  opts: {
    startOffset?: number;
    duration: number;
    filterType: BiquadFilterType;
    freqStart: number;
    freqEnd?: number;
    q?: number;
    volume: number;
    attack?: number;
  },
): void {
  const now = ctx.currentTime + (opts.startOffset ?? 0);
  const src = ctx.createBufferSource();
  src.buffer = getNoiseBuffer(ctx);
  // Start from random offset inside the 1s buffer so repeated hits never sound identical
  const randomOffset = Math.random() * Math.max(0.05, 0.9 - opts.duration);

  const filter = ctx.createBiquadFilter();
  filter.type = opts.filterType;
  filter.Q.value = opts.q ?? 1.2;
  filter.frequency.setValueAtTime(opts.freqStart, now);
  if (opts.freqEnd && opts.freqEnd !== opts.freqStart) {
    filter.frequency.exponentialRampToValueAtTime(
      Math.max(30, opts.freqEnd),
      now + opts.duration,
    );
  }

  const gain = ctx.createGain();
  const attack = opts.attack ?? 0.003;
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.linearRampToValueAtTime(opts.volume, now + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + opts.duration);

  src.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);

  src.start(now, randomOffset, opts.duration + 0.02);
  src.stop(now + opts.duration + 0.02);
}

/** Call inside user gesture handlers to unlock WebView AudioContext early. */
export function unlockAudio(): void {
  try {
    getAudioContext();
  } catch {
    // Silent fallback
  }
}

/* ==================== UI & NAVIGATION SOUNDS ==================== */

/** Crisp, friendly toy-plastic button click */
export function playUiTapSfx(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(340, now + 0.042);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.085, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.048);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.052);
  } catch {
    // Silent fallback
  }
}

/** Soft toggle pop (overview map, switches, tabs) */
export function playUiToggleSfx(active: boolean): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(active ? 440 : 540, now);
    osc.frequency.exponentialRampToValueAtTime(active ? 680 : 380, now + 0.065);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.07, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.08);
  } catch {
    // Silent fallback
  }
}

/** Quick air swish when browsing characters in lobby */
export function playCharacterSwitchSfx(dir: 1 | -1 = 1): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    triggerNoiseBurst(ctx, {
      duration: 0.085,
      filterType: 'bandpass',
      freqStart: dir > 0 ? 700 : 1400,
      freqEnd: dir > 0 ? 1800 : 650,
      q: 1.8,
      volume: 0.09,
      attack: 0.012,
    });
  } catch {
    // Silent fallback
  }
}

/** Cheerful 2-note ready confirmation in lobby */
export function playReadySfx(ready: boolean): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = ready ? [523.25, 783.99] : [493.88, 392.0];
    notes.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.065;
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.085, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.19);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.21);
    });
  } catch {
    // Silent fallback
  }
}

/** Soft cardstock flick when a property/tax card sheet slides up */
export function playCardSlideSfx(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    triggerNoiseBurst(ctx, {
      duration: 0.11,
      filterType: 'bandpass',
      freqStart: 1200,
      freqEnd: 2900,
      q: 1.4,
      volume: 0.1,
      attack: 0.015,
    });
  } catch {
    // Silent fallback
  }
}

/** Gentle marimba pass note when ending turn */
export function playTurnPassSfx(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [440, 554.37].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      const t = now + i * 0.055;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.06, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.16);
    });
  } catch {
    // Silent fallback
  }
}

/* ==================== DICE SOUNDS ==================== */

/** Brisk toy dice shake & launch whoosh into the central plaza */
export function playDiceThrowSfx(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Two tiny ivory pre-rattle clicks as dice leave the hand
    [0, 0.055].forEach((offset, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(idx === 0 ? 1150 : 1420, now + offset);
      osc.frequency.exponentialRampToValueAtTime(520, now + offset + 0.032);
      gain.gain.setValueAtTime(0.08, now + offset);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.036);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.04);
    });

    triggerNoiseBurst(ctx, {
      duration: 0.14,
      filterType: 'bandpass',
      freqStart: 720,
      freqEnd: 1680,
      q: 1.4,
      volume: 0.075,
      attack: 0.03,
    });
  } catch {
    // Silent fallback
  }
}

/** Tactile wooden-board + ivory-die bounce clack scaled by physics impact strength */
export function playDiceImpactSfx(strength: number, impactIndex: number): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const s = Math.max(0.12, Math.min(1.0, strength));
    const pitchVar = 0.92 + ((impactIndex * 37) % 19) * 0.01;

    // 1. Hollow warm toy-board knock
    const body = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(360 * pitchVar + s * 140, now);
    body.frequency.exponentialRampToValueAtTime(150 * pitchVar, now + 0.055);
    bodyGain.gain.setValueAtTime(0.001, now);
    bodyGain.gain.linearRampToValueAtTime(0.16 * s, now + 0.004);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, now + 0.062);
    body.connect(bodyGain);
    bodyGain.connect(ctx.destination);
    body.start(now);
    body.stop(now + 0.066);

    // 2. Crisp ivory-dice hard click transient
    const click = ctx.createOscillator();
    const clickGain = ctx.createGain();
    click.type = 'sine';
    click.frequency.setValueAtTime(1680 * pitchVar, now);
    click.frequency.exponentialRampToValueAtTime(740 * pitchVar, now + 0.022);
    clickGain.gain.setValueAtTime(0.095 * s, now);
    clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.026);
    click.connect(clickGain);
    clickGain.connect(ctx.destination);
    click.start(now);
    click.stop(now + 0.03);
  } catch {
    // Silent fallback
  }
}

/** Crisp chime when dice finish settling (extra festive sparkle chord on Doubles!) */
export function playDiceSettledSfx(isDouble: boolean): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const notes = isDouble ? [587.33, 739.99, 880, 1174.66] : [523.25, 659.25];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + idx * (isDouble ? 0.055 : 0.045);
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(isDouble ? 0.09 : 0.055, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, t + (isDouble ? 0.28 : 0.16));
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  } catch {
    // Silent fallback
  }
}

/* ==================== REALISTIC FOOTSTEPS & JUMPS (FOLEY PERCUSSION) ==================== */

/**
 * Acoustic miniature shoe footstep on stone/wood board:
 * Pure filtered-noise heel thud + crisp sole tap (NO musical sine beep!)
 * alternating left/right timbre so consecutive steps sound genuinely like walking/running.
 */
export function playFootstepSfx(isRunning: boolean, stepCounter: number): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const isLeft = stepCounter % 2 === 0;
    const timbre = isLeft ? 1.0 : 1.14;
    const intensity = isRunning ? 1.15 : 0.9;

    // 1. Dull low-mid heel thud against the board
    triggerNoiseBurst(ctx, {
      duration: 0.036,
      filterType: 'lowpass',
      freqStart: 360 * timbre,
      freqEnd: 130,
      q: 0.9,
      volume: 0.22 * intensity,
      attack: 0.002,
    });

    // 2. Crisp dry sole-on-cobble tap (delayed 4ms like heel-to-toe roll)
    triggerNoiseBurst(ctx, {
      startOffset: 0.004,
      duration: 0.028,
      filterType: 'bandpass',
      freqStart: (isRunning ? 2150 : 1750) * timbre,
      freqEnd: 1100 * timbre,
      q: 1.4,
      volume: 0.12 * intensity,
      attack: 0.002,
    });
  } catch {
    // Silent fallback
  }
}

/**
 * Natural physical jump push-off:
 * Quick shoe push-scuff + rising breathy cloth/air "fwoop!" whoosh (NO cartoon sine siren!).
 */
export function playJumpTakeoffSfx(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    // 1. Brisk shoe push-off scuff on the tile
    triggerNoiseBurst(ctx, {
      duration: 0.045,
      filterType: 'bandpass',
      freqStart: 1350,
      freqEnd: 2400,
      q: 1.2,
      volume: 0.13,
      attack: 0.003,
    });

    // 2. Crisp upward air/cloth whoosh as the character launches into the hop
    triggerNoiseBurst(ctx, {
      startOffset: 0.012,
      duration: 0.13,
      filterType: 'bandpass',
      freqStart: 420,
      freqEnd: 1950,
      q: 2.1,
      volume: 0.16,
      attack: 0.025,
    });

    // 3. Very short, damped low-body push thump underneath (adds physical weight)
    triggerNoiseBurst(ctx, {
      duration: 0.055,
      filterType: 'lowpass',
      freqStart: 280,
      freqEnd: 120,
      q: 1.0,
      volume: 0.18,
      attack: 0.004,
    });
  } catch {
    // Silent fallback
  }
}

/**
 * Physical two-foot landing thump on the next board tile:
 * Punchy low board thud + micro-staggered twin-sole plant tap.
 */
export function playJumpLandSfx(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;

    // 1. Solid muffled board impact thump
    triggerNoiseBurst(ctx, {
      duration: 0.072,
      filterType: 'lowpass',
      freqStart: 320,
      freqEnd: 95,
      q: 1.1,
      volume: 0.3,
      attack: 0.002,
    });

    // 2. First foot crisp plant
    triggerNoiseBurst(ctx, {
      duration: 0.032,
      filterType: 'bandpass',
      freqStart: 1650,
      freqEnd: 900,
      q: 1.3,
      volume: 0.15,
      attack: 0.002,
    });

    // 3. Second foot micro-staggered settle (18ms later) — makes landing unmistakably real!
    triggerNoiseBurst(ctx, {
      startOffset: 0.018,
      duration: 0.03,
      filterType: 'bandpass',
      freqStart: 1320,
      freqEnd: 780,
      q: 1.4,
      volume: 0.11,
      attack: 0.002,
    });
  } catch {
    // Silent fallback
  }
}

/* ==================== ECONOMY, BUILDING, JAIL & AUCTION SOUNDS ==================== */

/** Bright metallic gold coin clink-clink on receiving money */
export function playCashGainSfx(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const pingCoin = (offset: number, baseFreq: number, vol: number) => {
      [1, 1.505].forEach((mult, i) => {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        const t = now + offset;
        osc.frequency.setValueAtTime(baseFreq * mult, t);
        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(i === 0 ? vol : vol * 0.45, t + 0.005);
        g.gain.exponentialRampToValueAtTime(0.0008, t + (i === 0 ? 0.24 : 0.16));
        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.26);
      });
    };

    pingCoin(0, 1760, 0.085);
    pingCoin(0.068, 2349.3, 0.095);
  } catch {
    // Silent fallback
  }
}

/** Festive 3-coin cascade when passing Salida (+200 €) or winning Parking Pot */
export function playPassedStartSfx(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const freqs = [1318.5, 1567.98, 2093.0, 2637.0];
    freqs.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.058;
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.085, t + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.28);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  } catch {
    // Silent fallback
  }
}

/** Warm soft descending register tone when paying rent, taxes, or fines */
export function playCashLossSfx(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    [392.0, 311.13].forEach((f, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.075;
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 0.92, t + 0.16);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.085, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.19);
    });
  } catch {
    // Silent fallback
  }
}

/** Upbeat property deed stamp + warm major chord when buying a street/station/utility */
export function playBuyPropertySfx(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Crisp stamp thud
    triggerNoiseBurst(ctx, {
      duration: 0.045,
      filterType: 'lowpass',
      freqStart: 420,
      freqEnd: 140,
      volume: 0.18,
    });

    // Warm celebratory triad
    [523.25, 659.25, 783.99].forEach((f, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      const t = now + 0.025 + i * 0.055;
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.09, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.32);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.34);
    });
  } catch {
    // Silent fallback
  }
}

/** Wooden toy hammer double-tap + rising chime when building a house or hotel */
export function playBuildHouseSfx(isHotel = false): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Two crisp wooden hammer knocks
    [0, 0.085].forEach((off, idx) => {
      triggerNoiseBurst(ctx, {
        startOffset: off,
        duration: 0.036,
        filterType: 'bandpass',
        freqStart: idx === 0 ? 1100 : 1450,
        freqEnd: 650,
        q: 1.6,
        volume: 0.18,
      });
    });

    // Sparkly pop chime (extra rich chord for Hotel!)
    const notes = isHotel ? [587.33, 739.99, 880, 1174.66] : [587.33, 880];
    notes.forEach((f, i) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      const t = now + 0.14 + i * 0.05;
      osc.frequency.setValueAtTime(f, t);
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(0.09, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  } catch {
    // Silent fallback
  }
}

/** Crisp cash-drawer slide for selling a building or mortgaging */
export function playSellOrMortgageSfx(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    triggerNoiseBurst(ctx, {
      duration: 0.09,
      filterType: 'bandpass',
      freqStart: 1800,
      freqEnd: 900,
      q: 1.5,
      volume: 0.12,
    });
    playCashGainSfx();
  } catch {
    // Silent fallback
  }
}

/** Metallic prison-gate CLANG when sent to jail */
export function playJailSfx(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Metallic clank noise burst
    triggerNoiseBurst(ctx, {
      duration: 0.18,
      filterType: 'bandpass',
      freqStart: 1900,
      freqEnd: 750,
      q: 4.5,
      volume: 0.22,
      attack: 0.002,
    });

    // Resonant iron-bar inharmonic ring
    [220, 311, 466].forEach((f) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sawtooth';
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = f * 2.1;
      filter.Q.value = 3.2;

      osc.frequency.setValueAtTime(f, now);
      osc.frequency.exponentialRampToValueAtTime(f * 0.88, now + 0.35);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.06, now + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0008, now + 0.38);

      osc.connect(filter);
      filter.connect(g);
      g.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.4);
    });
  } catch {
    // Silent fallback
  }
}

/** Bright auction bell ding (rises gently in pitch with higher bids!) */
export function playAuctionBidSfx(bidCount = 1): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const pitch = Math.min(1.5, 1 + bidCount * 0.045);

    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880 * pitch, now);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.095, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
  } catch {
    // Silent fallback
  }
}

/** Wooden auction gavel double-knock + victory chord */
export function playAuctionWonSfx(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    [0, 0.13].forEach((off) => {
      triggerNoiseBurst(ctx, {
        startOffset: off,
        duration: 0.05,
        filterType: 'lowpass',
        freqStart: 480,
        freqEnd: 130,
        volume: 0.26,
      });
    });
    playBuyPropertySfx();
  } catch {
    // Silent fallback
  }
}

/** Joyous victory fanfare on Game Over */
export function playVictoryFanfareSfx(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes = [
      { f: 523.25, t: 0, d: 0.14 },
      { f: 659.25, t: 0.12, d: 0.14 },
      { f: 783.99, t: 0.24, d: 0.16 },
      { f: 1046.5, t: 0.4, d: 0.55 },
    ];
    notes.forEach(({ f, t, d }) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, now + t);
      g.gain.setValueAtTime(0.001, now + t);
      g.gain.linearRampToValueAtTime(0.11, now + t + 0.018);
      g.gain.exponentialRampToValueAtTime(0.001, now + t + d);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(now + t);
      osc.stop(now + t + d + 0.04);
    });
  } catch {
    // Silent fallback
  }
}

/* ==================== BOOSTER PACK SOUNDS ==================== */

export function playPackChargeSfx(durationSec = 0.55): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc2.type = 'sine';

    osc.frequency.setValueAtTime(195, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + durationSec);
    osc2.frequency.setValueAtTime(390, now);
    osc2.frequency.exponentialRampToValueAtTime(840, now + durationSec);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.09, now + durationSec * 0.8);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec + 0.04);

    osc.connect(gain);
    osc2.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc2.start(now);
    osc.stop(now + durationSec + 0.05);
    osc2.stop(now + durationSec + 0.05);
  } catch {
    // Silent fallback
  }
}

export function playPackRipSfx(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    triggerNoiseBurst(ctx, {
      duration: 0.22,
      filterType: 'bandpass',
      freqStart: 2400,
      freqEnd: 5200,
      q: 1.6,
      volume: 0.22,
      attack: 0.004,
    });

    const pop = ctx.createOscillator();
    const popGain = ctx.createGain();
    pop.type = 'sine';
    pop.frequency.setValueAtTime(290, now);
    pop.frequency.exponentialRampToValueAtTime(640, now + 0.11);
    popGain.gain.setValueAtTime(0.14, now);
    popGain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    pop.connect(popGain);
    popGain.connect(ctx.destination);
    pop.start(now);
    pop.stop(now + 0.15);
  } catch {
    // Silent fallback
  }
}

export function playSuspenseHeartbeatSfx(pitchBoost = 1.0): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const beat = (offset: number, freq: number, vol: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq * pitchBoost, now + offset);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.52 * pitchBoost, now + offset + 0.12);
      gain.gain.setValueAtTime(0.001, now + offset);
      gain.gain.linearRampToValueAtTime(vol, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.15);
    };

    beat(0, 138, 0.14);
    beat(0.11, 175, 0.1);
  } catch {
    // Silent fallback
  }
}

export function playCardRevealChimeSfx(isLuck: boolean): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;

    const notes = isLuck ? [523.25, 659.25, 783.99, 1046.5] : [493.88, 622.25, 739.99, 987.77];
    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.055;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.36);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.38);
    });
  } catch {
    // Silent fallback
  }
}

/** Crisp ascending metallic "clin-clin-clin!" cascade as flying coins land in the player's HUD bank */
export function playCoinCascadeSfx(coinCount = 6): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const count = Math.max(3, Math.min(10, coinCount));
    for (let i = 0; i < count; i++) {
      const t = now + 0.14 + i * 0.068;
      const baseFreq = 980 + i * 115;
      const osc = ctx.createOscillator();
      const harmonic = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      harmonic.type = 'triangle';
      osc.frequency.setValueAtTime(baseFreq, t);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.32, t + 0.09);
      harmonic.frequency.setValueAtTime(baseFreq * 2.01, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.075, t + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      osc.connect(gain);
      harmonic.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      harmonic.start(t);
      osc.stop(t + 0.17);
      harmonic.stop(t + 0.17);
    }
  } catch {
    // Silent fallback
  }
}

/** Juicy tactile feedback when stopping the Tax timing bar or opening a reward chest */
export function playMinigameHitSfx(tier: 'gold' | 'silver' | 'full'): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const now = ctx.currentTime;
    const notes =
      tier === 'gold'
        ? [587.33, 739.99, 880, 1174.66, 1479.98]
        : tier === 'silver'
          ? [523.25, 659.25, 783.99]
          : [349.23, 293.66, 246.94];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = tier === 'full' ? 'sawtooth' : 'triangle';
      const t = now + idx * (tier === 'gold' ? 0.055 : 0.07);
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(tier === 'full' ? 0.065 : 0.11, t + 0.016);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.28);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  } catch {
    // Silent fallback
  }
}

export function playChestOpenSfx(): void {
  playMinigameHitSfx('gold');
}

