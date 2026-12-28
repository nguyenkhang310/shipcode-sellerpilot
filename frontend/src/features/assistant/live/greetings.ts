import type { LivePreferences } from './locale';

// Recorded welcomes play while the connection opens. Chinese has no recording
// yet: that session starts listening straight away.
const WELCOMES: Partial<Record<LivePreferences['language'], Record<LivePreferences['voice'], number>>> = {
  vi: {
    female: require('../../../../assets/live-greetings/vi-female.mp3'),
    male: require('../../../../assets/live-greetings/vi-male.mp3'),
  },
  en: {
    female: require('../../../../assets/live-greetings/en-female.mp3'),
    male: require('../../../../assets/live-greetings/en-male.mp3'),
  },
};

export function welcomeSource({ language, voice }: LivePreferences): number | undefined {
  return WELCOMES[language]?.[voice];
}
