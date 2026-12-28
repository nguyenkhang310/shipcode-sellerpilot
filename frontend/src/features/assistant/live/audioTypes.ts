export const REPLY_SAMPLE_RATE = 24_000;
export const MAX_PLAYBACK_SECONDS = 120;
export const NATIVE_REPLY_RATE = 1.08;
export const WEB_REPLY_RATE = 1.05;
export const NATIVE_VI_REPLY_RATE = 1.055;
export const WEB_VI_REPLY_RATE = 1.04;
const MAX_VOICE_GAIN = 12;
const TARGET_VOICE_RMS = .56;
const PEAK_LIMIT = .97;
/** Peaks reach a little past full scale and are rounded off there. */
const SOFT_LIMIT = 1.25;
const ROUND_FROM = .72;
const ROUND_ROOM = PEAK_LIMIT - ROUND_FROM;
const KNEE = 1.6;
const SQUEEZE = .48;
const BLOCK = 48; // 2 ms at 24 kHz
const LOOK_AHEAD = 2;
const ATTACK = 1 - Math.exp(-BLOCK / (REPLY_SAMPLE_RATE * .006));
const RELEASE = 1 - Math.exp(-BLOCK / (REPLY_SAMPLE_RATE * .07));
const RUMBLE_HZ = 110, PRESENCE_HZ = 3000, PRESENCE_DB = 6;

type Filter = readonly [number, number, number, number, number];
/** Phone speakers cannot play the lowest rumble; it only uses up loudness. */
const RUMBLE = ((): Filter => {
  const w = 2 * Math.PI * RUMBLE_HZ / REPLY_SAMPLE_RATE, cos = Math.cos(w), alpha = Math.sin(w) / Math.SQRT2, a0 = 1 + alpha;
  return [(1 + cos) / 2 / a0, -(1 + cos) / a0, (1 + cos) / 2 / a0, -2 * cos / a0, (1 - alpha) / a0];
})();
/** The range that carries consonants, where hearing is sharpest. */
const PRESENCE = ((): Filter => {
  const w = 2 * Math.PI * PRESENCE_HZ / REPLY_SAMPLE_RATE, cos = Math.cos(w), alpha = Math.sin(w) / 1.4;
  const boost = 10 ** (PRESENCE_DB / 40), a0 = 1 + alpha / boost;
  return [(1 + alpha * boost) / a0, -2 * cos / a0, (1 - alpha * boost) / a0, -2 * cos / a0, (1 - alpha / boost) / a0];
})();

function filter(samples: Float32Array, [b0, b1, b2, a1, a2]: Filter) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i]!, y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x; y2 = y1; y1 = y;
    samples[i] = y;
  }
}

/**
 * Makes a reply loud and clear on a small speaker without flattening it. One
 * gain covers the utterance, so stress and pauses keep their proportions; only
 * the few peaks that would clip are eased down, a moment before they arrive.
 * A reply played in several pieces passes `reply`, so that each piece continues at the same level.
 */
export function loudReply(pcm: Uint8Array, reply = { energy: 0, active: 0 }): Float32Array {
  const source = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  const samples = new Float32Array(pcm.length >> 1);
  for (let i = 0; i < samples.length; i++) samples[i] = source.getInt16(i * 2, true) / 32768;
  filter(samples, RUMBLE);
  filter(samples, PRESENCE);

  const blocks = Math.ceil(samples.length / BLOCK);
  const peaks = new Float32Array(blocks);
  let total = 0, active = 0;
  // Silence between words must not count, or slow speech would be turned up more.
  for (let block = 0; block < blocks; block++) {
    const end = Math.min((block + 1) * BLOCK, samples.length);
    let energy = 0, peak = 0;
    for (let i = block * BLOCK; i < end; i++) {
      const value = Math.abs(samples[i]!);
      energy += value * value;
      if (value > peak) peak = value;
    }
    peaks[block] = peak;
    if (energy / BLOCK >= .017 ** 2) { total += energy; active += end - block * BLOCK; }
  }
  reply.energy += total;
  reply.active += active;
  const level = active ? Math.sqrt(reply.energy / reply.active) : 0;
  const gain = level ? Math.min(MAX_VOICE_GAIN, Math.max(1, TARGET_VOICE_RMS / level)) : 1;
  // Louder syllables come down a little, slowly enough to keep the melody of the sentence.
  const knee = level * KNEE;
  let loudness = 0;

  let held = 1;
  let from = 1;
  for (let block = 0; block < blocks; block++) {
    let peak = 0;
    for (let next = block; next <= Math.min(blocks - 1, block + LOOK_AHEAD); next++) peak = Math.max(peak, peaks[next]!);
    loudness += (peak - loudness) * (peak > loudness ? ATTACK : RELEASE);
    const eased = loudness > knee ? (knee / loudness) ** SQUEEZE : 1;
    const wanted = Math.min(eased, SOFT_LIMIT / Math.max(SOFT_LIMIT, peak * gain));
    held = wanted < held ? wanted : held + (wanted - held) * RELEASE;
    const start = block * BLOCK, end = Math.min(start + BLOCK, samples.length);
    for (let i = start; i < end; i++) {
      const value = samples[i]! * gain * (from + (held - from) * (i - start) / BLOCK);
      const size = value < 0 ? -value : value;
      samples[i] = size <= ROUND_FROM ? value
        : (value < 0 ? -1 : 1) * (ROUND_FROM + ROUND_ROOM * Math.tanh((size - ROUND_FROM) / ROUND_ROOM));
    }
    from = held;
  }
  return samples;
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

const STEP_SECONDS = .02;
const STEP_BYTES = REPLY_SAMPLE_RATE * STEP_SECONDS * 2;
const QUIET_RMS = .01;
/** Longer than the closure inside a word such as "tiếp tục". */
const PAUSE_STEPS = 7;
/** Speech in hand before the reply starts, and the shortest piece worth playing. */
const START_SECONDS = 1.3, PIECE_SECONDS = .8;
/** The next piece leaves when this much is left to hear. */
const LEAD_SECONDS = 1.6;
const NO_PAUSE_SECONDS = 3;

/** One reply as it arrives: when there is voice in it, and where it can be divided without being heard. */
export class ReplyTimeline {
  complete = false;
  /** Level shared by the pieces of this reply. */
  readonly loudness = { energy: 0, active: 0 };
  private readonly levels: number[] = [];
  /** Seconds of voice up to the end of every step. */
  private readonly voiced: number[] = [];
  private energy = 0;
  private filled = 0;

  get seconds() { return this.levels.length * STEP_SECONDS; }

  add(pcm: Uint8Array) {
    const samples = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    for (let offset = 0; offset + 1 < pcm.length; offset += 2) {
      this.energy += (samples.getInt16(offset, true) / 32768) ** 2;
      this.filled += 2;
      if (this.filled < STEP_BYTES) continue;
      const level = Math.sqrt(this.energy * 2 / STEP_BYTES);
      this.voiced.push((this.voiced.at(-1) ?? 0) + (level > QUIET_RMS ? STEP_SECONDS : 0));
      this.levels.push(level);
      this.energy = this.filled = 0;
    }
  }

  /** Seconds of voice, pauses left out, up to a moment of the reply. */
  voice(until = Infinity) {
    return this.voiced[Math.min(this.voiced.length, Math.floor(until / STEP_SECONDS + 1e-6)) - 1] ?? 0;
  }

  /**
   * Where the next piece can end, in bytes from the start of the reply, or 0 to wait for more.
   * `from` is where that piece begins and `ahead` how many seconds are still to be heard before it.
   */
  divide(from: number, ahead: number) {
    const first = Math.ceil(from / STEP_BYTES + PIECE_SECONDS / STEP_SECONDS), held = this.seconds - from / STEP_BYTES * STEP_SECONDS;
    if (ahead > LEAD_SECONDS || held < START_SECONDS) return 0;
    // The last pause gives the longest piece, and so the fewest divisions.
    for (let end = this.levels.length, start = end; end > first; end = --start) {
      while (start > 0 && this.levels[start - 1]! <= QUIET_RMS) start--;
      const middle = Math.floor((start + end) / 2);
      if (end - start >= PAUSE_STEPS && middle >= first) return middle * STEP_BYTES;
      if (start <= first) break;
    }
    if (held < NO_PAUSE_SECONDS || ahead > .4) return 0;
    let quietest = first;
    for (let step = first; step < this.levels.length - 5; step++) if (this.levels[step]! < this.levels[quietest]!) quietest = step;
    return quietest * STEP_BYTES;
  }
}

/** The moment of a reply that is being heard. */
export type Heard = { reply: ReplyTimeline; seconds: number };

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
  /** Adds a packet to the reply under way, which starts as soon as its first phrase is in. */
  play: (pcm: Uint8Array) => ReplyTimeline | undefined;
  flush: () => void;
  interrupt: () => void;
  /** Loudness from 0 to 1 of the reply being heard right now. */
  level?: () => number;
  heard?: () => Heard | undefined;
  close: () => void;
};
