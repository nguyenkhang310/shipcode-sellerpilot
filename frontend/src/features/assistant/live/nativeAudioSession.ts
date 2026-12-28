import { Platform } from 'react-native';
import { setAudioModeAsync } from 'expo-audio';

let audioWork = Promise.resolve();
let releaseUntil = 0;

export function runNativeAudioWork(work: () => Promise<void>) {
  const next = audioWork.then(work);
  audioWork = next.catch(() => {});
  return next;
}

/**
 * The loudspeaker at full level. The Live microphone runs in iOS's measurement mode, which plays far
 * more quietly and stays on after the mic stops. expo-audio only returns to the normal mode when other
 * apps' sound is not mixed in, so `doNotMix` is what makes the assistant loud.
 */
export const openLoudspeaker = () => setAudioModeAsync({
  allowsRecording: false, playsInSilentMode: true, shouldRouteThroughEarpiece: false, interruptionMode: 'doNotMix',
});

export function noteNativeAudioRelease() {
  if (Platform.OS === 'ios') releaseUntil = Date.now() + 180;
}

export async function waitForNativeAudioRelease() {
  // Expo can deactivate AVAudioSession 100 ms after player.release() or
  // stream.stop(). Its playback registry doesn't include PCM AudioStreams.
  for (let delay = releaseUntil - Date.now(); delay > 0; delay = releaseUntil - Date.now()) {
    await new Promise<void>(resolve => setTimeout(resolve, delay));
  }
}
