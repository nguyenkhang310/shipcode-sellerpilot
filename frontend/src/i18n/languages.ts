export const LANGUAGES = [
  { code: 'vi', label: 'Tiếng Việt', short: 'VI', locale: 'vi-VN' },
  { code: 'en', label: 'English', short: 'EN', locale: 'en-US' },
  { code: 'zh', label: '中文', short: '中', locale: 'zh-CN' },
] as const;

export type AppLanguage = typeof LANGUAGES[number]['code'];
export const DEFAULT_LANGUAGE: AppLanguage = 'vi';
export const isAppLanguage = (value: unknown): value is AppLanguage => LANGUAGES.some(language => language.code === value);
export const localeOf = (language: AppLanguage) => LANGUAGES.find(item => item.code === language)!.locale;
