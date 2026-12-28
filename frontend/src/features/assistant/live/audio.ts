import { AudioModule, createAudioPlayer, requestRecordingPermissionsAsync, setAudioModeAsync } from 'expo-audio';
import { File, Paths } from 'expo-file-system';
import { createMessageId } from '../../../api/chatRequests';
import {
  MAX_PLAYBACK_SECONDS, NATIVE_REPLY_RATE, NATIVE_VI_REPLY_RATE, REPLY_SAMPLE_RATE,
  ReplyTimeline, envelopeAt, loudReply, voiceEnvelope, type AudioCallbacks, type LiveAudio,
} from './audioTypes';
import { noteNativeAudioRelease, openLoudspeaker, runNativeAudioWork, waitForNativeAudioRelease } from './nativeAudioSession';

const BYTES_PER_SECOND = REPLY_SAMPLE_RATE * 2;
type Clip = { file: File; ready: Promise<void>; bytes: number; envelope: Float32Array; reply: ReplyTimeline; start: number };
type Playback = {
  clip: Clip;
  player?: ReturnType<typeof createAudioPlayer>;
  listener?: { remove: () => void };
  timer?: ReturnType<typeof setTimeout>;
  retried: boolean;
  position: number;
};

const PLAYBACK_STALL_MS = 2600;
function wav(pcm: Uint8Array, reply: ReplyTimeline) {
  const voice = loudReply(pcm, reply.loudness);
  const size = voice.length * 2;
  const result = new Uint8Array(44 + size);
  const header = new DataView(result.buffer);
  header.setUint32(0, 0x52494646); // RIFF
  header.setUint32(4, 36 + size, true);
  header.setUint32(8, 0x57415645); // WAVE
  header.setUint32(12, 0x666d7420); // fmt
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, REPLY_SAMPLE_RATE, true);
  header.setUint32(28, BYTES_PER_SECOND, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  header.setUint32(36, 0x64617461); // data
  header.setUint32(40, size, true);
  const fade = Math.min(Math.round(REPLY_SAMPLE_RATE * .003), voice.length >> 1);
  for (let i = 0; i < voice.length; i++) {
    const edge = fade ? Math.min(1, i / fade, (voice.length - 1 - i) / fade) : 1;
    header.setInt16(44 + i * 2, Math.round(voice[i]! * edge * 32767), true);
  }
  return result;
}

export function createLiveAudio(callbacks: AudioCallbacks): LiveAudio {
  const Stream = AudioModule.AudioStream;
  if (!Stream) throw new Error('Bản app này chưa hỗ trợ micro Live. Cập nhật Expo Go hỗ trợ SDK 58 hoặc mở app bằng web.');
  const stream = new Stream({ sampleRate: 16_000, channels: 1, encoding: 'int16' });
  const playbackRate = callbacks.vietnamese ? NATIVE_VI_REPLY_RATE : NATIVE_REPLY_RATE;
  let current: Playback | undefined;
  let closed = false, muted = false, playing = false, capturing = false, configured = false;
  let playbackMode = false;
  let queuedBytes = 0, bufferedBytes = 0;
  let replyOverflow = false;
  let receivingReply = false;
  let reply = new ReplyTimeline();
  /** Bytes of the reply already handed to the player. */
  let sent = 0;
  let buffer = new Uint8Array(BYTES_PER_SECOND * 4);
  const queue: Clip[] = [];
  const mic = stream.addListener('audioStreamBuffer', packet => {
    // Keep playback out of the mic on devices without acoustic echo cancellation.
    if (!closed && !muted && !playing && !receivingReply && packet.channels === 1) {
      const pcm = new Uint8Array(packet.data);
      const frameBytes = Math.round(packet.sampleRate * .02) * 2;
      for (let offset = 0; frameBytes > 0 && offset + 1 < pcm.length; offset += frameBytes) {
        if (closed || muted || playing || receivingReply) break;
        callbacks.microphone(pcm.subarray(offset, Math.min(offset + frameBytes, pcm.length & ~1)), packet.sampleRate);
      }
    }
  });
  function removeFile(item: File | undefined) {
    try { item?.delete(); } catch { /* A failed write may leave no file to delete. */ }
  }
  function releasePlayback(attempt: Playback) {
    clearTimeout(attempt.timer);
    attempt.listener?.remove();
    attempt.listener = undefined;
    if (attempt.player) {
      try { attempt.player.release(); } catch { /* Native media services may already have reset. */ }
      attempt.player = undefined;
      noteNativeAudioRelease();
    }
  }

  function disposeClip(clip: Clip) {
    queuedBytes -= clip.bytes;
    void clip.ready.finally(() => removeFile(clip.file)).catch(() => {});
  }

  function finishClip(attempt: Playback, missedAudio = false) {
    if (current !== attempt) return;
    current = undefined;
    releasePlayback(attempt);
    disposeClip(attempt.clip);
    if (missedAudio) callbacks.playbackIssue?.();
    playNext();
  }

  function nearClipEnd(attempt: Playback, position: number) {
    return position > 0 && position >= attempt.clip.bytes / BYTES_PER_SECOND - .025;
  }

  function watchPlayback(attempt: Playback, player: NonNullable<Playback['player']>) {
    const previous = attempt.position;
    attempt.timer = setTimeout(() => {
      if (current !== attempt || attempt.player !== player) return;
      const position = Math.max(attempt.position, player.currentTime || 0);
      if (nearClipEnd(attempt, position)) {
        finishClip(attempt);
        return;
      }
      if (position > previous + .02) {
        attempt.position = position;
        watchPlayback(attempt, player);
        return;
      }
      if (!attempt.retried) {
        attempt.retried = true;
        releasePlayback(attempt);
        // A route interruption can pause a local file without delivering a finish event.
        void startPlayback(attempt);
      } else {
        finishClip(attempt, true);
      }
    }, PLAYBACK_STALL_MS);
  }

  async function startPlayback(attempt: Playback) {
    let player: Playback['player'];
    try {
      await Promise.all([syncCapture(), attempt.clip.ready]);
      if (current !== attempt || closed) return;
      const opened = player = attempt.player = createAudioPlayer(attempt.clip.file.uri, {
        keepAudioSessionActive: true, updateInterval: 80,
      });
      opened.shouldCorrectPitch = true;
      opened.setPlaybackRate(playbackRate, 'high');
      attempt.listener = opened.addListener('playbackStatusUpdate', status => {
        if (current !== attempt || attempt.player !== opened) return;
        attempt.position = Math.max(attempt.position, status.currentTime || 0);
        if (status.didJustFinish || !status.playing && !status.isBuffering && nearClipEnd(attempt, status.currentTime)) {
          finishClip(attempt);
        } else feed();
      });
      watchPlayback(attempt, opened);
      if (attempt.position > 0) await opened.seekTo(attempt.position, 0, 0);
      if (current === attempt && attempt.player === opened) opened.play();
    } catch {
      if (attempt.player === player) finishClip(attempt, true);
    }
  }

  function playNext() {
    if (closed || current) return;
    if (!queue.length && feed()) return;
    const clip = queue.shift();
    if (!clip) {
      if (receivingReply) return;
      if (playing) {
        playing = false;
        callbacks.speaking(false);
      }
      resumeMicrophone();
      return;
    }
    const attempt = current = { clip, retried: false, position: 0 };
    if (!playing) {
      playing = true;
      callbacks.speaking(true);
    }
    void startPlayback(attempt);
  }
  function enqueue(size: number) {
    const pcm = buffer.subarray(0, size);
    const chunk = wav(pcm, reply);
    const envelope = voiceEnvelope(pcm);
    const start = sent / BYTES_PER_SECOND;
    sent += size;
    buffer.copyWithin(0, size, bufferedBytes);
    bufferedBytes -= size;
    const file = new File(Paths.cache, `sellerpilot-live-${createMessageId()}.wav`);
    // Prepare the next clip while the current one plays, so it can start without waiting for disk I/O.
    const ready = Promise.resolve().then(() => file.write(chunk));
    void ready.catch(() => {}); // A queued write may fail before playback reaches it.
    queuedBytes += size;
    queue.push({ file, ready, bytes: size, envelope, reply, start });
    playNext();
  }

  /** Hands over the next phrase in time for it to follow the one being heard. */
  function feed() {
    if (closed || !receivingReply || !bufferedBytes) return false;
    const ahead = queuedBytes / BYTES_PER_SECOND - (current ? Math.max(current.position, current.player?.currentTime || 0) : 0);
    const end = reply.divide(sent, ahead);
    if (!end) return false;
    enqueue(end - sent);
    return true;
  }

  function nextReply() {
    reply = new ReplyTimeline();
    sent = 0;
  }

  function flush() {
    if (!receivingReply && !bufferedBytes) return;
    receivingReply = false;
    replyOverflow = false;
    reply.complete = true;
    // The silence after the last word needs no clip of its own.
    if (sent && reply.voice() === reply.voice(sent / BYTES_PER_SECOND)) bufferedBytes = 0;
    if (bufferedBytes) enqueue(bufferedBytes);
    else playNext();
    nextReply();
  }

  function interrupt() {
    const attempt = current;
    current = undefined;
    if (attempt) {
      releasePlayback(attempt);
      disposeClip(attempt.clip);
    }
    for (const clip of queue.splice(0)) disposeClip(clip);
    bufferedBytes = 0;
    replyOverflow = false;
    receivingReply = false;
    nextReply();
    playing = false;
    callbacks.speaking(false);
    if (!closed) resumeMicrophone();
  }
  function syncCapture(restart = false) {
    return runNativeAudioWork(async () => {
      if (closed || !configured) return;
      if ((muted || playing || restart && !receivingReply) && capturing) {
        stream.stop();
        noteNativeAudioRelease();
        capturing = false;
      }
      // Expo's PCM stream uses the record-only audio category on iOS.
      if (playing && !playbackMode) {
        await waitForNativeAudioRelease();
        if (closed || !playing) return;
        await openLoudspeaker();
        playbackMode = true;
      } else if (!muted && !playing && !receivingReply && !capturing) {
        await waitForNativeAudioRelease();
        if (closed || muted || playing || receivingReply) return;
        await stream.start();
        capturing = true;
        playbackMode = false;
      }
    });
  }
  function resumeMicrophone() {
    void syncCapture().catch(() => {
      if (!closed) callbacks.inputIssue?.();
    });
  }
  return {
    async start(afterCue) {
      await afterCue;
      if (closed) return;
      const permission = await requestRecordingPermissionsAsync();
      if (closed) return;
      if (!permission.granted) throw new Error('Bạn cần cấp quyền micro trong Cài đặt để dùng Live.');
      configured = true;
      await syncCapture();
    },
    mute(value) {
      muted = value;
      resumeMicrophone();
    },
    restartInput() { return syncCapture(true); },
    play(pcm) {
      if (closed || !pcm.length || pcm.length % 2) return undefined;
      receivingReply = true;
      if (replyOverflow) return reply;
      const nextSize = bufferedBytes + pcm.length;
      if (queuedBytes + nextSize > BYTES_PER_SECOND * MAX_PLAYBACK_SECONDS) {
        replyOverflow = true;
        callbacks.playbackIssue?.();
        return reply;
      }
      if (nextSize > buffer.length) {
        const larger = new Uint8Array(Math.max(buffer.length * 2, nextSize));
        larger.set(buffer.subarray(0, bufferedBytes));
        buffer = larger;
      }
      buffer.set(pcm, bufferedBytes);
      bufferedBytes = nextSize;
      reply.add(pcm);
      feed();
      return reply;
    },
    flush,
    interrupt,
    level() {
      return current?.player ? envelopeAt(current.clip.envelope, current.player.currentTime || current.position) : 0;
    },
    heard() {
      return current?.player && { reply: current.clip.reply,
        seconds: current.clip.start + Math.max(current.position, current.player.currentTime || 0) };
    },
    close() {
      if (closed) return;
      closed = true;
      interrupt();
      mic.remove();
      void runNativeAudioWork(async () => {
        if (capturing) {
          stream.stop();
          noteNativeAudioRelease();
        }
        stream.release();
        if (configured) await setAudioModeAsync({ allowsRecording: false });
      }).catch(() => {});
    },
  };
}
