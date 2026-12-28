import {
  MAX_PLAYBACK_SECONDS, REPLY_SAMPLE_RATE, WEB_REPLY_RATE, WEB_VI_REPLY_RATE, ReplyVolume, envelopeAt, voiceEnvelope,
  type AudioCallbacks, type LiveAudio,
} from './audioTypes';

const MIC_CONSTRAINTS = {
  channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true, latency: .02,
};

// Integrate neighbouring input samples and emit 40 ms of mono PCM at 16 kHz.
const processorSource = `
class SellerPilotMic extends AudioWorkletProcessor {
  constructor() {
    super();
    this.phase = 0;
    this.total = 0;
    this.count = 0;
    this.offset = 0;
    this.frame = new ArrayBuffer(1280);
    this.view = new DataView(this.frame);
  }
  process(inputs) {
    const input = inputs[0]?.[0];
    if (!input) return true;
    for (const sample of input) {
      this.total += sample;
      this.count++;
      this.phase += 16000;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      const value = Math.max(-1, Math.min(1, this.total / this.count));
      this.view.setInt16(this.offset, value * (value < 0 ? 32768 : 32767), true);
      this.total = 0;
      this.count = 0;
      this.offset += 2;
      if (this.offset === this.frame.byteLength) {
        this.port.postMessage(this.frame, [this.frame]);
        this.frame = new ArrayBuffer(1280);
        this.view = new DataView(this.frame);
        this.offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('sellerpilot-mic', SellerPilotMic);`;

export function createLiveAudio(callbacks: AudioCallbacks): LiveAudio {
  if (!globalThis.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('Để dùng micro trên web, mở SellerPilot bằng localhost hoặc HTTPS.');
  }
  const context = new AudioContext();
  const playbackRate = callbacks.vietnamese ? WEB_VI_REPLY_RATE : WEB_REPLY_RATE;
  let stream: MediaStream | undefined;
  let input: MediaStreamAudioSourceNode | undefined;
  let worklet: AudioWorkletNode | undefined;
  let closed = false, muted = false, playAt = 0;
  let bufferedBytes = 0, replyOverflow = false;
  const packets: Uint8Array[] = [];
  const sources = new Map<AudioBufferSourceNode, { envelope: Float32Array; start: number }>();
  function resetBuffer() {
    packets.length = bufferedBytes = 0;
    replyOverflow = false;
  }
  function interrupt() {
    for (const node of sources.keys()) { node.onended = null; node.stop(); node.disconnect(); }
    sources.clear(); playAt = 0;
    resetBuffer();
    callbacks.speaking(false);
  }
  function scheduleBuffered() {
    if (!bufferedBytes) { resetBuffer(); return; }
    const pcm = new Uint8Array(bufferedBytes);
    let offset = 0;
    for (const packet of packets) {
      pcm.set(packet, offset);
      offset += packet.length;
    }
    resetBuffer();
    const samples = new DataView(pcm.buffer, pcm.byteOffset, pcm.byteLength);
    const volume = new ReplyVolume(pcm);
    const buffer = context.createBuffer(1, pcm.length / 2, REPLY_SAMPLE_RATE);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < channel.length; i++) channel[i] = volume.sample(samples.getInt16(i * 2, true) / 32768);
    const node = context.createBufferSource();
    node.buffer = buffer;
    node.playbackRate.value = playbackRate;
    node.connect(context.destination);
    node.onended = () => {
      node.disconnect();
      sources.delete(node);
      if (!sources.size) {
        playAt = 0;
        callbacks.speaking(false);
      }
    };
    const start = Math.max(playAt, context.currentTime + .015);
    node.start(start);
    sources.set(node, { envelope: voiceEnvelope(pcm), start });
    playAt = start + buffer.duration / playbackRate;
    callbacks.speaking(true);
  }
  async function captureMicrophone() {
    let captured: MediaStream;
    try {
      captured = await navigator.mediaDevices.getUserMedia({ audio: MIC_CONSTRAINTS });
    } catch {
      throw new Error('Chưa mở được micro. Cho phép truy cập micro trong trình duyệt rồi thử lại.');
    }
    if (closed) captured.getTracks().forEach(track => track.stop());
    else {
      stream = captured;
      for (const track of captured.getAudioTracks()) {
        track.enabled = !muted;
        track.addEventListener('ended', () => {
          if (!closed && !muted && stream === captured) callbacks.inputIssue?.();
        });
      }
    }
    return captured;
  }
  return {
    async start(afterCue) {
      const script = URL.createObjectURL(new Blob([processorSource], { type: 'text/javascript' }));
      const module = context.audioWorklet.addModule(script).finally(() => URL.revokeObjectURL(script));
      const capture = afterCue
        ? afterCue.then(() => closed ? undefined : captureMicrophone())
        : captureMicrophone();
      const [, captured] = await Promise.all([context.resume(), capture, module]);
      if (closed || !captured) return;
      input = context.createMediaStreamSource(captured);
      worklet = new AudioWorkletNode(context, 'sellerpilot-mic', { outputChannelCount: [1] });
      worklet.port.onmessage = event => {
        if (!closed && !muted) callbacks.microphone(new Uint8Array(event.data as ArrayBuffer), 16_000);
      };
      input.connect(worklet);
      // The worklet emits PCM over its port and leaves its speaker output at zero.
      // Connecting the silent output keeps the graph active even between spoken replies.
      worklet.connect(context.destination);
    },
    mute(value) {
      muted = value;
      stream?.getAudioTracks().forEach(track => { track.enabled = !value; });
    },
    async restartInput() {
      if (closed || muted) return;
      await context.resume();
      if (closed || muted || !worklet || stream?.getAudioTracks().some(track => track.readyState === 'live')) return;
      const captured = await captureMicrophone();
      if (closed) return;
      input?.disconnect();
      input = context.createMediaStreamSource(captured);
      input.connect(worklet);
    },
    play(pcm) {
      if (closed || !pcm.length || pcm.length % 2 || replyOverflow) return;
      const totalSeconds = (bufferedBytes + pcm.length) / (2 * REPLY_SAMPLE_RATE)
        + Math.max(0, playAt - context.currentTime) * playbackRate;
      if (totalSeconds > MAX_PLAYBACK_SECONDS) {
        replyOverflow = true;
        callbacks.playbackIssue?.();
        return;
      }
      packets.push(pcm);
      bufferedBytes += pcm.length;
    },
    flush() {
      scheduleBuffered();
      if (!sources.size) callbacks.speaking(false);
    },
    interrupt,
    level() {
      const heard = context.currentTime - (context.outputLatency || 0);
      for (const { envelope, start } of sources.values()) {
        const value = envelopeAt(envelope, (heard - start) * playbackRate);
        if (value) return value;
      }
      return 0;
    },
    close() {
      if (closed) return;
      closed = true;
      interrupt();
      if (worklet) { worklet.port.onmessage = null; worklet.port.close(); worklet.disconnect(); }
      input?.disconnect();
      stream?.getTracks().forEach(track => track.stop());
      void context.close().catch(() => {});
    },
  };
}
