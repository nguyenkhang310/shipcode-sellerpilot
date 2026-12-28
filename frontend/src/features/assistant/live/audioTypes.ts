export const REPLY_SAMPLE_RATE = 24_000;
export const MAX_PLAYBACK_SECONDS = 120;
export const NATIVE_REPLY_RATE = 1.08;
export const WEB_REPLY_RATE = 1.05;
export const NATIVE_VI_REPLY_RATE = 1.055;
export const WEB_VI_REPLY_RATE = 1.04;
const MAX_VOICE_GAIN = 7;
const TARGET_VOICE_RMS = .33;
const GAIN_WINDOW = REPLY_SAMPLE_RATE / 50;

/** Use one gain across the utterance to preserve the stress and pauses in speech. */
export class ReplyVolume {
  private readonly gain: number;

  constructor(utterance: Uint8Array) {
    const samples = new DataView(utterance.buffer, utterance.byteOffset, utterance.byteLength);
    let total = 0;
    let active = 0;
    for (let start = 0; start < utterance.length; start += GAIN_WINDOW * 2) {
      let energy = 0;
      let count = 0;
      const end = Math.min(start + GAIN_WINDOW * 2, utterance.length);
      for (let offset = start; offset + 1 < end; offset += 8) {
        energy += (samples.getInt16(offset, true) / 32768) ** 2;
        count++;
      }
      if (count && energy / count >= .017 ** 2) {
        total += energy;
        active += count;
      }
    }
    this.gain = active ? Math.min(MAX_VOICE_GAIN, Math.max(1, TARGET_VOICE_RMS / Math.sqrt(total / active))) : 1;
  }

  sample(sample: number) {
    const amplified = sample * this.gain;
    const peak = Math.abs(amplified);
    return peak <= .70 ? amplified : Math.sign(amplified) * (.70 + .27 * (1 - Math.exp(-((peak - .70) / .27))));
  }
}

const ENVELOPE_SECONDS = .05;

/** Loudness of an utterance every 50 ms, relative to its loudest moment. */
export function voiceEnvelope(pcm: Uint8Array) {
  const samples = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const step = Math.round(REPLY_SAMPLE_RATE * ENVELOPE_SECONDS) * 2;
  const envelope = new Float32Array(Math.ceil(pcm.length / step));
  let loudest = .02;
  for (let index = 0; index < envelope.length; index++) {
    let energy = 0, count = 0;
    const end = Math.min((index + 1) * step, pcm.length);
    for (let offset = index * step; offset + 1 < end; offset += 12) {
      energy += (samples.getInt16(offset, true) / 32768) ** 2;
      count++;
    }
    envelope[index] = Math.sqrt(energy / (count || 1));
    loudest = Math.max(loudest, envelope[index]!);
  }
  return envelope.map(value => value / loudest);
}

export const envelopeAt = (envelope: Float32Array, seconds: number) =>
  seconds < 0 ? 0 : envelope[Math.floor(seconds / ENVELOPE_SECONDS)] ?? 0;

export type AudioCallbacks = {
  vietnamese?: boolean;
  microphone: (pcm: Uint8Array, rate: number) => void;
  speaking: (playing: boolean) => void;
  playbackIssue?: () => void;
  inputIssue?: () => void;
};

export type LiveAudio = {
  start: (afterCue?: Promise<void>) => Promise<void>;
  mute: (muted: boolean) => void;
  restartInput: () => Promise<void>;
  play: (pcm: Uint8Array) => void;
  flush: () => void;
  interrupt: () => void;
  /** Loudness from 0 to 1 of the reply being heard right now. */
  level?: () => number;
  close: () => void;
};
