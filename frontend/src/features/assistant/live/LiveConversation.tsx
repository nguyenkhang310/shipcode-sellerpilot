import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { Animated, AppState, BackHandler, Easing, Platform, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { fromByteArray, toByteArray } from 'base64-js';
import { ApiError, openSellerLiveSocket } from '../../../api/client';
import { SystemIcon } from '../../../components/ui/SystemIcon';
import { Tap } from '../../../components/ui/Tap';
import { useNarrowLayout } from '../../../components/layout/useLayout';
import { useTheme } from '../../../theme/ThemeProvider';
import type { ChatData, ConversationDetail, ProductDraft } from '../../../api/types';
import { uploadProductImages } from '../../../api/sellerPilot';
import { createMessageId } from '../../../api/chatRequests';
import { useI18n } from '../../../i18n/LanguageProvider';
import { pickProductImages, type PendingImage } from '../productImages';
import { createLiveAudio } from './audio';
import { playCue, preloadCue } from './cues';
import { envelopeAt, type LiveAudio } from './audioTypes';
import { welcomeEnvelope, welcomeSource } from './greetings';
import { LiveLight, type LiveMood } from './LiveLight';
import { MicPrefix, MicSignal, VoiceTurn, type MicFrame } from './voiceTurn';
import { setLiveOpen } from './liveOpen';
import { APPROVAL_PHRASES, type LiveLanguage, type LivePreferences } from './locale';
import { SpokenCaptions } from './spokenCaptions';
import { liveMessageKey, upsertCaption, type LiveCaption } from './timeline';

export type { LiveCaption } from './timeline';
export type LiveShopResult = {
  id?: string;
  language?: LiveLanguage;
  question: string;
  answer: string;
  report: ChatData['report'];
  order_id: number | null;
  turn_id?: string;
  spoken_summary?: string;
  sales_context?: { sales_metric?: string; compare_yesterday?: boolean };
};
type LiveEvent =
  | { type: 'ready'; turn_protocol?: number }
  | { type: 'audio_received' | 'interrupted' | 'finished' | 'reconnecting' }
  | { type: 'audio_end'; greeting?: boolean }
  | { type: 'voice_unavailable'; has_text?: boolean }
  | { type: 'turn_end'; clear_captions?: boolean; turn_id?: string }
  | { type: 'audio'; data: string; review?: boolean; greeting?: boolean }
  | { type: 'transcript'; role: LiveCaption['role']; text: string; final?: boolean; snapshot?: boolean; unclear?: boolean; turn_id?: string }
  | { type: 'turn_saved'; turn: ConversationDetail['turns'][number] }
  | { type: 'draft'; draft: ProductDraft | null; language?: LiveLanguage }
  | { type: 'archive_review'; name: string; language?: LiveLanguage }
  | { type: 'action_done'; changed: boolean; message: string; draft: ProductDraft | null }
  | { type: 'shop_result' } & LiveShopResult
  | { type: 'error'; message: string; code?: string; retryable?: boolean }
  | { type: 'ended' | 'image_rejected'; message: string };

type Session = {
  conversationId: string;
  voice: VoiceTurn;
  micSignal: MicSignal;
  preRoll: MicPrefix;
  startup: MicPrefix;
  captured: boolean;
  language: LiveLanguage;
  audio?: LiveAudio;
  socket?: WebSocket;
  watchdog?: ReturnType<typeof setTimeout>;
  reconnectTimer?: ReturnType<typeof setTimeout>;
  stopCue?: () => void;
  finish?: (acknowledged?: boolean) => void;
  finishTimeout?: ReturnType<typeof setTimeout>;
  inputTimeout?: ReturnType<typeof setTimeout>;
  inputRestarted: boolean;
  pendingHistory: boolean;
  captureStarted: boolean;
  ready: boolean;
  manualTurns: boolean;
  waiting: boolean;
  playing: boolean;
  fallbackTurn: string;
  captions: Map<string, LiveCaption>;
  replies: SpokenCaptions<ConversationDetail['turns'][number]>;
  closedTurns: Set<string>;
  captionTimer?: ReturnType<typeof setTimeout>;
  muted: boolean;
  picking: boolean;
  skipOutput: boolean;
  outputOpen: boolean;
  readingReview?: boolean;
  gallery?: { images: PendingImage[]; requestId: string };
};
type Props = {
  visible: boolean;
  conversationId: string | null;
  progress: Animated.Value;
  preferences: LivePreferences;
  onCaptions: Dispatch<SetStateAction<LiveCaption[]>>;
  onResult: (result: LiveShopResult | null) => void;
  onSaved: (turn: ConversationDetail['turns'][number]) => void;
  onOpen: () => void;
  onExit: (orderId?: number) => void;
  onDrain: (draining: boolean, recoverId?: string) => void;
  onShopChanged?: () => void;
  reduceMotion: boolean;
};
export type LiveConversationHandle = { start: () => void; openOrder: (id: number) => void };

const USE_NATIVE_DRIVER = Platform.OS !== 'web';
const EXIT_CUE = require('../../../../assets/sellerpilot-live-exit.wav');
const MAX_RECONNECTS = 2;
const STABLE_CONNECTION_MS = 15_000;
// Notices are kept as source text and translated when shown, like server messages.
const NOTICES = {
  connectionTimeout: 'Kết nối Live quá lâu. Kiểm tra mạng rồi thử lại.',
  reconnectFailed: 'Mất kết nối Live. Bạn có thể mở lại để tiếp tục.',
  repeatAfterReconnect: 'Khi nối lại, bạn nói lại câu vừa rồi nhé.',
  noVoiceReply: 'Mình chưa nhận được câu trả lời. Bạn nói lại câu vừa rồi nhé.',
  playbackIssue: 'Một đoạn giọng nói chưa phát được. Mình vẫn nghe bạn, và câu trả lời có trong chat.',
  microphoneIssue: 'Mic chưa thu được tiếng. Bạn bấm bật mic để thử lại nhé.',
};
const CLEARED_BY_SPEECH = [NOTICES.repeatAfterReconnect, NOTICES.playbackIssue, NOTICES.noVoiceReply, NOTICES.microphoneIssue];

function sendPcm(socket: WebSocket, pcm: Uint8Array, rate: number) {
  const size = Math.min(30_000, Math.floor(rate / 2) * 2);
  for (let offset = 0; offset < pcm.length; offset += size) {
    socket.send(JSON.stringify({ type: 'audio', rate, data: fromByteArray(pcm.subarray(offset, offset + size)) }));
  }
}

function sendPrefix(socket: WebSocket, frames: MicFrame[]) {
  const rate = frames[0]?.rate;
  if (!rate) return;
  if (frames.some(frame => frame.rate !== rate)) {
    for (const frame of frames) sendPcm(socket, frame.pcm, frame.rate);
    return;
  }
  const prefix = new Uint8Array(frames.reduce((bytes, frame) => bytes + frame.pcm.length, 0));
  let offset = 0;
  for (const { pcm } of frames) {
    prefix.set(pcm, offset);
    offset += pcm.length;
  }
  sendPcm(socket, prefix, rate);
}

const BAR_RADIUS = 34;
/** The wave has the top of the bar to itself, above the status and the buttons. */
const BAND = { y: 38, swing: 27, ends: 16 };

export const LiveConversation = forwardRef<LiveConversationHandle, Props>(function LiveConversation({
  visible, conversationId, progress, preferences, onCaptions, onResult, onSaved, onOpen, onExit, onDrain, onShopChanged, reduceMotion,
}, ref) {
  const { IOS, BRAND, ui } = useTheme();
  const { t, tr, money, count } = useI18n();
  const narrow = useNarrowLayout();
  const current = useRef<Session | null>(null);
  const interruptedHistory = useRef<string | undefined>(undefined);
  const closing = useRef(false);
  const transitioning = useRef(false);
  /** Loudness of whoever is talking, from 0 to 1. */
  const level = useRef(0);
  const lastVoiceAt = useRef(0);
  const voiceActive = useRef(false);
  const welcome = welcomeSource(preferences);
  const preparedWelcome = useRef<HTMLAudioElement | undefined>(undefined);
  const preparedExit = useRef<HTMLAudioElement | undefined>(undefined);
  const exitCue = useRef<ReturnType<typeof playCue> | null>(null);
  const welcomeCue = useRef<ReturnType<typeof playCue> | null>(null);
  const [phase, setPhase] = useState<'idle' | 'connecting' | 'reconnecting' | 'live'>('idle');
  const [muted, setMuted] = useState(false);
  const [inputReady, setInputReady] = useState(false);
  const [captureReady, setCaptureReady] = useState(false);
  const [userSpeaking, setUserSpeaking] = useState(false);
  const [turnActive, setTurnActive] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [greeting, setGreeting] = useState(false);
  const [listing, setListing] = useState<ProductDraft | null>(null);
  const [archiveReview, setArchiveReview] = useState('');
  const [notice, setNotice] = useState('');
  const [uploading, setUploading] = useState(false);
  const [galleryFailed, setGalleryFailed] = useState(false);
  const [picking, setPicking] = useState(false);
  const [leaving, setLeaving] = useState(false);
  // Live follows the seller's language, so the phrase to say can differ from the setting.
  const [spokenLanguage, setSpokenLanguage] = useState<LiveLanguage>(preferences.language);

  function disconnect() {
    const session = current.current;
    if (!session) return;
    current.current = null;
    if (session.pendingHistory) interruptedHistory.current = session.conversationId;
    clearTimeout(session.watchdog);
    clearTimeout(session.reconnectTimer);
    clearTimeout(session.finishTimeout);
    clearTimeout(session.inputTimeout);
    clearTimeout(session.captionTimer);
    session.stopCue?.();
    session.audio?.close();
    session.replies.close();
    session.socket?.close();
    level.current = 0;
    lastVoiceAt.current = 0;
    voiceActive.current = false;
  }

  useEffect(() => {
    preparedWelcome.current = welcome === undefined ? undefined : preloadCue(welcome);
  }, [welcome]);

  useEffect(() => {
    preparedExit.current = preloadCue(EXIT_CUE);
  }, []);

  const talking = speaking || greeting;
  useEffect(() => {
    if (!talking || reduceMotion) return;
    const envelope = welcomeEnvelope(preferences);
    const timer = setInterval(() => {
      const loudness = greeting ? envelopeAt(envelope, welcomeCue.current?.position() ?? 0) : current.current?.audio?.level?.() ?? 0;
      // Lift the softer syllables, so the wave follows every word and not only the stressed ones.
      level.current = loudness ** .75;
    }, 33);
    return () => { clearInterval(timer); level.current = 0; };
  }, [talking, greeting, preferences, reduceMotion]);

  const working = processing || uploading || phase === 'reconnecting';
  const mood: LiveMood = talking ? 'speaking' : working ? 'thinking'
    : phase !== 'idle' && !muted && !picking && captureReady ? 'listening' : 'resting';
  const onStage = visible && !leaving;
  useEffect(() => {
    setLiveOpen(onStage);
    return () => setLiveOpen(false);
  }, [onStage]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      const session = current.current;
      if (!session || session.picking) return;
      if (state === 'active') {
        if (session.captureStarted) {
          session.audio?.mute(session.muted);
          watchInput(session);
        }
        return;
      }
      // System overlays and the audio session may briefly make iOS inactive.
      if (state === 'background') {
        if (session.finish) { session.finish(); return; }
        disconnect();
        setSpeaking(false); setGreeting(false); setPhase('idle'); setUploading(false); setPicking(false);
        setNotice('Phiên đã dừng khi bạn rời màn hình.');
      }
    });
    return () => { subscription.remove(); disconnect(); exitCue.current?.stop(); progress.stopAnimation(); };
  }, [progress]);

  useEffect(() => {
    if (!visible) {
      if (!current.current?.finish) {
        disconnect();
        closing.current = false;
      }
      progress.stopAnimation();
      progress.setValue(0);
      return;
    }
    const motion = Animated.timing(progress, {
      toValue: 1, duration: reduceMotion ? 0 : 400,
      easing: Easing.bezier(.2, .72, .23, 1), useNativeDriver: USE_NATIVE_DRIVER,
    });
    motion.start();
    return () => motion.stop();
  }, [visible, reduceMotion, progress]);

  useEffect(() => {
    if (!visible || Platform.OS === 'web') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { close(); return true; });
    return () => subscription.remove();
  });

  function meterMicrophone(rms: number, audible: boolean) {
    const now = Date.now();
    if (audible) lastVoiceAt.current = now;
    // Quiet speech should still move the light, and loud speech should not flatten it.
    level.current = audible ? Math.min(1, Math.sqrt(rms * 5)) : 0;
    const active = now - lastVoiceAt.current < 290;
    if (active !== voiceActive.current) {
      voiceActive.current = active;
      setUserSpeaking(active);
      if (active) setProcessing(false);
    }
  }

  function fail(message: string) {
    disconnect();
    setSpeaking(false); setGreeting(false); setPhase('idle'); setNotice(message); setPicking(false); setUploading(false);
  }

  function sendTurn(session: Session, socket: WebSocket) {
    socket.send('{"type":"turn"}');
    session.waiting = session.manualTurns;
    setTurnActive(false);
    setProcessing(true);
  }

  function flushCaptions(session: Session) {
    clearTimeout(session.captionTimer);
    session.captionTimer = undefined;
    if (current.current !== session || !session.captions.size) return;
    const captions = [...session.captions.values()];
    session.captions.clear();
    onCaptions(items => captions.reduce(upsertCaption, items));
  }

  function discardCaptions(session: Session, id: string | undefined, remove = true) {
    if (!id) return;
    session.closedTurns.add(id);
    session.captions.delete(liveMessageKey(id, 'user'));
    if (remove) session.replies.drop(id);
    if (remove) onCaptions(items => items.filter(item => item.turnId !== id));
  }

  async function start() {
    if (current.current || closing.current) return;
    const session: Session = { conversationId: conversationId ?? interruptedHistory.current ?? createMessageId(),
      voice: preferences.language === 'vi' ? new VoiceTurn(1050, 900) : new VoiceTurn(), micSignal: new MicSignal(),
      preRoll: new MicPrefix(1400), startup: new MicPrefix(8000), captured: false, language: preferences.language,
      inputRestarted: false,
      ready: false, captureStarted: false, pendingHistory: false, muted: false, picking: false,
      skipOutput: false, outputOpen: false, manualTurns: false, waiting: false, playing: false, fallbackTurn: createMessageId(),
      captions: new Map(), closedTurns: new Set(),
      replies: new SpokenCaptions({
        heard: () => session.audio?.heard?.(), playing: () => session.playing,
        show: caption => onCaptions(items => upsertCaption(items, caption)),
        save: turn => {
          const id = turn.response.facts.live_turn_id;
          if (typeof id === 'string') discardCaptions(session, id, false);
          onSaved(turn);
        },
      }) };
    current.current = session;
    setMuted(false); setInputReady(false); setCaptureReady(false); setSpeaking(false); setUserSpeaking(false); setTurnActive(false); setProcessing(false);
    setNotice(''); setPhase('connecting'); setUploading(false); setGalleryFailed(false); setListing(null); setArchiveReview('');
    try {
      function forwardFrame(socket: WebSocket, frame: MicFrame) {
        if (session.waiting) {
          session.startup.add(frame);
          return;
        }
        const { pcm, rate, rms } = frame;
        const signal = session.voice.observe(rms, pcm.length * 500 / rate);
        if (signal === 'start') {
          setTurnActive(true);
          setNotice(message => CLEARED_BY_SPEECH.includes(message) ? '' : message);
        }
        if (session.manualTurns) {
          if (signal === 'hold') {
            session.preRoll.add(frame);
            return;
          }
          if (signal === 'start') {
            socket.send('{"type":"speech_start"}');
            session.pendingHistory = true;
            sendPrefix(socket, session.preRoll.drain());
          }
        }
        if (socket.bufferedAmount > 900_000) throw new Error('live_audio_backlog');
        sendPcm(socket, pcm, rate);
        if (signal === 'end') sendTurn(session, socket);
      }
      session.audio = createLiveAudio({
        vietnamese: session.language === 'vi',
        microphone(raw, rate) {
          const socket = session.socket;
          // Playback picked up by the device mic can end Gemini's response mid-sentence.
          if (current.current !== session || session.muted || session.picking || session.stopCue || session.playing
              || session.readingReview) return;
          if (!session.captured) {
            session.captured = true;
            session.inputRestarted = false;
            clearTimeout(session.inputTimeout);
            setCaptureReady(true);
          }
          const frame = session.micSignal.process(raw, rate);
          meterMicrophone(frame.rms, session.voice.audible(frame.rms));
          if (!session.ready || socket?.readyState !== WebSocket.OPEN) {
            session.startup.add(frame);
            return;
          }
          try { forwardFrame(socket, frame); }
          catch { fail('Mất kết nối Live. Bạn mở lại phiên nhé.'); }
        },
        speaking(value) {
          if (current.current !== session || closing.current) return;
          if (session.playing === value) return;
          session.playing = value;
          if (value) {
            if (Platform.OS !== 'web') {
              session.captured = false;
              setCaptureReady(false);
            }
            lastVoiceAt.current = 0;
            voiceActive.current = false;
            setUserSpeaking(false);
            setProcessing(false);
          } else session.readingReview = false;
          setSpeaking(value);
          if (!value) {
            level.current = 0;
            watchInput(session);
          }
        },
        playbackIssue() {
          if (current.current === session && !closing.current) setNotice(NOTICES.playbackIssue);
        },
        inputIssue() {
          if (current.current !== session || closing.current || session.muted) return;
          session.captured = false;
          setCaptureReady(false);
          watchInput(session);
        },
      });
      exitCue.current?.stop();
      const cue = welcomeCue.current = welcome === undefined ? null : playCue(welcome, { timeout: 5500, element: preparedWelcome.current });
      session.stopCue = cue?.stop;
      setGreeting(Boolean(cue));
      const welcomeFinished = cue?.done.then(() => {
        session.stopCue = undefined;
        if (current.current === session && !closing.current) setGreeting(false);
      });
      let reconnects = 0;
      function attach() {
        const socket = session.socket = openSellerLiveSocket(session.conversationId, preferences);
        let readyAt = 0;
        function reconnect(message = NOTICES.reconnectFailed) {
          if (current.current !== session || session.socket !== socket || closing.current) return;
          if (readyAt && Date.now() - readyAt >= STABLE_CONNECTION_MS) reconnects = 0;
          if (reconnects >= MAX_RECONNECTS) {
            fail(message);
            return;
          }
          reconnects++;
          const droppedSpeech = session.voice.hasSpeech || session.waiting;
          session.socket = undefined;
          clearTimeout(session.watchdog);
          clearTimeout(session.inputTimeout);
          session.voice.reset();
          session.micSignal.reset();
          session.preRoll.drain();
          if (session.ready) session.startup.drain();
          session.waiting = session.ready = session.outputOpen = session.skipOutput = false;
          session.readingReview = false;
          session.audio?.flush();
          session.replies.end();
          level.current = lastVoiceAt.current = 0;
          voiceActive.current = false;
          setUserSpeaking(false); setTurnActive(false); setProcessing(false); setInputReady(false); setPhase('reconnecting');
          if (droppedSpeech) setNotice(NOTICES.repeatAfterReconnect);
          socket.close();
          session.reconnectTimer = setTimeout(() => {
            if (current.current !== session || closing.current) return;
            try { attach(); } catch { fail(NOTICES.reconnectFailed); }
          }, reconnects * 500);
        }
        session.watchdog = setTimeout(() => fail(NOTICES.connectionTimeout), 24_000);
        socket.onerror = () => {
          if (current.current !== session || session.socket !== socket) return;
          if (session.finish) session.finish(); else reconnect();
        };
        socket.onclose = () => {
          if (current.current !== session || session.socket !== socket) return;
          if (session.finish) session.finish(); else reconnect();
        };
        socket.onmessage = message => {
          if (current.current !== session || session.socket !== socket || typeof message.data !== 'string') return;
          try {
            const event = JSON.parse(message.data) as LiveEvent;
            switch (event.type) {
              case 'ready':
                clearTimeout(session.watchdog);
                readyAt = Date.now();
                session.manualTurns = event.turn_protocol === 1;
                if (session.manualTurns) setInputReady(true);
                session.ready = true; setPhase('live');
                for (const frame of session.startup.drain()) forwardFrame(socket, frame);
                watchInput(session);
                break;
              case 'audio_received':
                clearTimeout(session.inputTimeout);
                setInputReady(true);
                break;
              case 'audio': {
                if (session.finish || session.stopCue || event.greeting) break;
                session.outputOpen = true;
                if (session.skipOutput || session.picking) break;
                const pcm = toByteArray(event.data);
                if (pcm.length > 2 && pcm.length % 2 === 0) {
                  // Keep the read-back containing the approval phrase out of the mic.
                  session.readingReview ||= event.review;
                  session.replies.voice(session.audio?.play(pcm));
                }
                break;
              }
              case 'interrupted':
                session.outputOpen = false;
                session.skipOutput = false;
                session.audio?.interrupt();
                session.replies.cut();
                break;
              case 'audio_end':
                if (!event.greeting && !session.skipOutput) session.audio?.flush();
                break;
              case 'turn_end':
                session.outputOpen = false;
                session.skipOutput = false;
                session.audio?.flush();
                if (event.clear_captions) discardCaptions(session, event.turn_id ?? session.fallbackTurn);
                else flushCaptions(session);
                session.replies.end();
                if (!event.turn_id) session.fallbackTurn = createMessageId();
                setProcessing(false);
                if (session.waiting && !session.finish) {
                  session.waiting = false;
                  for (const frame of session.startup.drain()) forwardFrame(socket, frame);
                }
                break;
              case 'turn_saved':
                reconnects = 0;
                session.pendingHistory = session.voice.hasSpeech || session.waiting;
                interruptedHistory.current = undefined;
                {
                  const id = event.turn.response.facts.live_turn_id;
                  if (typeof id === 'string') session.replies.save(id, event.turn);
                  else {
                    if (event.turn.response.facts.voice) onCaptions([]);
                    onSaved(event.turn);
                  }
                }
                break;
              case 'finished':
                session.pendingHistory = false;
                interruptedHistory.current = undefined;
                session.finish?.(true);
                break;
              case 'transcript': {
                if (session.skipOutput && event.role === 'assistant') break;
                if (event.role === 'user') session.pendingHistory = true;
                const id = event.turn_id ?? session.fallbackTurn;
                if (session.closedTurns.has(id)) break;
                if (event.role === 'assistant') {
                  if (event.text.trim()) session.replies.text(id, event.text.trim());
                  break;
                }
                const key = liveMessageKey(id, event.role);
                session.captions.set(key, { turnId: id, role: event.role,
                  text: event.text.trim(), final: event.final || event.unclear });
                if (event.final || event.unclear) flushCaptions(session);
                else session.captionTimer ??= setTimeout(() => flushCaptions(session), 80);
                break;
              }
              case 'draft':
                setListing(event.draft);
                if (event.language) setSpokenLanguage(event.language);
                break;
              case 'archive_review':
                setArchiveReview(event.name);
                if (event.language) setSpokenLanguage(event.language);
                break;
              case 'action_done':
                setArchiveReview('');
                if (event.draft) setListing(event.draft);
                if (event.changed) onShopChanged?.();
                break;
              case 'shop_result': session.pendingHistory = true; onResult(event); break;
              case 'image_rejected': setNotice(event.message); break;
              case 'voice_unavailable': setNotice(event.has_text ? NOTICES.playbackIssue : NOTICES.noVoiceReply); break;
              case 'reconnecting':
                if (session.finish) session.finish();
                else reconnect();
                break;
              case 'ended':
                if (session.finish) session.finish();
                else fail(event.message);
                break;
              case 'error': {
                if (session.finish) session.finish();
                else if (event.retryable === true) reconnect(event.message);
                else fail(event.message);
                break;
              }
            }
          } catch {
            if (session.finish) session.finish();
            else fail('Chưa phát được phản hồi Live. Bạn mở lại phiên nhé.');
          }
        };
      }
      attach();
      if (Platform.OS !== 'web') {
        void Haptics.selectionAsync().catch(() => {});
      }
      if (current.current !== session || closing.current) return;
      await session.audio.start(welcomeFinished);
      if (current.current !== session || closing.current) return;
      session.captureStarted = true;
      watchInput(session);
    } catch (error) {
      if (current.current === session) fail(error instanceof Error ? error.message : 'Chưa mở được Live.');
    }
  }

  useImperativeHandle(ref, () => ({
    start() {
      if (visible || closing.current) return;
      onCaptions([]); onResult(null);
      setLeaving(false);
      setSpokenLanguage(preferences.language);
      onOpen();
      void start();
    },
    openOrder(id) { close(id); },
  }));

  function pauseMicrophone(session: Session) {
    session.audio?.mute(true);
    session.captured = false;
    setCaptureReady(false);
    if (session.manualTurns && session.voice.hasSpeech) session.waiting = true;
    session.voice.reset();
    session.micSignal.reset();
    session.preRoll.drain();
    session.startup.drain();
    clearTimeout(session.inputTimeout);
    level.current = 0;
    lastVoiceAt.current = 0;
    voiceActive.current = false;
    setUserSpeaking(false);
    setTurnActive(false);
    if (session.ready && session.socket?.readyState === WebSocket.OPEN) session.socket.send('{"type":"mute"}');
  }

  function watchInput(session: Session) {
    clearTimeout(session.inputTimeout);
    if (!session.ready || !session.captureStarted || session.captured || session.playing || session.muted || session.picking || session.stopCue) return;
    session.inputTimeout = setTimeout(() => {
      if (current.current !== session || session.captured || session.playing || session.muted || session.picking || closing.current) return;
      if (!session.inputRestarted) {
        session.inputRestarted = true;
        void session.audio?.restartInput().catch(() => {});
        watchInput(session);
      } else {
        session.muted = true;
        setMuted(true);
        pauseMicrophone(session);
        setNotice(NOTICES.microphoneIssue);
      }
    }, session.inputRestarted ? 5000 : 2000);
  }

  function toggleMicrophone() {
    const session = current.current;
    if (!session || session.picking) return;
    session.muted = !session.muted;
    setMuted(session.muted);
    if (session.muted) pauseMicrophone(session);
    else {
      session.inputRestarted = false;
      session.audio?.mute(false);
      watchInput(session);
    }
  }

  function interrupt() {
    const session = current.current;
    if (!session) return;
    session.stopCue?.();
    setGreeting(false);
    session.skipOutput = session.outputOpen;
    session.readingReview = false;
    session.audio?.interrupt();
    session.replies.cut();
    if (session.muted) toggleMicrophone();
  }

  async function selectPhoto(retry = false) {
    const session = current.current;
    if (!session?.ready || session.picking || session.stopCue || closing.current) return;
    const limit = 6 - (listing?.status === 'collecting' || listing?.status === 'ready' ? listing.image_count : 0);
    if (!retry && limit < 1) { setNotice('Bản nháp đã có đủ 6 ảnh.'); return; }
    session.picking = true;
    setPicking(true); setNotice('');
    if (speaking) {
      session.skipOutput = session.outputOpen;
      session.audio?.interrupt();
      session.replies.cut();
    }
    if (!session.muted) pauseMicrophone(session);
    try {
      if (!retry) {
        const images = await pickProductImages(limit, 1000);
        if (current.current !== session || !images.length) return;
        session.gallery = { images, requestId: createMessageId() };
      }
      const gallery = session.gallery;
      if (!gallery) return;
      setUploading(true);
      setGalleryFailed(false);
      const { data } = await uploadProductImages(gallery.images, session.conversationId, undefined, gallery.requestId);
      if (!data.product_draft) throw new Error('missing_draft');
      session.gallery = undefined;
      const saved = data.product_draft;
      onSaved({ message: 'Đã thêm ảnh sản phẩm', response: data, created_at: new Date().toISOString() });
      if (current.current !== session || closing.current) return;
      setListing(saved);
      if (session.socket?.readyState === WebSocket.OPEN) {
        session.skipOutput = false;
        session.socket.send(JSON.stringify({ type: 'images_added', draft_id: saved.id, run_id: data.run_id }));
      }
    } catch (error) {
      if (current.current === session) {
        setGalleryFailed(Boolean(session.gallery));
        setNotice(error instanceof ApiError ? error.message : 'Mình chưa lưu được ảnh. Bạn thử lại nhé.');
      }
    } finally {
      if (current.current === session) {
        session.picking = false;
        setPicking(false);
        setUploading(false);
        // Android may return the picker result before its foreground event.
        if (AppState.currentState === 'active' || AppState.currentState === null) {
          session.audio?.mute(session.muted);
          if (!session.muted) watchInput(session);
        }
      }
    }
  }

  function close(orderId?: number) {
    if (closing.current) return;
    closing.current = true;
    setLeaving(true);
    const session = current.current;
    transitioning.current = true;
    const socket = session?.socket;
    if (session?.ready && socket?.readyState === WebSocket.OPEN) {
      clearTimeout(session.inputTimeout);
      session.stopCue?.();
      session.audio?.close();
      session.audio = undefined;
      session.replies.close();
      onDrain(true);
      session.finish = acknowledged => {
        const recoverId = acknowledged ? undefined : session.pendingHistory ? session.conversationId : interruptedHistory.current;
        disconnect();
        if (!transitioning.current) closing.current = false;
        onDrain(false, recoverId);
      };
      session.finishTimeout = setTimeout(session.finish, 2200);
      try { socket.send('{"type":"finish"}'); }
      catch { session.finish(); }
    } else {
      disconnect();
      onDrain(false, interruptedHistory.current);
    }
    setGreeting(false);
    exitCue.current = playCue(EXIT_CUE, { element: preparedExit.current });
    Animated.timing(progress, {
      toValue: 0, duration: reduceMotion ? 0 : 170,
      easing: Easing.out(Easing.cubic), useNativeDriver: USE_NATIVE_DRIVER,
    }).start(({finished}) => {
      transitioning.current = false;
      closing.current = Boolean(current.current?.finish);
      if (!finished) return;
      setPicking(false);
      onExit(orderId);
    });
  }

  if (!visible) return null;
  const phrases = APPROVAL_PHRASES[spokenLanguage];
  const listening = phase === 'live' && inputReady && captureReady && !muted && !speaking && !greeting && !picking;
  const status = greeting ? t('Đang chào') : phase === 'reconnecting' ? t('Đang nối lại') :
    phase === 'connecting' ? captureReady ? t('Đang giữ lời bạn') : t('Đang kết nối') : phase === 'idle' ? t('Đã dừng') :
    uploading ? t('Đang lưu ảnh') : picking ? t('Đang chọn ảnh') : speaking ? t('Đang nói') : muted ? t('Micro đã tắt') :
    userSpeaking ? t('Bạn đang nói') : processing ? t('Đang xử lý') : captureReady ? t('Đang nghe') : t('Đang bật micro');
  const canSendTurn = listening && turnActive && !processing;
  const hint = phase === 'idle' ? t('Chạm để mở lại') : speaking || greeting ? t('Chạm để ngắt lời') : canSendTurn ? t('Chạm để gửi ngay') : '';
  const statusLabel = phase === 'idle' ? t('Mở lại Live') : speaking || greeting ? t('Ngắt lời') : canSendTurn ? t('Gửi lượt nói') : status;
  const finishSpeaking = () => {
    const session = current.current;
    const socket = session?.socket;
    if (!session || session.waiting || socket?.readyState !== WebSocket.OPEN || !session.voice.finish()) return;
    try { sendTurn(session, socket); }
    catch { fail('Mất kết nối Live. Bạn mở lại phiên nhé.'); }
  };
  const statusAction = phase === 'idle' ? () => void start() : speaking || greeting ? interrupt : canSendTurn ? finishSpeaking : undefined;
  function control(icon: React.ComponentProps<typeof SystemIcon>['name'], label: string, action: () => void,
    { disabled = false, tone }: { disabled?: boolean; tone?: 'end' | 'active' } = {}) {
    return <Tap accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={action}
      style={[styles.control, tone === 'end' ? styles.end : tone === 'active' && styles.active, disabled && styles.disabled]}>
      <SystemIcon name={icon} size={21} color={tone === 'active' ? '#111112' : '#FFFFFF'} />
    </Tap>;
  }
  return <Animated.View testID="live-composer" style={[styles.panel, {
    opacity: progress.interpolate({ inputRange: [0, .25, 1], outputRange: [0, 0, 1] }),
    transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }],
  }]}>
    {notice ? <View style={[styles.sheet, { backgroundColor: IOS.redSoft }]}>
      <Text accessibilityRole="alert" style={[ui.caption, { color: IOS.red }]}>{tr(notice)}</Text>
      {galleryFailed && !picking && phase === 'live' ? <Tap accessibilityRole="button" onPress={() => void selectPhoto(true)} style={styles.textAction}>
        <Text style={[ui.secondaryText, { color: IOS.red }]}>{t('Thử lưu ảnh lại')}</Text>
      </Tap> : null}
    </View> : null}
    {archiveReview && phase === 'live' ? <View testID="live-archive-review" style={[styles.sheet, { backgroundColor: IOS.card }]}>
      <Text numberOfLines={2} style={ui.listTitle}>{archiveReview}</Text>
      <Text style={[ui.caption, { color: IOS.red }]}>{t('Nói “{phrase}” để xóa khỏi gian hàng', { phrase: phrases.archive })}</Text>
    </View> : listing && listing.status !== 'cancelled' ? <View testID="live-product-draft" style={[styles.sheet, { backgroundColor: IOS.card }]}>
      <Text selectable numberOfLines={2} style={ui.listTitle}>{listing.name ?? t('Sản phẩm mới')}</Text>
      <Text style={ui.caption}>
        {[listing.price_vnd === null ? t('Chưa có giá') : money(listing.price_vnd),
          listing.stock === null ? null : t('{count} trong kho', { count: count(listing.stock) }),
          t('{count} ảnh', { count: listing.image_count })].filter(Boolean).join(' · ')}
      </Text>
      <Text style={[ui.caption, { color: listing.status === 'published' ? IOS.green : BRAND.orangeInk, fontWeight: '600' }]}>
        {listing.status === 'published' ? t('Đã đăng sản phẩm') : listing.status === 'ready' ? t('Nói “{phrase}” để đăng', { phrase: phrases.publish }) : t('Bản nháp')}
      </Text>
    </View> : null}
    <View testID="live-bar" style={styles.bar}>
      <LiveLight mood={mood} level={level} energy={reduceMotion && talking ? .45 : 0} animate={!reduceMotion} radius={BAR_RADIUS} band={BAND} />
      {/* The whole bar answers a tap, so interrupting needs no aim. */}
      <Tap accessibilityRole={statusAction ? 'button' : undefined} accessibilityLabel={statusLabel}
        accessibilityLiveRegion="polite" onPress={statusAction} style={[styles.status, narrow && styles.statusNarrow]}>
        <View style={styles.statusLines}>
          <Text testID="live-status" style={styles.statusText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={.8} maxFontSizeMultiplier={1.2}>{status}</Text>
          {hint ? <Text style={styles.hint} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={.8} maxFontSizeMultiplier={1.15}>{hint}</Text> : null}
        </View>
      </Tap>
      <View pointerEvents="box-none" style={styles.controls}>
        {control('images-outline', t('Thêm ảnh'), () => void selectPhoto(), { disabled: phase !== 'live' || picking || greeting })}
        <View pointerEvents="box-none" style={styles.pair}>
          {control(muted ? 'mic-off-outline' : 'mic-outline', muted ? t('Bật mic') : t('Tắt mic'), toggleMicrophone, { disabled: phase === 'idle' || picking, tone: muted ? 'active' : undefined })}
          {control('call-outline', t('Kết thúc Live'), () => close(), { tone: 'end' })}
        </View>
      </View>
    </View>
  </Animated.View>;
});

const styles = StyleSheet.create({
  panel: { width: '100%', gap: 8 },
  sheet: { borderRadius: 22, paddingHorizontal: 16, paddingVertical: 12, gap: 3 },
  textAction: { minHeight: 44, justifyContent: 'center' },
  // Dark in both themes, like the glass it is drawn as.
  bar: { width: '100%', maxWidth: 480, alignSelf: 'center', height: 126, borderRadius: BAR_RADIUS },
  controls: { position: 'absolute', left: 9, right: 9, bottom: 9, height: 46, flexDirection: 'row', justifyContent: 'space-between' },
  pair: { flexDirection: 'row', gap: 8 },
  control: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF1F' },
  active: { backgroundColor: '#FFFFFF' },
  end: { backgroundColor: '#E5383B' },
  disabled: { opacity: .4 },
  // Centred under the wave, as wide as the two buttons on the right allow.
  status: { position: 'absolute', inset: 0, borderRadius: BAR_RADIUS, paddingHorizontal: 114, paddingBottom: 9, justifyContent: 'flex-end' },
  statusNarrow: { paddingLeft: 62 },
  statusLines: { height: 46, alignItems: 'center', justifyContent: 'center' },
  statusText: { color: '#F6F6F8', fontSize: 16, lineHeight: 21, fontWeight: '600', letterSpacing: -.2, textAlign: 'center' },
  hint: { color: '#B4B4BC', fontSize: 13, lineHeight: 17, textAlign: 'center' },
});
