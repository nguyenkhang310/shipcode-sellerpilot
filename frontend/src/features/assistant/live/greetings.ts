import type { LivePreferences } from './locale';

// Recorded welcomes play while the connection opens.
const WELCOMES: Record<LivePreferences['language'], Record<LivePreferences['voice'], number>> = {
  vi: {
    female: require('../../../../assets/live-greetings/vi-female.mp3'),
    male: require('../../../../assets/live-greetings/vi-male.mp3'),
  },
  en: {
    female: require('../../../../assets/live-greetings/en-female.mp3'),
    male: require('../../../../assets/live-greetings/en-male.mp3'),
  },
  zh: {
    female: require('../../../../assets/live-greetings/zh-female.mp3'),
    male: require('../../../../assets/live-greetings/zh-male.mp3'),
  },
  hk: {
    female: require('../../../../assets/live-greetings/hk-female.mp3'),
    male: require('../../../../assets/live-greetings/hk-male.mp3'),
  },
};

/** Loudness of each recording every 50 ms, from 0 to 9, so the light moves with the words. */
const LOUDNESS: Record<LivePreferences['language'], Record<LivePreferences['voice'], string>> = {
  vi: {
    female: '3397458554200000003867654237501755555671365555552553',
    male: '16656644100001245654444486103636557403955552553',
  },
  en: {
    female: '16849995310000134852778647603814636454212232216451',
    male: '358964620000005773566782754676872457333774',
  },
  zh: {
    female: '39884665200000000376537563363365553364437631852573332523352',
    male: '18857400000000168796456554662754752628742363553',
  },
  hk: {
    female: '7756876667641111100769507965376575467457485496466677652',
    male: '475777200000000686737347526888574555563955657614452',
  },
};

export function welcomeSource({ language, voice }: LivePreferences): number {
  return WELCOMES[language][voice];
}

export function welcomeEnvelope({ language, voice }: LivePreferences) {
  return Float32Array.from(LOUDNESS[language][voice], digit => Number(digit) / 9);
}
