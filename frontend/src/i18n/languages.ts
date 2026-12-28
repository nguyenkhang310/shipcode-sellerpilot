export const LANGUAGES = [
  { code: 'vi', label: 'Tiếng Việt', short: 'VI', spoken: 'Tiếng Việt', locale: 'vi-VN' },
  { code: 'en', label: 'English', short: 'EN', spoken: 'English', locale: 'en-US' },
  { code: 'zh', label: '简体中文', short: '简', spoken: '普通话', locale: 'zh-CN' },
  // Hong Kong and Taiwan read the same traditional text; Live speaks Cantonese.
  { code: 'hk', label: '繁體中文', short: '繁', spoken: '廣東話', locale: 'zh-HK' },
] as const;

export type AppLanguage = typeof LANGUAGES[number]['code'];
export const DEFAULT_LANGUAGE: AppLanguage = 'vi';
export const isAppLanguage = (value: unknown): value is AppLanguage => LANGUAGES.some(language => language.code === value);
export const isChinese = (language: AppLanguage) => language === 'zh' || language === 'hk';
export const localeOf = (language: AppLanguage) => LANGUAGES.find(item => item.code === language)!.locale;
