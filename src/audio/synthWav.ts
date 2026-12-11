/**
 * Pure TypeScript 16-bit PCM WAV synthesizer for original, copyright-free
 * 1947 Hotel Bellweather telephone switchboard sound effects.
 *
 * Served directly by Express at /audio/patch-ring.wav and /audio/click.wav so
 * Conversation Relay can play them inline via {"type": "play", "source": "..."}
 * when patching callers between hotel extensions.
 */

const SAMPLE_RATE = 16000;

function encodeWav(samples: Int16Array, sampleRate = SAMPLE_RATE): Buffer {
  const dataSize = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write("WAVE", 8);
  buffer.write("fmt ", 12);
  buffer.writeUInt32LE(16, 16); // PCM fmt chunk size
  buffer.writeUInt16LE(1, 20); // PCM linear
  buffer.writeUInt16LE(1, 22); // Mono
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28); // ByteRate
  buffer.writeUInt16LE(2, 32); // BlockAlign
  buffer.writeUInt16LE(16, 34); // BitsPerSample
  buffer.write("data", 36);
  buffer.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < samples.length; i += 1) {
    buffer.writeInt16LE(samples[i], 44 + i * 2);
  }
  return buffer;
}

/**
 * Generates a short mechanical brass switchboard plug click (0.28s) followed by
 * a warm single vintage North American 440Hz + 480Hz ringback burst (0.95s)
 * and a subtle receiver pickup click at the end (~1.45s total).
 */
export function buildPatchRingWav(): Buffer {
  const durationSec = 1.45;
  const totalSamples = Math.floor(SAMPLE_RATE * durationSec);
  const samples = new Int16Array(totalSamples);

  for (let i = 0; i < totalSamples; i += 1) {
    const t = i / SAMPLE_RATE;
    let signal = 0;

    // 1. Switchboard plug-in mechanical thump + metallic click (0.04s - 0.14s)
    if (t >= 0.04 && t <= 0.14) {
      const local = t - 0.04;
      const env = Math.exp(-local * 55);
      signal +=
        env *
        (0.35 * Math.sin(2 * Math.PI * 190 * local) +
          0.2 * Math.sin(2 * Math.PI * 1350 * local));
    }

    // 2. Vintage 440Hz + 480Hz dual-tone telephone ringback (0.25s - 1.15s)
    if (t >= 0.25 && t <= 1.15) {
      const local = t - 0.25;
      const attack = Math.min(1, local / 0.02);
      const release = Math.min(1, (1.15 - t) / 0.03);
      const env = attack * release;
      // Subtle 20Hz vintage bell cadence modulation
      const warble = 0.85 + 0.15 * Math.sin(2 * Math.PI * 20 * local);
      signal +=
        env *
        warble *
        0.18 *
        (Math.sin(2 * Math.PI * 440 * t) + Math.sin(2 * Math.PI * 480 * t));
    }

    // 3. Soft receiver lift click (1.28s - 1.36s)
    if (t >= 1.28 && t <= 1.36) {
      const local = t - 1.28;
      const env = Math.exp(-local * 75);
      signal += env * 0.28 * Math.sin(2 * Math.PI * 820 * local);
    }

    const clamped = Math.max(-1, Math.min(1, signal));
    samples[i] = Math.round(clamped * 32767);
  }

  return encodeWav(samples);
}

/**
 * Generates a crisp 0.22s switchboard cord flash click (used when flashing back to Operator 0).
 */
export function buildSwitchClickWav(): Buffer {
  const durationSec = 0.22;
  const totalSamples = Math.floor(SAMPLE_RATE * durationSec);
  const samples = new Int16Array(totalSamples);

  for (let i = 0; i < totalSamples; i += 1) {
    const t = i / SAMPLE_RATE;
    let signal = 0;
    if (t >= 0.03 && t <= 0.14) {
      const local = t - 0.03;
      const env = Math.exp(-local * 60);
      signal +=
        env *
        (0.3 * Math.sin(2 * Math.PI * 260 * local) +
          0.18 * Math.sin(2 * Math.PI * 1650 * local));
    }
    const clamped = Math.max(-1, Math.min(1, signal));
    samples[i] = Math.round(clamped * 32767);
  }

  return encodeWav(samples);
}
