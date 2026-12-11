/**
 * Pure TypeScript 16-bit PCM WAV synthesizer for DEAD SIGNAL — 6 original,
 * copyright-free cinematic telephone sound effects played inline over Twilio
 * Conversation Relay via {"type": "play", "source": "..."}.
 *
 * Tuned for 8kHz/16kHz telephony clarity (300Hz–3400Hz band presence) so every
 * effect cuts cleanly through WebRTC and PSTN phone speakers.
 */

const SAMPLE_RATE = 16000;

function encodeWav(samples: Int16Array, sampleRate = SAMPLE_RATE): Buffer {
  const dataSize = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < samples.length; i += 1) {
    buffer.writeInt16LE(samples[i], 44 + i * 2);
  }
  return buffer;
}

function deterministicNoise(index: number): number {
  let x = (index * 374761393 + 668265263) ^ (index >> 13);
  x = Math.imul(x, 1274126177);
  x = x ^ (x >> 16);
  return ((x >>> 0) / 4294967295) * 2 - 1;
}

export type SfxName =
  | "incoming-ring"
  | "power-up"
  | "spark-error"
  | "blast-door"
  | "hijack-static"
  | "airlock-open";

/** 1. Tense bunker relay ring + pickup click (1.2s) */
export function buildIncomingRingWav(): Buffer {
  const durationSec = 1.2;
  const total = Math.floor(SAMPLE_RATE * durationSec);
  const samples = new Int16Array(total);
  for (let i = 0; i < total; i += 1) {
    const t = i / SAMPLE_RATE;
    let s = 0;
    if (t >= 0.05 && t <= 0.85) {
      const env = Math.min(1, (t - 0.05) / 0.02) * Math.min(1, (0.85 - t) / 0.03);
      const pulse = 0.8 + 0.2 * Math.sin(2 * Math.PI * 18 * t);
      s +=
        env *
        pulse *
        0.2 *
        (Math.sin(2 * Math.PI * 440 * t) + Math.sin(2 * Math.PI * 480 * t));
    }
    if (t >= 0.96 && t <= 1.06) {
      const env = Math.exp(-(t - 0.96) * 70);
      s += env * 0.35 * Math.sin(2 * Math.PI * 920 * (t - 0.96));
    }
    samples[i] = Math.round(Math.max(-1, Math.min(1, s)) * 32767);
  }
  return encodeWav(samples);
}

/** 2. Stage 1 cleared: crisp wire snip + rising auxiliary power hum + confirmation chime (1.15s) */
export function buildPowerUpWav(): Buffer {
  const durationSec = 1.15;
  const total = Math.floor(SAMPLE_RATE * durationSec);
  const samples = new Int16Array(total);
  for (let i = 0; i < total; i += 1) {
    const t = i / SAMPLE_RATE;
    let s = 0;
    // Metallic snip click (0.02 - 0.09s)
    if (t >= 0.02 && t <= 0.09) {
      const l = t - 0.02;
      s += Math.exp(-l * 80) * (0.4 * deterministicNoise(i) + 0.3 * Math.sin(2 * Math.PI * 1800 * l));
    }
    // Rising turbine / power-on sweep (0.12 - 0.72s)
    if (t >= 0.12 && t <= 0.75) {
      const l = t - 0.12;
      const env = Math.min(1, l / 0.06) * Math.min(1, (0.75 - t) / 0.15);
      const freq = 180 + l * 620;
      s += env * 0.26 * Math.sin(2 * Math.PI * freq * l);
    }
    // Clean dual-tone emerald confirmation chime (0.70 - 1.10s)
    if (t >= 0.7 && t <= 1.1) {
      const l = t - 0.7;
      const env = Math.exp(-l * 6.5);
      s += env * (0.24 * Math.sin(2 * Math.PI * 660 * l) + 0.2 * Math.sin(2 * Math.PI * 990 * l));
    }
    samples[i] = Math.round(Math.max(-1, Math.min(1, s)) * 32767);
  }
  return encodeWav(samples);
}

/** 3. Mistake penalty: electrical short-circuit zap + harsh red warning buzz (0.95s) */
export function buildSparkErrorWav(): Buffer {
  const durationSec = 0.95;
  const total = Math.floor(SAMPLE_RATE * durationSec);
  const samples = new Int16Array(total);
  for (let i = 0; i < total; i += 1) {
    const t = i / SAMPLE_RATE;
    let s = 0;
    // Electric arc crackle (0.02 - 0.35s)
    if (t >= 0.02 && t <= 0.35) {
      const l = t - 0.02;
      const env = Math.exp(-l * 7);
      const burst = Math.sin(2 * Math.PI * 60 * t) > 0 ? 1 : 0.4;
      s += env * burst * (0.38 * deterministicNoise(i) + 0.25 * Math.sin(2 * Math.PI * 120 * t));
    }
    // Double low warning klaxon (0.36 - 0.88s)
    if ((t >= 0.36 && t <= 0.58) || (t >= 0.64 && t <= 0.88)) {
      const buzz = Math.sign(Math.sin(2 * Math.PI * 220 * t)) * 0.22;
      const harmonic = Math.sin(2 * Math.PI * 311 * t) * 0.16;
      s += buzz + harmonic;
    }
    samples[i] = Math.round(Math.max(-1, Math.min(1, s)) * 32767);
  }
  return encodeWav(samples);
}

/** 4. Stage 2 cleared: keypad confirmation beep + heavy deadbolt clunk + hydraulic hiss (1.35s) */
export function buildBlastDoorWav(): Buffer {
  const durationSec = 1.35;
  const total = Math.floor(SAMPLE_RATE * durationSec);
  const samples = new Int16Array(total);
  for (let i = 0; i < total; i += 1) {
    const t = i / SAMPLE_RATE;
    let s = 0;
    // Access granted double-beep (0.03 - 0.24s)
    if (t >= 0.03 && t <= 0.11) {
      s += 0.24 * Math.sin(2 * Math.PI * 880 * t);
    } else if (t >= 0.14 && t <= 0.24) {
      s += 0.26 * Math.sin(2 * Math.PI * 1175 * t);
    }
    // Heavy metallic deadbolt thud (0.30 - 0.55s)
    if (t >= 0.3 && t <= 0.55) {
      const l = t - 0.3;
      const env = Math.exp(-l * 18);
      s +=
        env *
        (0.45 * Math.sin(2 * Math.PI * 115 * l) +
          0.28 * Math.sin(2 * Math.PI * 340 * l) +
          0.18 * deterministicNoise(i));
    }
    // Hydraulic decompression slide hiss (0.52 - 1.28s)
    if (t >= 0.52 && t <= 1.28) {
      const l = t - 0.52;
      const env = Math.min(1, l / 0.08) * Math.min(1, (1.28 - t) / 0.22);
      // Band-limited noise approximation for telephony hiss
      const n = (deterministicNoise(i) - deterministicNoise(i - 1)) * 0.5;
      s += env * (0.28 * n + 0.14 * Math.sin(2 * Math.PI * 160 * t));
    }
    samples[i] = Math.round(Math.max(-1, Math.min(1, s)) * 32767);
  }
  return encodeWav(samples);
}

/** 5. Director Vance hijack / frequency jammer static burst + eerie descending tone (1.05s) */
export function buildHijackStaticWav(): Buffer {
  const durationSec = 1.05;
  const total = Math.floor(SAMPLE_RATE * durationSec);
  const samples = new Int16Array(total);
  for (let i = 0; i < total; i += 1) {
    const t = i / SAMPLE_RATE;
    let s = 0;
    // Sharp radio squelch static (0.02 - 0.45s)
    if (t >= 0.02 && t <= 0.45) {
      const l = t - 0.02;
      const env = Math.min(1, l / 0.03) * Math.min(1, (0.45 - t) / 0.12);
      s += env * (0.34 * deterministicNoise(i) + 0.16 * Math.sin(2 * Math.PI * 1420 * t));
    }
    // Chilling descending containment intercom chime (0.42 - 1.0s)
    if (t >= 0.42 && t <= 1.0) {
      const l = t - 0.42;
      const env = Math.exp(-l * 4.2);
      const f = l < 0.25 ? 587 : 415; // D5 -> Ab4 tritone tension!
      s += env * (0.28 * Math.sin(2 * Math.PI * f * t) + 0.12 * Math.sin(2 * Math.PI * (f * 0.5) * t));
    }
    samples[i] = Math.round(Math.max(-1, Math.min(1, s)) * 32767);
  }
  return encodeWav(samples);
}

/** 6. Stage 3 victory: airlock hiss + uplifting major triad release chord (1.4s) */
export function buildAirlockOpenWav(): Buffer {
  const durationSec = 1.4;
  const total = Math.floor(SAMPLE_RATE * durationSec);
  const samples = new Int16Array(total);
  for (let i = 0; i < total; i += 1) {
    const t = i / SAMPLE_RATE;
    let s = 0;
    // Airlock seal whoosh (0.02 - 0.55s)
    if (t >= 0.02 && t <= 0.55) {
      const l = t - 0.02;
      const env = Math.min(1, l / 0.05) * Math.min(1, (0.55 - t) / 0.2);
      const n = (deterministicNoise(i) - deterministicNoise(i - 2)) * 0.5;
      s += env * 0.28 * n;
    }
    // Bright triumphant C-E-G harmonic release (0.45 - 1.35s)
    if (t >= 0.45 && t <= 1.35) {
      const l = t - 0.45;
      const env = Math.min(1, l / 0.04) * Math.exp(-l * 3.2);
      const c5 = Math.sin(2 * Math.PI * 523.25 * t);
      const e5 = l > 0.1 ? Math.sin(2 * Math.PI * 659.25 * t) : 0;
      const g5 = l > 0.2 ? Math.sin(2 * Math.PI * 783.99 * t) : 0;
      s += env * (0.2 * c5 + 0.18 * e5 + 0.18 * g5);
    }
    samples[i] = Math.round(Math.max(-1, Math.min(1, s)) * 32767);
  }
  return encodeWav(samples);
}

export function buildAllSfxBuffers(): Record<SfxName, Buffer> {
  return {
    "incoming-ring": buildIncomingRingWav(),
    "power-up": buildPowerUpWav(),
    "spark-error": buildSparkErrorWav(),
    "blast-door": buildBlastDoorWav(),
    "hijack-static": buildHijackStaticWav(),
    "airlock-open": buildAirlockOpenWav(),
  };
}
