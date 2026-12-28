import { Platform } from 'react-native';
import { createAudioPlayer } from 'expo-audio';
import { Asset } from 'expo-asset';
import { noteNativeAudioRelease, openLoudspeaker, runNativeAudioWork, waitForNativeAudioRelease } from './nativeAudioSession';

export function preloadCue(source: number) {
  if (Platform.OS === 'web') {
    const media = new Audio(Asset.fromModule(source).uri);
    media.preload = 'auto';
    return media;
  }
  void Asset.loadAsync(source).catch(() => {});
}

export function playCue(source: number, {
  timeout = 700, element,
}: { timeout?: number; element?: HTMLAudioElement } = {}) {
  let player: ReturnType<typeof createAudioPlayer> | undefined;
  let media: HTMLAudioElement | undefined;
  let subscription: { remove: () => void } | undefined;
  let active = true;
  let started = false;
  let resolveDone!: () => void;
  const done = new Promise<void>(resolve => { resolveDone = resolve; });

  function stop() {
    if (!active) return;
    active = false;
    clearTimeout(timer);
    subscription?.remove();
    if (media) {
      media.onended = media.onerror = media.onplaying = null;
      if (!media.ended) media.pause();
    }
    if (player) {
      try { player.release(); }
      catch { /* Audio services may already have reset. */ }
      noteNativeAudioRelease();
    }
    resolveDone();
  }

  function trackStart(duration: number, position: number) {
    if (!active || started) return;
    started = true;
    clearTimeout(timer);
    const remaining = (duration - position) * 1000;
    timer = setTimeout(stop, Number.isFinite(remaining) && remaining > 0
      ? Math.min(timeout, remaining + 600) : timeout);
  }

  let timer = setTimeout(stop, 1500);
  async function play() {
    try {
      const asset = Asset.fromModule(source);
      if (Platform.OS === 'web') {
        media = element?.getAttribute('src') === asset.uri ? element : new Audio(asset.uri);
        if (media.currentTime) media.currentTime = 0;
        media.onended = stop;
        media.onerror = stop;
        media.onplaying = () => { if (media) trackStart(media.duration, media.currentTime); };
        await media.play();
        return;
      }
      await runNativeAudioWork(async () => {
        await waitForNativeAudioRelease();
        if (active) await openLoudspeaker();
      });
      if (!active) return;
      player = createAudioPlayer(asset.localUri ?? source, { keepAudioSessionActive: true, updateInterval: 40 });
      subscription = player.addListener('playbackStatusUpdate', status => {
        if (status.playing) trackStart(status.duration, status.currentTime);
        if (status.didJustFinish || status.duration > 0 && status.currentTime >= status.duration - .02) stop();
      });
      player.play();
    } catch { stop(); }
  }

  void play();
  return {
    done, stop,
    /** Seconds of the recording heard so far. */
    position: () => active && started ? media?.currentTime ?? player?.currentTime ?? 0 : 0,
  };
}
