import { isAppLanguage, type AppLanguage } from '../../../i18n/languages';

export type LiveLanguage = AppLanguage;
export type LivePreferences = { voice: 'male' | 'female'; language: LiveLanguage };

export const DEFAULT_LIVE_PREFERENCES: LivePreferences = { voice: 'female', language: 'vi' };

/** The server matches these words in the language being spoken, so the hint
 * shows them as they must be said even when the app uses another language. */
export const APPROVAL_PHRASES: Record<LiveLanguage, { publish: string; archive: string }> = {
  vi: { publish: 'xác nhận đăng', archive: 'xác nhận xóa sản phẩm' },
  en: { publish: 'confirm publish', archive: 'confirm product removal' },
  zh: { publish: '确认发布', archive: '确认删除商品' },
  hk: { publish: '確認發佈', archive: '確認刪除商品' },
};

/** Live speaks the app's language until the seller picks another one. That
 * choice holds for the app language it was made in; older saves have no `app`
 * and were all made while the app was Vietnamese. */
export function parseLivePreferences(raw: string | null, app: AppLanguage = 'vi'): LivePreferences {
  try {
    const saved = raw ? JSON.parse(raw) : null;
    const spoken = isAppLanguage(saved?.language) ? saved.language : undefined;
    return {
      voice: saved?.voice === 'male' || saved?.voice === 'female' ? saved.voice
        : spoken === 'en' ? 'male' : DEFAULT_LIVE_PREFERENCES.voice,
      language: spoken && (saved.app ?? 'vi') === app ? spoken : app,
    };
  } catch {
    return { ...DEFAULT_LIVE_PREFERENCES, language: app };
  }
}
