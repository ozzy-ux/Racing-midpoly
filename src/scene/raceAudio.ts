import type { PowerUpType } from './raceSystem';

/**
 * Procedural Web Audio "Aether EV" hover-kart sound synthesizer (zero external files).
 * Layers a warm sine sub-core, detuned electric inverter harmonics, crystalline turbine whine,
 * magnetic drift sizzle with charge-ready chimes, and warm pink-noise airflow through a limiter.
 */

export interface RaceAudioFrame {
  active: boolean; // true only in Drive mode
  speedRatio: number; // 0..1.4 (speed / MAX_SPEED)
  drifting: boolean;
  driftCharge: number; // 0..1
  boosting: boolean;
}

export interface RaceAudioEngine {
  unlock: () => void;
  setMuted: (muted: boolean) => void;
  isMuted: () => boolean;
  update: (frame: RaceAudioFrame) => void;
  playBoostPad: () => void;
  playMiniTurbo: () => void;
  playWallScrape: () => void;
  playLapComplete: (isNewBest: boolean) => void;
  playPickup: (kind: PowerUpType) => void;
  playFire: (kind: PowerUpType) => void;
  playHit: (shielded: boolean) => void;
  playCountdownTick: (step: 3 | 2 | 1 | 0) => void;
  playSpinOut: () => void;
  playOvertake: () => void;
  playNearMiss: () => void;
  playLockOn: () => void;
  playSlingshot: () => void;
  dispose: () => void;
}

/**
 * Generates warm pink-ish noise (Paul Kellet's approximation) so wind & drift air sound silky,
 * never harsh TV-static white noise.
 */
function createPinkNoiseBuffer(ctx: AudioContext, seconds = 2.0): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const length = Math.floor(sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.12));
    b6 = white * 0.115926;
  }
  return buffer;
}

export function createRaceAudio(initialMuted = false): RaceAudioEngine {
  let ctx: AudioContext | null = null;
  let masterGain: GainNode | null = null;
  let pinkBuffer: AudioBuffer | null = null;

  // Aether EV motor voices
  let subOsc: OscillatorNode | null = null;
  let subGain: GainNode | null = null;
  let invOscA: OscillatorNode | null = null;
  let invOscB: OscillatorNode | null = null;
  let invFilter: BiquadFilterNode | null = null;
  let invGain: GainNode | null = null;
  let turbineOsc: OscillatorNode | null = null;
  let turbineGain: GainNode | null = null;

  // Magnetic drift slide voices (tonal shimmer + subtle LFO pulse + whisper air)
  let driftOscA: OscillatorNode | null = null;
  let driftOscB: OscillatorNode | null = null;
  let driftLfo: OscillatorNode | null = null;
  let driftLfoGain: GainNode | null = null;
  let driftFilter: BiquadFilterNode | null = null;
  let driftGain: GainNode | null = null;
  let driftAirGain: GainNode | null = null;
  let driftAirFilter: BiquadFilterNode | null = null;

  // Soft high-speed pink airflow
  let windFilter: BiquadFilterNode | null = null;
  let windGain: GainNode | null = null;

  let muted = initialMuted;
  let unlocked = false;
  let lastWallPlay = 0;
  let prevDriftCharge = 0;
  let prevDrifting = false;

  const ensureContext = () => {
    if (ctx || typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      ctx = new AudioCtx();
    } catch {
      return;
    }

    // Gentle limiter so stacked boost + chime + motor never clips
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.knee.value = 18;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.008;
    compressor.release.value = 0.14;
    compressor.connect(ctx.destination);

    masterGain = ctx.createGain();
    masterGain.gain.value = muted ? 0 : 0.48;
    masterGain.connect(compressor);

    // --- 1. Warm Sub Hum ---
    subOsc = ctx.createOscillator();
    subOsc.type = 'sine';
    subOsc.frequency.value = 50;
    subGain = ctx.createGain();
    subGain.gain.value = 0;
    subOsc.connect(subGain);
    subGain.connect(masterGain);
    subOsc.start();

    // --- 2. Detuned Electric Inverter Harmonics (silky futuristic shimmer) ---
    invFilter = ctx.createBiquadFilter();
    invFilter.type = 'lowpass';
    invFilter.frequency.value = 420;
    invFilter.Q.value = 1.1;

    invGain = ctx.createGain();
    invGain.gain.value = 0;

    invOscA = ctx.createOscillator();
    invOscA.type = 'triangle';
    invOscA.frequency.value = 100;

    invOscB = ctx.createOscillator();
    invOscB.type = 'triangle';
    invOscB.frequency.value = 152; // soft fifth interval for EV chord body

    invOscA.connect(invFilter);
    invOscB.connect(invFilter);
    invFilter.connect(invGain);
    invGain.connect(masterGain);
    invOscA.start();
    invOscB.start();

    // --- 3. Crystalline High-Speed Turbine Whine ---
    turbineOsc = ctx.createOscillator();
    turbineOsc.type = 'sine';
    turbineOsc.frequency.value = 420;
    turbineGain = ctx.createGain();
    turbineGain.gain.value = 0;
    turbineOsc.connect(turbineGain);
    turbineGain.connect(masterGain);
    turbineOsc.start();

    // --- 4. Magnetic Drift Hum + Subtle Electric Flutter ---
    driftFilter = ctx.createBiquadFilter();
    driftFilter.type = 'bandpass';
    driftFilter.frequency.value = 620;
    driftFilter.Q.value = 2.0;

    driftGain = ctx.createGain();
    driftGain.gain.value = 0;

    driftOscA = ctx.createOscillator();
    driftOscA.type = 'triangle';
    driftOscA.frequency.value = 210;

    driftOscB = ctx.createOscillator();
    driftOscB.type = 'sine';
    driftOscB.frequency.value = 315;

    // Gentle 16Hz modulation gives the electric mag-drift a crisp tactile "sizzle"
    driftLfo = ctx.createOscillator();
    driftLfo.type = 'sine';
    driftLfo.frequency.value = 16;
    driftLfoGain = ctx.createGain();
    driftLfoGain.gain.value = 18;
    driftLfo.connect(driftLfoGain);
    driftLfoGain.connect(driftFilter.frequency);
    driftLfo.start();

    driftOscA.connect(driftFilter);
    driftOscB.connect(driftFilter);
    driftFilter.connect(driftGain);
    driftGain.connect(masterGain);
    driftOscA.start();
    driftOscB.start();

    // --- 5. Warm Pink Noise for Drift Air & High-Speed Wind ---
    pinkBuffer = createPinkNoiseBuffer(ctx, 2.0);

    const driftAirSrc = ctx.createBufferSource();
    driftAirSrc.buffer = pinkBuffer;
    driftAirSrc.loop = true;
    driftAirFilter = ctx.createBiquadFilter();
    driftAirFilter.type = 'bandpass';
    driftAirFilter.frequency.value = 680;
    driftAirFilter.Q.value = 1.4;
    driftAirGain = ctx.createGain();
    driftAirGain.gain.value = 0;
    driftAirSrc.connect(driftAirFilter);
    driftAirFilter.connect(driftAirGain);
    driftAirGain.connect(masterGain);
    driftAirSrc.start();

    const windSrc = ctx.createBufferSource();
    windSrc.buffer = pinkBuffer;
    windSrc.loop = true;
    windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 460;
    windFilter.Q.value = 0.7;
    windGain = ctx.createGain();
    windGain.gain.value = 0;
    windSrc.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(masterGain);
    windSrc.start();

    unlocked = true;
  };

  const unlock = () => {
    ensureContext();
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {
        // Ignore autoplay rejection until next gesture
      });
    }
  };

  const setMuted = (next: boolean) => {
    muted = next;
    if (ctx && masterGain) {
      masterGain.gain.setTargetAtTime(muted ? 0 : 0.48, ctx.currentTime, 0.045);
    }
  };

  const playTone = (
    freqStart: number,
    freqEnd: number,
    duration: number,
    gainPeak: number,
    type: OscillatorType = 'sine',
    delay = 0
  ) => {
    if (!ctx || !masterGain || muted || ctx.state !== 'running') return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), now + duration);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0008, now);
    g.gain.linearRampToValueAtTime(gainPeak, now + 0.018);
    g.gain.exponentialRampToValueAtTime(0.0008, now + duration);
    osc.connect(g);
    g.connect(masterGain);
    osc.start(now);
    osc.stop(now + duration + 0.03);
  };

  const playAirBurst = (
    duration: number,
    freqStart: number,
    freqEnd: number,
    gainPeak: number
  ) => {
    if (!ctx || !masterGain || !pinkBuffer || muted || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = pinkBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(freqStart, now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(80, freqEnd), now + duration);
    filter.Q.value = 1.2;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0008, now);
    g.gain.linearRampToValueAtTime(gainPeak, now + 0.035);
    g.gain.exponentialRampToValueAtTime(0.0008, now + duration);
    src.connect(filter);
    filter.connect(g);
    g.connect(masterGain);
    src.start(now);
    src.stop(now + duration + 0.03);
  };

  const playChargeChime = (tier: 1 | 2) => {
    if (tier === 1) {
      playTone(784, 784, 0.16, 0.09, 'sine', 0);
      playTone(1174.6, 1174.6, 0.22, 0.075, 'triangle', 0.03);
    } else {
      playTone(1046.5, 1046.5, 0.18, 0.1, 'sine', 0);
      playTone(1567.9, 1567.9, 0.28, 0.08, 'sine', 0.035);
    }
  };

  const update = (frame: RaceAudioFrame) => {
    if (!unlocked || !ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    const s = Math.max(0, Math.min(1.45, Math.abs(frame.speedRatio)));

    if (!frame.active) {
      subGain?.gain.setTargetAtTime(0, now, 0.09);
      invGain?.gain.setTargetAtTime(0, now, 0.09);
      turbineGain?.gain.setTargetAtTime(0, now, 0.08);
      driftGain?.gain.setTargetAtTime(0, now, 0.07);
      driftAirGain?.gain.setTargetAtTime(0, now, 0.07);
      windGain?.gain.setTargetAtTime(0, now, 0.09);
      prevDrifting = false;
      prevDriftCharge = 0;
      return;
    }

    // Smooth Aether EV frequency mapping (no harsh buzz at idle or top speed)
    const boostShift = frame.boosting ? 22 : 0;
    const subFreq = 46 + s * 68 + (frame.boosting ? 16 : 0);
    const invBase = 92 + s * 165 + boostShift * 1.4;
    const turbineFreq = 360 + s * 620 + (frame.boosting ? 260 : 0);

    subOsc?.frequency.setTargetAtTime(subFreq, now, 0.05);
    subGain?.gain.setTargetAtTime(0.055 + s * 0.09 + (frame.boosting ? 0.035 : 0), now, 0.06);

    invOscA?.frequency.setTargetAtTime(invBase, now, 0.045);
    invOscB?.frequency.setTargetAtTime(invBase * (frame.boosting ? 1.505 : 1.502), now, 0.045);
    invFilter?.frequency.setTargetAtTime(360 + s * 980 + (frame.boosting ? 650 : 0), now, 0.06);
    invGain?.gain.setTargetAtTime(0.03 + s * 0.068 + (frame.boosting ? 0.032 : 0), now, 0.055);

    // Turbine shimmer blooms smoothly at cruising speed & glows during boost
    const turbVol = Math.max(0, (s - 0.15) * 0.028) + (frame.boosting ? 0.032 : 0);
    turbineOsc?.frequency.setTargetAtTime(turbineFreq, now, 0.055);
    turbineGain?.gain.setTargetAtTime(turbVol, now, 0.06);

    // Magnetic hover-drift hum + gentle charge-ready crystalline chimes
    const driftActive = frame.drifting && s > 0.25;
    if (driftActive) {
      if (!prevDrifting) {
        // Subtle tactile engage pulse when initiating a drift
        playTone(190, 290, 0.11, 0.065, 'sine', 0);
      }
      if (prevDriftCharge < 0.45 && frame.driftCharge >= 0.45) {
        playChargeChime(1);
      } else if (prevDriftCharge < 0.85 && frame.driftCharge >= 0.85) {
        playChargeChime(2);
      }
    }
    prevDrifting = driftActive;
    prevDriftCharge = driftActive ? frame.driftCharge : 0;

    const charge = frame.driftCharge;
    const dBase = 195 + charge * 255;
    driftOscA?.frequency.setTargetAtTime(dBase, now, 0.04);
    driftOscB?.frequency.setTargetAtTime(dBase * 1.5, now, 0.04);
    driftFilter?.frequency.setTargetAtTime(520 + charge * 820, now, 0.045);
    driftLfo?.frequency.setTargetAtTime(14 + charge * 18, now, 0.05);
    driftGain?.gain.setTargetAtTime(driftActive ? 0.042 + charge * 0.045 : 0, now, 0.05);
    driftAirFilter?.frequency.setTargetAtTime(580 + charge * 620, now, 0.05);
    driftAirGain?.gain.setTargetAtTime(driftActive ? 0.035 + charge * 0.025 : 0, now, 0.05);

    // Warm cinematic airflow (ramps smoothly at high speed / boost)
    const windVol =
      s > 0.52 || frame.boosting
        ? Math.min(0.11, Math.max(0, s - 0.52) * 0.1 + (frame.boosting ? 0.05 : 0))
        : 0;
    windFilter?.frequency.setTargetAtTime(380 + s * 560 + (frame.boosting ? 280 : 0), now, 0.09);
    windGain?.gain.setTargetAtTime(windVol, now, 0.09);
  };

  const playBoostPad = () => {
    unlock();
    // Silky rising Aether surge + warm sub kick + bright shimmer chord
    playAirBurst(0.48, 360, 1450, 0.24);
    playTone(120, 62, 0.22, 0.22, 'sine', 0);
    playTone(261.63, 523.25, 0.26, 0.11, 'triangle', 0);
    playTone(392.0, 783.99, 0.3, 0.09, 'sine', 0.03);
    playTone(523.25, 1046.5, 0.38, 0.085, 'sine', 0.07);
  };

  const playMiniTurbo = () => {
    unlock();
    playAirBurst(0.36, 480, 1650, 0.18);
    playTone(329.63, 659.25, 0.22, 0.1, 'triangle', 0);
    playTone(493.88, 987.77, 0.26, 0.085, 'sine', 0.035);
  };

  const playWallScrape = () => {
    if (!ctx || muted || ctx.state !== 'running') return;
    const nowMs = performance.now();
    if (nowMs - lastWallPlay < 190) return;
    lastWallPlay = nowMs;
    // Soft energy-shield thump instead of harsh square-wave buzz
    playTone(150, 64, 0.16, 0.24, 'triangle', 0);
    playAirBurst(0.14, 920, 320, 0.16);
  };

  const playLapComplete = (isNewBest: boolean) => {
    unlock();
    const notes = isNewBest ? [523.25, 659.25, 783.99, 1046.5] : [440, 554.37, 659.25];
    notes.forEach((freq, i) => {
      playTone(freq, freq, 0.26, 0.12, 'sine', i * 0.085);
      playTone(freq * 2, freq * 2, 0.2, 0.035, 'triangle', i * 0.085);
    });
    if (isNewBest) {
      playTone(1318.5, 1567.98, 0.42, 0.09, 'sine', 0.32);
    }
  };

  const playPickup = (kind: PowerUpType) => {
    unlock();
    const rootByKind: Record<PowerUpType, number> = {
      nitro: 587.33,
      shunt: 440.0,
      bolt: 659.25,
      barge: 493.88,
      mine: 392.0,
      shield: 523.25,
      repair: 554.37,
      shock: 622.25,
    };
    const f = rootByKind[kind];
    playTone(f, f * 1.25, 0.12, 0.095, 'sine', 0);
    playTone(f * 1.5, f * 2.0, 0.18, 0.08, 'triangle', 0.055);
  };

  const playFire = (kind: PowerUpType) => {
    unlock();
    switch (kind) {
      case 'nitro':
        playBoostPad();
        break;
      case 'shunt':
        playAirBurst(0.28, 700, 1800, 0.16);
        playTone(300, 740, 0.22, 0.14, 'triangle', 0);
        playTone(150, 82, 0.2, 0.18, 'sine', 0);
        break;
      case 'bolt':
        for (let i = 0; i < 3; i++) {
          playTone(880 + i * 85, 340, 0.11, 0.095, 'triangle', i * 0.075);
        }
        break;
      case 'barge':
        playAirBurst(0.45, 280, 110, 0.24);
        playTone(220, 56, 0.38, 0.26, 'sine', 0);
        playTone(440, 110, 0.3, 0.12, 'triangle', 0.02);
        break;
      case 'mine':
        playTone(320, 190, 0.14, 0.14, 'sine', 0);
        playTone(640, 640, 0.08, 0.07, 'triangle', 0.09);
        break;
      case 'shield':
        playTone(440, 659.25, 0.22, 0.1, 'sine', 0);
        playTone(659.25, 987.77, 0.3, 0.085, 'sine', 0.06);
        break;
      case 'repair':
        playTone(523.25, 523.25, 0.16, 0.1, 'sine', 0);
        playTone(659.25, 659.25, 0.18, 0.1, 'sine', 0.07);
        playTone(783.99, 1046.5, 0.26, 0.09, 'sine', 0.14);
        break;
      case 'shock':
        playAirBurst(0.42, 1600, 420, 0.18);
        playTone(780, 195, 0.34, 0.14, 'triangle', 0);
        playTone(1174, 293, 0.28, 0.08, 'sine', 0.05);
        break;
    }
  };

  const playHit = (shielded: boolean) => {
    unlock();
    if (shielded) {
      playTone(987.77, 523.25, 0.2, 0.13, 'sine', 0);
      playTone(1480, 740, 0.16, 0.07, 'triangle', 0.02);
    } else {
      playAirBurst(0.26, 620, 140, 0.26);
      playTone(140, 48, 0.28, 0.28, 'triangle', 0);
    }
  };

  const playCountdownTick = (step: 3 | 2 | 1 | 0) => {
    unlock();
    if (step === 0) {
      // Bright soaring GO! chord + subtle air whoosh
      playAirBurst(0.38, 520, 1800, 0.2);
      playTone(523.25, 523.25, 0.42, 0.14, 'triangle', 0);
      playTone(659.25, 659.25, 0.42, 0.12, 'sine', 0.02);
      playTone(783.99, 783.99, 0.48, 0.12, 'sine', 0.04);
      playTone(1046.5, 1046.5, 0.55, 0.11, 'sine', 0.06);
    } else {
      const pitch = step === 3 ? 392.0 : step === 2 ? 440.0 : 493.88;
      playTone(pitch, pitch, 0.22, 0.14, 'triangle', 0);
      playTone(pitch * 2, pitch * 2, 0.18, 0.06, 'sine', 0.01);
    }
  };

  const playSpinOut = () => {
    unlock();
    // Punchy impact thud + dramatic descending hover-turbine spin wobble
    playAirBurst(0.45, 780, 120, 0.28);
    playTone(170, 44, 0.34, 0.28, 'triangle', 0);
    playTone(540, 180, 0.55, 0.14, 'sine', 0.04);
    playTone(720, 220, 0.48, 0.08, 'triangle', 0.12);
  };

  const playOvertake = () => {
    unlock();
    playTone(587.33, 587.33, 0.11, 0.09, 'sine', 0);
    playTone(880.0, 1046.5, 0.18, 0.095, 'triangle', 0.055);
  };

  const playNearMiss = () => {
    unlock();
    playAirBurst(0.18, 1800, 620, 0.16);
    playTone(1046.5, 1318.5, 0.12, 0.075, 'sine', 0);
  };

  const playLockOn = () => {
    unlock();
    playTone(1244.5, 1244.5, 0.06, 0.07, 'sine', 0);
    playTone(1567.98, 1567.98, 0.07, 0.06, 'sine', 0.05);
  };

  const playSlingshot = () => {
    unlock();
    playAirBurst(0.42, 420, 1750, 0.22);
    playTone(329.63, 783.99, 0.28, 0.12, 'triangle', 0);
    playTone(493.88, 1174.66, 0.32, 0.09, 'sine', 0.04);
  };

  const dispose = () => {
    if (ctx) {
      ctx.close().catch(() => {});
      ctx = null;
    }
  };

  return {
    unlock,
    setMuted,
    isMuted: () => muted,
    update,
    playBoostPad,
    playMiniTurbo,
    playWallScrape,
    playLapComplete,
    playPickup,
    playFire,
    playHit,
    playCountdownTick,
    playSpinOut,
    playOvertake,
    playNearMiss,
    playLockOn,
    playSlingshot,
    dispose,
  };
}
