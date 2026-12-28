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
const {loudReply, REPLY_SAMPLE_RATE, voiceEnvelope, envelopeAt} = audioTypes;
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
  assert.deepEqual(parseLivePreferences(null, 'hk'), {language: 'hk', voice: 'female'});
  assert.deepEqual(parseLivePreferences('{', 'en'), {language: 'en', voice: 'female'});
  assert.equal(parseLivePreferences('{"language":"zh","app":"en"}', 'en').language, 'zh');
  assert.equal(parseLivePreferences('{"language":"zh","app":"en"}', 'vi').language, 'vi');
  assert.equal(parseLivePreferences('{"language":"fr","app":"en"}', 'en').language, 'en');
});

test('the wave follows the recorded greeting from its first word to its last', () => {
  for (const language of ['vi', 'en', 'zh', 'hk']) for (const voice of ['female', 'male']) {
    const loudness = greetings.welcomeEnvelope({language, voice});
    assert.equal(Math.max(...loudness), 1);
    assert([...loudness].every(value => value >= 0 && value <= 1));
    const seconds = loudness.length * .05;
    assert(seconds > 1.5 && seconds < 4, `${language} ${voice}: ${seconds}s`);
    // Words, a pause between sentences, then words again.
    assert(envelopeAt(loudness, .1) > .3 && [...loudness].includes(0) && loudness.at(-1) > 0);
    assert.equal(envelopeAt(loudness, seconds + .1), 0);
  }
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
    './nativeAudioSession': {runNativeAudioWork: work => work(), noteNativeAudioRelease() {}, async waitForNativeAudioRelease() {}, async openLoudspeaker() { events.push('speaker:loud'); }},
  });
  const audio = createLiveAudio({vietnamese: true, microphone() {}, speaking: value => speaking.push(value),
    playbackIssue: () => { issues++; }});
  return {audio, speaking, events, players, files, settle, issues: () => issues};
}

test('the loudspeaker leaves the quiet mode the Live microphone turns on', async () => {
  const modes = [];
  const {openLoudspeaker} = load('nativeAudioSession.ts', {
    'react-native': {Platform: {OS: 'ios'}}, 'expo-audio': {async setAudioModeAsync(mode) { modes.push(mode); }},
  });
  await openLoudspeaker();
  assert.equal(modes.length, 1);
  // expo-audio keeps the microphone's measurement mode whenever other sound may be mixed in.
  assert.equal(modes[0].interruptionMode, 'doNotMix');
  assert.equal(modes[0].allowsRecording, false);
  assert.equal(modes[0].playsInSilentMode, true);
  assert.equal(modes[0].shouldRouteThroughEarpiece, false);
});

test('native Live plays a short reply in one clip and recovers the mic when the native end flag is absent', async () => {
  const {audio, events, files, players, speaking, settle, issues} = nativePlayback();
  try {
    await audio.start();
    for (const ms of [90, 240, 410, 460]) audio.play(replyPcm(ms, 1450));
    await settle();
    assert.deepEqual(events, ['mic:on']);
    audio.flush();
    await settle();
    assert.deepEqual(events, ['mic:on', 'mic:off', 'speaker:loud', 'speaker:on']);
    assert.equal(files.get(players[0].uri), replyPcm(1200).length);
    assert.equal(players[0].rate, audioTypes.NATIVE_VI_REPLY_RATE);
    assert.equal(players[0].quality, 'high');
    players[0].status({playing: false, currentTime: 1.199});
    await settle();
    assert.deepEqual(events, ['mic:on', 'mic:off', 'speaker:loud', 'speaker:on', 'speaker:off', 'mic:on']);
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

test('a native reply starts at its first phrase, divides only inside pauses and retains every sample', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const {audio, events, files, players, settle, speaking, issues} = nativePlayback();
  const reply = Buffer.concat([replyPcm(1000, 1600), replyPcm(200), replyPcm(2400, 1500), replyPcm(260), replyPcm(1500, 1600)]);
  const seconds = clip => files.get(clip.uri) / replyPcm(1000).length;
  const stream = (from, to) => {
    for (let at = from; at < to; at += 100) audio.play(reply.subarray(replyPcm(at).length, replyPcm(Math.min(to, at + 100)).length));
  };
  try {
    await audio.start();
    stream(0, 1200);
    await settle();
    assert.equal(players.length, 0, 'one short phrase alone could leave the listener waiting for the next');
    stream(1200, 1500);
    await settle();
    assert.equal(players.length, 1, 'speech begins while the rest is still on its way');
    const first = seconds(players[0]);
    assert(first > 1 && first < 1.2, `divided at ${first}s, outside the pause`);

    // The next phrase is late: the assistant still has the word and the mic stays off.
    players[0].status({didJustFinish: true, currentTime: first});
    t.mock.timers.tick(1000);
    await settle();
    assert.deepEqual(speaking, [true]);
    assert.equal(events.filter(event => event === 'mic:on').length, 1);
    assert.equal(audio.heard(), undefined);

    stream(1500, 5360);
    await settle();
    assert.equal(players.length, 2);
    const second = first + seconds(players[1]);
    assert(second > 3.6 && second < 3.86, `divided at ${second}s, outside the pause`);
    players[1].status({playing: true, currentTime: .5});
    assert(Math.abs(audio.heard().seconds - first - .5) < .001, 'the moment heard is counted from the start of the reply');
    audio.flush();
    players[1].status({didJustFinish: true, currentTime: second - first});
    await settle();
    assert.equal(players.length, 3);
    assert(Math.abs(second + seconds(players[2]) - 5.36) < .001);
    players[2].status({didJustFinish: true, currentTime: 5.36 - second});
    await settle();
    assert.deepEqual(speaking, [true, false]);
    assert.equal(events.at(-1), 'mic:on');
    assert.equal(files.size, 0);
    assert.equal(issues(), 0);
  } finally {
    audio.close();
  }
});

test('a reply is not divided inside a word, and speech without pauses still gets going', () => {
  const {ReplyTimeline} = audioTypes;
  const word = new ReplyTimeline();
  word.add(Buffer.concat([replyPcm(1000, 1500), replyPcm(90), replyPcm(1000, 1500)]));
  assert.equal(word.divide(0, 0), 0);
  const breathless = new ReplyTimeline();
  breathless.add(Buffer.concat([replyPcm(1500, 1500), replyPcm(40, 500), replyPcm(1700, 1500)]));
  assert(Math.abs(breathless.divide(0, 0) / replyPcm(1000).length - 1.5) < .05, 'the softest moment is the next best place');
  assert.equal(breathless.divide(0, 2), 0, 'nothing is divided while enough is left to hear');
  assert(Math.abs(breathless.voice() - 3.24) < .03 && Math.abs(word.voice() - 2) < .05);
});

function spokenReply() {
  const {SpokenCaptions} = load('spokenCaptions.ts');
  const part = new audioTypes.ReplyTimeline();
  const shown = [], saved = [], state = {seconds: undefined, playing: false};
  const captions = new SpokenCaptions({
    heard: () => state.seconds === undefined ? undefined : {reply: part, seconds: state.seconds}, playing: () => state.playing,
    show: caption => { assert.equal(caption.role, 'assistant'); shown.push(caption.text); }, save: turn => saved.push(turn),
  });
  return {captions, part, shown, saved, state};
}

test('words are written as they are heard, and the saved turn waits for the voice', t => {
  t.mock.timers.enable({apis: ['setInterval', 'Date']});
  const {captions, part, shown, saved, state} = spokenReply();
  const text = 'Hôm nay shop có 12 đơn. Áo thun trắng bán chạy nhất.';
  // The whole reply is known long before it has been spoken.
  part.add(Buffer.concat([replyPcm(1500, 1500), replyPcm(1000), replyPcm(1500, 1500)]));
  part.complete = true;
  captions.voice(part);
  captions.text('t1', text);
  captions.end();
  assert.deepEqual(shown, [text], 'without sound the text is not held back');
  shown.length = 0;

  const next = spokenReply();
  next.part.add(Buffer.concat([replyPcm(1500, 1500), replyPcm(1000), replyPcm(1500, 1500)]));
  next.captions.voice(next.part);
  next.captions.text('t1', text);
  t.mock.timers.tick(300);
  assert.deepEqual(next.shown, [], 'nothing is written before the voice starts');
  next.state.playing = true;
  next.part.complete = true;
  next.captions.end();
  next.captions.save('t1', 'turn 1');
  const at = seconds => { next.state.seconds = seconds; t.mock.timers.tick(60); return next.shown.at(-1); };
  assert.match(at(.3), /^Hôm nay( shop)?$/);
  const first = at(1.5);
  assert.match(first, /^Hôm nay shop có 12 đơn\./);
  assert(first.length < text.length - 15);
  assert.equal(at(2.4), first, 'the text waits through a pause');
  assert(at(3).length > first.length && at(3).length < text.length);
  assert.deepEqual(next.saved, []);
  for (const [index, line] of next.shown.entries()) assert(text.startsWith(line) && line.length > (next.shown[index - 1]?.length ?? 0));
  // The gap between two clips is not the end.
  next.state.seconds = undefined;
  t.mock.timers.tick(60);
  assert.deepEqual(next.saved, []);
  next.state.playing = false;
  t.mock.timers.tick(60);
  assert.equal(next.shown.at(-1), text);
  assert.deepEqual(next.saved, ['turn 1']);
  assert.deepEqual(saved, []);
});

test('cutting the voice leaves the unheard words out until the turn is saved; leaving Live writes everything', t => {
  t.mock.timers.enable({apis: ['setInterval', 'Date']});
  const text = 'Hôm nay shop có 12 đơn. Áo thun trắng bán chạy nhất.';
  const start = () => {
    const reply = spokenReply();
    reply.part.add(replyPcm(3000, 1500));
    reply.captions.voice(reply.part);
    reply.captions.text('t1', text);
    reply.state.playing = true;
    reply.state.seconds = .6;
    t.mock.timers.tick(60);
    assert(reply.shown.at(-1).length < text.length);
    return reply;
  };
  const cut = start();
  cut.captions.cut();
  cut.state.playing = false;
  t.mock.timers.tick(6000);
  assert(cut.shown.at(-1).length < text.length);
  cut.captions.save('t1', 'turn');
  assert.deepEqual(cut.saved, ['turn']);

  const left = start();
  left.captions.save('t1', 'turn');
  left.captions.close();
  assert.equal(left.shown.at(-1), text);
  assert.deepEqual(left.saved, ['turn']);
  left.captions.text('t2', 'Câu đến sau.');
  assert.equal(left.shown.at(-1), 'Câu đến sau.');

  // Text whose voice never comes is not kept from the seller.
  const silent = spokenReply();
  silent.captions.text('t1', text);
  t.mock.timers.tick(3900);
  assert.deepEqual(silent.shown, []);
  t.mock.timers.tick(300);
  assert.deepEqual(silent.shown, [text]);
  silent.captions.close();
});

test('numbers and Chinese keep pace with the voice', () => {
  const {spokenText} = load('spokenCaptions.ts');
  assert.equal(spokenText('Doanh thu 3.600.000 ₫ hôm nay', 3), 'Doanh thu 3.600.000');
  assert.equal(spokenText('Doanh thu 3.600.000 ₫ hôm nay', 6), 'Doanh thu 3.600.000 ₫');
  assert.equal(spokenText('今天有 12 个订单，很好。', 2), '今天有');
  assert.equal(spokenText('今天有 12 个订单，很好。', 8), '今天有 12 个订单，');
  for (const text of ['Shop bán 19 đơn, tăng 111%.', '今天店铺卖了 12 件。', 'It’s “ready” — 3 items.', '…'])
    assert.equal(spokenText(text, Infinity), text);
});

test('native Live keeps the mic off between queued replies and ignores late callbacks after interruption', async () => {
  const {audio, events, files, players, speaking, settle} = nativePlayback();
  try {
    await audio.start();
    audio.play(replyPcm(2500, 1450));
    audio.flush();
    await settle();
    assert.equal(players.length, 1);
    audio.play(replyPcm(2000, 1450));
    audio.flush();
    await settle();
    const sizes = [...files.values()];
    assert.equal(sizes.length, 2);
    assert.equal(sizes.reduce((total, bytes) => total + bytes, 0), replyPcm(4500).length);
    players[0].status({didJustFinish: true, currentTime: 2.5});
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

// A voice-like tone (220 Hz with an overtone near 3 kHz) that swells and rests like syllables.
function speechPcm(ms, amplitude) {
  const pcm = Buffer.alloc(Math.round(24 * ms) * 2);
  for (let i = 0; i < pcm.length / 2; i++) {
    const t = i / 24000, syllable = Math.max(0, Math.sin(Math.PI * ((t * 4) % 1.25))) ** .7;
    pcm.writeInt16LE(Math.round(amplitude * syllable * (.8 * Math.sin(2 * Math.PI * 220 * t) + .2 * Math.sin(2 * Math.PI * 3000 * t))), i * 2);
  }
  return pcm;
}
const rms = (samples, from = 0, to = samples.length) => Math.sqrt(samples.subarray(from, to).reduce((sum, value) => sum + value * value, 0) / (to - from));
const largest = samples => samples.reduce((most, value) => Math.max(most, Math.abs(value)), 0);

test('Live brings quiet and strong voices to the same full level without clipping', () => {
  const quiet = loudReply(speechPcm(2000, 4000)), strong = loudReply(speechPcm(2000, 16000));
  assert(rms(quiet) > .3, `quiet voice only reached ${rms(quiet)}`);
  assert(Math.abs(20 * Math.log10(rms(quiet) / rms(strong))) < 1);
  assert(largest(quiet) <= .97 && largest(strong) <= .97);
});

test('Live leaves silence silent and copes with an empty or tiny reply', () => {
  assert.equal(largest(loudReply(Buffer.alloc(24000))), 0);
  assert.equal(loudReply(Buffer.alloc(0)).length, 0);
  assert.equal(loudReply(Buffer.from([10, 0, 20, 0])).length, 2);
});

test('the louder reply keeps soft words softer than stressed ones', () => {
  const samples = loudReply(Buffer.concat([speechPcm(1000, 3000), speechPcm(1000, 7000)]));
  const soft = rms(samples, 0, 24000), stressed = rms(samples, 24000);
  assert(soft > .1 && 20 * Math.log10(stressed / soft) > 3, `${soft} against ${stressed}`);
});

test('two minutes of speech are prepared without holding up the app', () => {
  const pcm = speechPcm(120_000, 6000), started = performance.now();
  loudReply(pcm);
  assert(performance.now() - started < 1500);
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

test('web speaks from the first phrase and joins the pieces without a gap', t => {
  const {audio, sources, speaking, context} = webPlayback(t);
  const rate = audioTypes.WEB_VI_REPLY_RATE;
  try {
    const reply = audio.play(Buffer.concat([replyPcm(1000, 1400), replyPcm(200), replyPcm(200, 1400)]));
    assert.equal(sources.length, 1);
    const [first] = sources;
    assert(first.buffer.duration > 1 && first.buffer.duration < 1.2);
    assert.equal(audio.play(Buffer.concat([replyPcm(1500, 1400), replyPcm(200), replyPcm(300, 1400)])), reply);
    assert.equal(sources.length, 2);
    assert(Math.abs(sources[1].startTime - first.startTime - first.buffer.duration / rate) < 1e-9);
    context.currentTime = first.startTime + .5;
    assert(Math.abs(audio.heard().seconds - .5 * rate) < 1e-9);
    context.currentTime = sources[1].startTime + .5;
    assert(Math.abs(audio.heard().seconds - first.buffer.duration - .5 * rate) < 1e-9);
    first.onended(); sources[1].onended();
    assert.deepEqual(speaking.filter(value => !value), [], 'the reply is not over while more is on its way');
    audio.flush();
    assert.equal(sources.length, 3);
    assert(Math.abs(sources.reduce((total, node) => total + node.buffer.duration, 0) - 3.4) < 1e-6);
    sources[2].onended();
    assert.equal(speaking.at(-1), false);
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
  const recordings = ['vi', 'en', 'zh', 'hk'].flatMap(language => ['female', 'male'].map(voice => greetings.welcomeSource({language, voice})));
  assert.equal(new Set(recordings).size, 8);
  assert.deepEqual(Object.keys(spoken).sort(), ['en', 'hk', 'vi', 'zh']);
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
    './audioTypes': audioTypes,
    './LiveLight': {},
    './liveOpen': {setLiveOpen() {}},
    '../../../components/layout/useLayout': {useNarrowLayout: () => false},
    './voiceTurn': voice,
    './locale': {},
    './timeline': {},
    './spokenCaptions': load('spokenCaptions.ts'),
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
