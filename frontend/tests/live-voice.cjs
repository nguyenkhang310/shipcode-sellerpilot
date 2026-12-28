const assert = require('node:assert/strict');
const {readFileSync, statSync} = require('node:fs');
const {join} = require('node:path');
const {test} = require('node:test');
const ts = require('typescript');
const {languages, useI18n} = require('./i18n-fixture.cjs');

function load(file, stubs = {}) {
  const directory = join(__dirname, '../src/features/assistant/live');
  const source = readFileSync(join(directory, file), 'utf8');
  const {outputText} = ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX},
  });
  const exports = {};
  new Function('exports', 'require', outputText)(exports, asset => {
    if (Object.hasOwn(stubs, asset)) return stubs[asset];
    const path = join(directory, asset);
    assert(statSync(path).size > 1000);
    return path;
  });
  return exports;
}
const voice = load('voiceTurn.ts');
const audioTypes = load('audioTypes.ts');
const {ReplyVolume, REPLY_SAMPLE_RATE, voiceEnvelope, envelopeAt} = audioTypes;
const {parseLivePreferences} = load('locale.ts', {'../../../i18n/languages': languages});
const greetings = load('greetings.ts');
const {upsertCaption} = load('timeline.ts');

test('partial, late and repeated captions never create another row for the same speaker and turn', () => {
  let items = upsertCaption([], { turnId: 'a', role: 'assistant', text: 'Shop có' });
  items = upsertCaption(items, { turnId: 'a', role: 'user', text: 'Hôm nay bao nhiêu đơn?' });
  items = upsertCaption(items, { turnId: 'a', role: 'assistant', text: 'Shop có ba đơn.' });
  const same = upsertCaption(items, { turnId: 'a', role: 'assistant', text: 'Shop có ba đơn.' });
  assert.equal(same, items);
  assert.deepEqual(items.map(item => item.role), ['user', 'assistant']);
  assert.equal(items[1].text, 'Shop có ba đơn.');
});

test('Live retains the latest startup audio in order and never exceeds the configured prefix', () => {
  const prefix = new voice.MicPrefix(120);
  for (const value of [1, 2, 3, 4]) {
    prefix.add({pcm: new Uint8Array(1280).fill(value), rate: 16000});
  }
  assert.deepEqual(prefix.drain().map(frame => frame.pcm[0]), [2, 3, 4]);
  assert.deepEqual(prefix.drain(), []);
});

test('Live restores language and voice independently and tolerates old or corrupt preferences', () => {
  assert.deepEqual(parseLivePreferences('{"language":"en","voice":"female"}'), {language: 'en', voice: 'female'});
  assert.deepEqual(parseLivePreferences('{"language":"en"}'), {language: 'en', voice: 'male'});
  assert.deepEqual(parseLivePreferences('{"language":"vi","voice":"male"}'), {language: 'vi', voice: 'male'});
  assert.deepEqual(parseLivePreferences(null), {language: 'vi', voice: 'female'});
  assert.deepEqual(parseLivePreferences('{'), {language: 'vi', voice: 'female'});
});

test('Live follows the app language until the seller picks another spoken language', () => {
  assert.deepEqual(parseLivePreferences(null, 'zh'), {language: 'zh', voice: 'female'});
  assert.deepEqual(parseLivePreferences('{', 'en'), {language: 'en', voice: 'female'});
  assert.equal(parseLivePreferences('{"language":"zh","app":"en"}', 'en').language, 'zh');
  assert.equal(parseLivePreferences('{"language":"zh","app":"en"}', 'vi').language, 'vi');
  assert.equal(parseLivePreferences('{"language":"fr","app":"en"}', 'en').language, 'en');
});

test('the Live light never sits behind the camera on an iPhone or outside a narrow screen', () => {
  const {screenTop, stageShapes} = load('stageShape.ts');
  assert.equal(screenTop('ios', 59), 'island');
  assert.equal(screenTop('ios', 47), 'notch');
  assert.equal(screenTop('ios', 20), 'plain');
  assert.equal(screenTop('android', 59), 'plain');
  for (const [top, inset] of [['island', 59], ['notch', 47], ['plain', 20], ['plain', 0]]) {
    for (const width of [320, 375, 430, 1280]) {
      const shapes = stageShapes(top, inset, width);
      for (const shape of Object.values(shapes)) assert(shape.width <= width - 48 && shape.height > 0);
      if (top !== 'island') assert(shapes.orb.top >= inset && shapes.thinking.top >= inset);
    }
  }
  // The dots leave the middle of the island, which is 126 points wide.
  const {thinking} = stageShapes('island', 59, 393);
  assert(Math.abs(thinking.lightX) > 63 && Math.abs(thinking.lightX) < thinking.width / 2);
});

test('quiet syllables and a mid-sentence pause are sent within one speech turn', () => {
  const turn = new voice.VoiceTurn();
  assert.equal(turn.observe(0, 1000), 'hold');
  assert.equal(turn.observe(.002, 40), 'hold');
  assert.equal(turn.observe(.007, 40), 'hold');
  assert.equal(turn.observe(.007, 40), 'start');
  assert.equal(turn.observe(.014, 440), 'send');
  assert.equal(turn.observe(0, 900), 'send');
  assert.equal(turn.observe(.005, 120), 'send');
  assert.equal(turn.observe(0, 1100), 'send');
  assert.equal(turn.observe(0, 40), 'end');
  assert.equal(turn.finish(), false);
  assert.equal(turn.observe(0, 500), 'hold');
  assert.equal(turn.observe(.06, 80), 'start');
  assert.equal(turn.observe(0, 840), 'send');
  assert.equal(turn.observe(0, 20), 'end');
  assert.equal(turn.observe(.02, 80), 'start');
  assert.equal(turn.finish(), true);
  assert.equal(turn.finish(), false);
});

test('Vietnamese speech retains a quiet onset before a stronger final word', () => {
  const detector = new voice.VoiceTurn(1050, 900);
  const prefix = new voice.MicPrefix(1400);
  const rate = 16000;
  const silent = new Uint8Array(1280);
  for (let frame = 0; frame < 35; frame++) prefix.add({pcm: silent, rate, rms: 0});
  for (let frame = 1; frame <= 15; frame++) {
    assert.equal(detector.observe(.0025, 40), 'hold');
    prefix.add({pcm: new Uint8Array(1280).fill(frame), rate, rms: .0025});
  }
  assert.equal(detector.observe(.019, 40), 'start');
  assert.deepEqual(prefix.drain().filter(frame => frame.pcm[0]).map(frame => frame.pcm[0]),
    Array.from({length: 15}, (_, index) => index + 1));
  assert.equal(detector.observe(0, 600), 'send');
  assert.equal(detector.observe(.005, 100), 'send');
});

test('Live estimates levels from little-endian PCM and handles empty frames', () => {
  const bytes = Buffer.alloc(24);
  bytes.writeInt16LE(8192, 0);
  bytes.writeInt16LE(-8192, 12);
  assert.equal(voice.pcmLevel(bytes), .25);
  assert.equal(voice.pcmLevel(new Uint8Array()), 0);
});

test('the microphone filter preserves quiet speech while reducing low rumble', () => {
  const rate = 16000;
  const microphone = new voice.MicSignal();
  const tone = (frequency, peak) => {
    const pcm = Buffer.alloc(rate / 25 * 2);
    for (let i = 0; i < pcm.length / 2; i++) {
      pcm.writeInt16LE(Math.round(Math.sin(2 * Math.PI * frequency * i / rate) * peak), i * 2);
    }
    return pcm;
  };
  const speech = tone(200, 420);
  const captured = microphone.process(speech, rate);
  assert(captured.rms > .007 && captured.rms < .011);
  assert(captured.rms < voice.pcmLevel(captured.pcm));
  microphone.reset();
  const rumble = tone(25, 420);
  const filtered = microphone.process(rumble, rate);
  assert(filtered.rms < voice.pcmLevel(rumble) * .4);
  assert.equal(new voice.VoiceTurn().observe(filtered.rms, 100), 'hold');
  microphone.reset();
  assert(microphone.process(Buffer.alloc(1280), rate).pcm.every(value => value === 0));
});

function replyPcm(ms, value = 0) {
  const pcm = Buffer.alloc(REPLY_SAMPLE_RATE * 2 * ms / 1000);
  for (let i = 0; i < pcm.length; i += 2) pcm.writeInt16LE(value, i);
  return pcm;
}

test('the light follows the loudness of the reply being played, not the packet that just arrived', () => {
  const envelope = voiceEnvelope(Buffer.concat([replyPcm(500, 0), replyPcm(500, 6000)]));
  assert.equal(envelopeAt(envelope, .2), 0);
  assert(envelopeAt(envelope, .8) > .3 && envelopeAt(envelope, .8) <= 1);
  assert.equal(envelopeAt(envelope, 5), 0);
  assert.equal(envelopeAt(voiceEnvelope(new Uint8Array(0)), 0), 0);
});

function nativePlayback() {
  const speaking = [];
  const events = [];
  const players = [];
  const files = new Map();
  let issues = 0;
  let names = 0;
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const {createLiveAudio} = load('audio.ts', {
    'expo-audio': {
      AudioModule: {AudioStream: class {
        addListener() { return {remove() {}}; }
        async start() { events.push('mic:on'); }
        stop() { events.push('mic:off'); }
        release() {}
      }},
      createAudioPlayer(uri) {
        let notify = () => {};
        const player = {
          uri, currentTime: 0,
          setPlaybackRate(rate, quality) { this.rate = rate; this.quality = quality; },
          async seekTo(time) { this.currentTime = time; events.push(['seek', time]); },
          status(value) { this.currentTime = value.currentTime; notify(value); },
          addListener(name, callback) {
            assert.equal(name, 'playbackStatusUpdate');
            notify = callback;
            return {remove() {}};
          },
          play() { events.push('speaker:on'); },
          release() { events.push('speaker:off'); },
        };
        players.push(player);
        return player;
      },
      async requestRecordingPermissionsAsync() { return {granted: true}; },
      async setAudioModeAsync() {},
    },
    'expo-file-system': {Paths: {cache: ''}, File: class {
      constructor(_, uri) { this.uri = uri; }
      async write(data) { files.set(this.uri, data.length - 44); }
      delete() { files.delete(this.uri); }
    }},
    '../../../api/chatRequests': {createMessageId: () => String(++names)},
    './audioTypes': audioTypes,
    './nativeAudioSession': {runNativeAudioWork: work => work(), noteNativeAudioRelease() {}, async waitForNativeAudioRelease() {}},
  });
  const audio = createLiveAudio({vietnamese: true, microphone() {}, speaking: value => speaking.push(value),
    playbackIssue: () => { issues++; }});
  return {audio, speaking, events, players, files, settle, issues: () => issues};
}

test('native Live plays a short reply in one clip and recovers the mic when the native end flag is absent', async () => {
  const {audio, events, files, players, speaking, settle, issues} = nativePlayback();
  try {
    await audio.start();
    for (const ms of [90, 240, 410, 460]) audio.play(replyPcm(ms, 1450));
    await settle();
    assert.deepEqual(events, ['mic:on']);
    audio.flush();
    await settle();
    assert.deepEqual(events, ['mic:on', 'mic:off', 'speaker:on']);
    assert.equal(files.get(players[0].uri), replyPcm(1200).length);
    assert.equal(players[0].rate, audioTypes.NATIVE_VI_REPLY_RATE);
    assert.equal(players[0].quality, 'high');
    players[0].status({playing: false, currentTime: 1.199});
    await settle();
    assert.deepEqual(events, ['mic:on', 'mic:off', 'speaker:on', 'speaker:off', 'mic:on']);
    assert.deepEqual(speaking, [true, false]);
    assert.equal(files.size, 0);
    assert.equal(issues(), 0);
  } finally {
    audio.close();
  }
});

test('native Live resumes a stalled clip once and leaves the mic available after a second stall', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {audio, events, files, players, speaking, settle, issues} = nativePlayback();
  try {
    await audio.start();
    audio.play(replyPcm(1200, 1450));
    audio.flush();
    await settle();
    players[0].status({playing: true, currentTime: .54});
    t.mock.timers.tick(2600);
    await settle();
    assert.equal(players.length, 1, 'advancing playback is not a stall');
    t.mock.timers.tick(2600);
    await settle();
    assert.equal(players.length, 2);
    assert.equal(players[1].uri, players[0].uri);
    assert(events.some(event => Array.isArray(event) && event[1] === .54));
    players[0].status({didJustFinish: true, currentTime: 1.2});
    assert.deepEqual(speaking, [true], 'a stale callback cannot end the retry');
    t.mock.timers.tick(2600);
    await settle();
    assert.equal(issues(), 1);
    assert.equal(files.size, 0);
    assert.equal(events.at(-1), 'mic:on');
    assert.deepEqual(speaking, [true, false]);
    audio.play(replyPcm(800, 1700));
    audio.flush();
    await settle();
    assert.equal(players.length, 3);
    assert.equal(issues(), 1);
  } finally {
    audio.close();
  }
});

test('a long native reply with a late packet plays once and retains every sample past the old limit', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {audio, events, files, players, settle, speaking} = nativePlayback();
  try {
    await audio.start();
    audio.play(replyPcm(25_000, 1600));
    t.mock.timers.tick(4000);
    await settle();
    assert.equal(players.length, 0, 'a pause in the stream is not the end of the answer');
    audio.play(replyPcm(24_000, 1500));
    audio.flush();
    await settle();
    assert.equal(players.length, 1);
    assert.equal(files.get(players[0].uri), replyPcm(49_000).length);
    players[0].status({playing: false, currentTime: 49});
    await settle();
    assert.deepEqual(speaking, [true, false]);
    assert.equal(events.at(-1), 'mic:on');
  } finally {
    audio.close();
  }
});

test('native Live keeps the mic off between queued replies and ignores late callbacks after interruption', async () => {
  const {audio, events, files, players, speaking, settle} = nativePlayback();
  try {
    await audio.start();
    audio.play(replyPcm(3500, 1450));
    audio.flush();
    await settle();
    assert.equal(players.length, 1);
    audio.play(replyPcm(2000, 1450));
    audio.flush();
    await settle();
    const sizes = [...files.values()];
    assert.equal(sizes.length, 2);
    assert.equal(sizes.reduce((total, bytes) => total + bytes, 0), replyPcm(5500).length);
    players[0].status({didJustFinish: true, currentTime: 3.5});
    await settle();
    assert.equal(players.length, 2);
    assert.equal(events.filter(event => event === 'mic:on').length, 1);
    audio.interrupt();
    await settle();
    players[1].status({didJustFinish: true, currentTime: 2});
    assert.deepEqual(speaking, [true, false]);
    assert.equal(files.size, 0);
    assert.equal(events.filter(event => event === 'mic:on').length, 2);
  } finally {
    audio.close();
  }
});

test('Live raises quiet speech while holding silence and keeping peaks below clipping', () => {
  const volume = new ReplyVolume(replyPcm(500, 1802));
  assert(volume.sample(.055) > .31 && volume.sample(.055) < .35);
  assert(Math.abs(volume.sample(.055) + volume.sample(-.055)) < .0001);
  assert.equal(volume.sample(0), 0);
  assert(Math.abs(volume.sample(1)) < .97);
});

test('reply gain preserves the difference between neighbouring soft and stressed syllables', () => {
  const source = Buffer.concat([replyPcm(400, 1400), replyPcm(400, 2500)]);
  const volume = new ReplyVolume(source);
  const soft = volume.sample(.043);
  for (let i = 0; i < 4800; i++) volume.sample(.08);
  assert.equal(volume.sample(.043), soft);
  assert(soft > .20 && Math.abs(volume.sample(1)) < .97);
});

test('cancelling a native reply before completion discards its partial audio', async () => {
  const {audio, players, files, settle} = nativePlayback();
  try {
    await audio.start();
    audio.play(replyPcm(700, 1600));
    audio.play(replyPcm(100, 1600));
    audio.interrupt();
    audio.flush();
    await settle();
    assert.equal(players.length, 0);
    assert.equal(files.size, 0);
  } finally { audio.close(); }
});

function webPlayback(t) {
  const sources = [], speaking = [], contexts = [];
  function global(name, value) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, {configurable: true, value});
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }
  global('isSecureContext', true);
  global('navigator', {mediaDevices: {getUserMedia() {}}});
  global('AudioContext', class {
    currentTime = 0;
    destination = {};
    constructor() { contexts.push(this); }
    createBuffer(_, length, rate) {
      const channel = new Float32Array(length);
      return {duration: length / rate, getChannelData: () => channel};
    }
    createBufferSource() {
      const node = {playbackRate: {}, connect() {}, disconnect() {},
        start(time) { this.startTime = time; }, stop() { this.stopped = true; }};
      sources.push(node);
      return node;
    }
    async close() {}
  });
  const {createLiveAudio} = load('audio.web.ts', {'./audioTypes': audioTypes});
  const audio = createLiveAudio({vietnamese: true, microphone() {}, speaking: value => speaking.push(value)});
  return {audio, sources, speaking, context: contexts[0]};
}

test('web plays every reply sample once across delayed packets', t => {
  const {audio, sources, speaking, context} = webPlayback(t);
  try {
    audio.play(replyPcm(700, 1400));
    context.currentTime = 2;
    audio.play(replyPcm(700, 2800));
    assert.equal(sources.length, 0);
    audio.play(replyPcm(100, 1400));
    audio.flush();
    assert.equal(sources.length, 1);
    assert.equal(sources[0].buffer.duration, 1.5);
    assert.equal(sources[0].playbackRate.value, audioTypes.WEB_VI_REPLY_RATE);
    sources[0].onended();
    assert.equal(speaking.at(-1), false);
    audio.play(replyPcm(700, 1400));
    audio.flush();
    assert.equal(sources[1].playbackRate.value, audioTypes.WEB_VI_REPLY_RATE);
  } finally { audio.close(); }
});

test('web interruption stops current playback and drops pending audio', t => {
  const {audio, sources, speaking} = webPlayback(t);
  try {
    audio.play(replyPcm(700, 1600));
    audio.flush();
    audio.play(replyPcm(200, 1600));
    audio.interrupt();
    audio.flush();
    assert.equal(sources.length, 1);
    assert.equal(sources[0].stopped, true);
    assert.equal(sources[0].onended, null);
    assert.equal(speaking.at(-1), false);
  } finally { audio.close(); }
});

test('every language and voice opens with its own recording and transcript', () => {
  const spoken = JSON.parse(readFileSync(join(__dirname, '../assets/live-greetings/transcripts.json'), 'utf8'));
  const recordings = ['vi', 'en', 'zh'].flatMap(language => ['female', 'male'].map(voice => greetings.welcomeSource({language, voice})));
  assert.equal(new Set(recordings).size, 6);
  assert.deepEqual(Object.keys(spoken).sort(), ['en', 'vi', 'zh']);
  for (const file of recordings) assert(statSync(file).size < 40_000, 'A welcome must load at once');
});

test('first Live tap starts the preloaded recording before the socket is ready and opens the mic when it ends', async t => {
  const events = [], messages = [], media = [];
  const platform = {Platform: {OS: 'web'}};
  const preparedSource = greetings.welcomeSource({language: 'vi', voice: 'female'});
  const previousAudio = globalThis.Audio;
  globalThis.Audio = class {
    constructor(src) {
      this.src = src;
      this.duration = 3.1;
      this.currentTime = 0;
      media.push(this);
    }
    getAttribute() { return this.src; }
    async play() {
      events.push(this.src);
      this.onplaying();
    }
    pause() { events.push('speaker:off'); }
  };
  t.after(() => {
    if (previousAudio === undefined) delete globalThis.Audio;
    else globalThis.Audio = previousAudio;
  });
  const cues = load('cues.ts', {
    'react-native': platform,
    'expo-audio': {},
    'expo-asset': {Asset: {fromModule: uri => ({uri})}},
    './nativeAudioSession': {},
  });
  const socket = {readyState: WebSocket.OPEN, send: message => messages.push(JSON.parse(message)), close() {}};
  let onBackground;
  const {LiveConversation} = load('LiveConversation.tsx', {
    react: {
      forwardRef: render => render,
      useEffect: effect => effect(),
      useImperativeHandle: (ref, makeHandle) => { ref.current = makeHandle(); },
      useRef: current => ({current}),
      useState: initial => [initial, () => {}],
    },
    'react/jsx-runtime': {},
    'react-native': {...platform, AppState: {addEventListener(_, callback) {
      onBackground = callback;
      return {remove() {}};
    }}, StyleSheet: {create: styles => styles}},
    'expo-haptics': {},
    'base64-js': {},
    '../../../api/client': {openSellerLiveSocket() { events.push('socket'); return socket; }},
    '../../../components/ui/SystemIcon': {},
    '../../../theme/ThemeProvider': {useTheme: () => ({})},
    '../../../api/sellerPilot': {},
    '../../../api/chatRequests': {createMessageId: () => 'conversation'},
    '../../dashboard/formatters': {},
    '../productImages': {},
    './audio': {createLiveAudio: () => ({
      async start(afterCue) { await afterCue; events.push('mic:on'); }, close() {},
    })},
    './cues': cues,
    './greetings': greetings,
    '../../../components/ui/Tap': {},
    '../../../i18n/LanguageProvider': {useI18n},
    './stage': {liveStage: {level: {current: 0}, show() {}, hide() {}}},
    './voiceTurn': voice,
    './locale': {},
    './timeline': {},
  });
  const ref = {};
  LiveConversation({
    visible: false, conversationId: 'test', progress: {stopAnimation() {}, setValue() {}},
    preferences: {language: 'vi', voice: 'female'}, onOpen() {}, onCaptions() {}, onResult() {},
  }, ref);
  try {
    const welcome = media.find(element => element.src === preparedSource);
    assert(welcome, 'welcome is loaded before the tap');
    const preparedCount = media.length;
    ref.current.start();
    assert.deepEqual(events, [preparedSource, 'socket']);
    assert.equal(media.length, preparedCount, 'the first tap uses the preloaded element');
    socket.onmessage({data: '{"type":"ready","turn_protocol":1,"greeting_count":5}'});
    assert.deepEqual(messages, []);
    assert.deepEqual(events, [preparedSource, 'socket']);
    welcome.ended = true;
    welcome.onended();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events, [preparedSource, 'socket', 'mic:on']);
  } finally {
    onBackground('background');
  }
});
