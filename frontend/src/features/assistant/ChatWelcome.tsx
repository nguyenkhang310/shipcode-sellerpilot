import { Ionicons } from '@expo/vector-icons';
import { type ReactNode, useEffect, useRef } from 'react';
import { Animated, Easing, Platform, StyleProp, Text, useWindowDimensions, View, ViewStyle } from 'react-native';
import { BrandLogo } from '../../components/ui/BrandLogo';
import { InterfaceIcon } from '../../components/ui/InterfaceIcon';
import { Tap } from '../../components/ui/Tap';
import { useI18n } from '../../i18n/LanguageProvider';
import type { AskQuestion } from './question';
import { useTheme } from '../../theme/ThemeProvider';

const PROMPTS = [
  { icon: 'trend', title: 'Hôm nay shop thế nào?', hint: 'Đơn hàng và giá trị tính đến lúc này',
    message: 'Hôm nay shop có bao nhiêu đơn và giá trị đơn hàng bao nhiêu?' },
  { icon: 'inventory', title: 'Kiểm tra hàng sắp hết', hint: 'SKU cần nhập thêm',
    message: 'Những sản phẩm nào sắp hết hàng?' },
  { icon: 'search', title: 'Tìm sản phẩm trong shop', hint: 'Giá, tồn kho và phân loại',
    message: 'Shop đang có những sản phẩm nào?' },
  { icon: 'plan', title: 'Lập kế hoạch cho shop', hint: 'Việc cần làm trong 7 ngày tới',
    message: 'Phân tích số liệu 7 ngày qua và lập kế hoạch kinh doanh 7 ngày tới. Chọn sản phẩm ưu tiên, lịch hành động, ý tưởng video TikTok và cách đo kết quả.' },
] as const;

/** What the cards need to know about the shop. Plain numbers, so the chat stays still while the figures refresh. */
export type WelcomeCounts = { pendingOrders: number; lowStock: number };

/** One sentence, then four things to start with. The narrow side panel lists its own questions. */
export function ChatWelcome({ onAsk, onPhoto, pendingOrders, lowStock, quiet, disabled, reduceMotion }: WelcomeCounts & {
  onAsk: AskQuestion; onPhoto: () => void;
  /** While the seller types, only the sentence stays. */
  quiet: boolean; disabled: boolean; reduceMotion: boolean;
}) {
  const { ui, IOS, desktop } = useTheme();
  const { t } = useI18n();
  return <>
    <View style={ui.welcome}>
      <BrandLogo size={desktop ? 38 : 44} />
      <Text accessibilityRole="header" numberOfLines={Platform.OS === 'web' ? undefined : 1} adjustsFontSizeToFit minimumFontScale={.8} style={ui.welcomeTitle}>{t('Mình giúp gì cho shop hôm nay?')}</Text>
    </View>
    {desktop ? <View style={ui.promptList}>{PROMPTS.map((prompt, index) => <View key={prompt.title}>
      {index ? <View style={[ui.separator, { marginLeft: 55 }]} /> : null}
      <Tap accessibilityRole="button" accessibilityLabel={t(prompt.title)} onPress={() => onAsk(prompt.message)} style={ui.prompt}>
        <View style={ui.iconTile}><InterfaceIcon name={prompt.icon} size={17} color={IOS.label} /></View>
        <View style={ui.grow}><Text style={ui.promptText}>{t(prompt.title)}</Text><Text style={ui.promptHint}>{t(prompt.hint)}</Text></View>
        <Ionicons name="chevron-forward" size={16} color={IOS.tertiary} accessible={false} aria-hidden />
      </Tap>
    </View>)}</View>
      : quiet ? null : <Suggestions onAsk={onAsk} onPhoto={onPhoto} pendingOrders={pendingOrders} lowStock={lowStock} disabled={disabled} reduceMotion={reduceMotion} />}
  </>;
}

function Suggestions({ onAsk, onPhoto, pendingOrders, lowStock, disabled, reduceMotion }: WelcomeCounts & {
  onAsk: AskQuestion; onPhoto: () => void; disabled: boolean; reduceMotion: boolean;
}) {
  const { ui, IOS } = useTheme();
  const { t, count } = useI18n();
  // Short phones keep the titles and drop the hints, so all four cards still fit.
  const short = useWindowDimensions().height < 700;
  // The second card names whatever is waiting in the shop right now.
  const waiting = pendingOrders > 0 ? { title: t('{count} đơn chờ xác nhận', { count: count(pendingOrders) }), hint: t('Xem đơn nào nên xử lý trước'), ask: 'Hôm nay mình cần làm gì?' } as const
    : lowStock > 0 ? { title: t('{count} sản phẩm sắp hết', { count: count(lowStock) }), hint: t('Gợi ý mặt hàng cần nhập thêm'), ask: PROMPTS[1].message } as const
    : { title: t('Việc cần làm hôm nay'), hint: t('Đơn chờ, hàng sắp hết và đánh giá'), ask: 'Hôm nay mình cần làm gì?' } as const;
  const cards = [
    { key: 'today', icon: 'trend', title: t('Tình hình hôm nay'), hint: t(PROMPTS[0].hint), open: () => onAsk(PROMPTS[0].message) },
    { key: 'waiting', icon: 'todo', title: waiting.title, hint: waiting.hint, open: () => onAsk(waiting.ask) },
    { key: 'photo', icon: 'photo', title: t('Đăng bán từ ảnh'), hint: t('Chọn ảnh, mình soạn bài đăng'), open: onPhoto },
    { key: 'plan', icon: 'plan', title: t('Kế hoạch 7 ngày tới'), hint: t('Sản phẩm ưu tiên và ý tưởng TikTok'), open: () => onAsk(PROMPTS[3].message) },
  ] as const;
  return <View testID="chat-suggestions" style={[ui.suggestions, short && ui.suggestionsShort]}>{[cards.slice(0, 2), cards.slice(2)].map((row, line) => <View key={line} style={ui.suggestionRow}>
    {row.map((card, column) => <Rise key={card.key} delay={(line * 2 + column) * 45} still={reduceMotion} style={ui.suggestionCell}>
      <Tap testID={'suggestion-' + card.key} accessibilityRole="button" accessibilityLabel={card.title} accessibilityHint={card.hint} disabled={disabled} onPress={card.open} style={[ui.suggestion, short && ui.suggestionShort]}>
        <View style={[ui.suggestionIcon, short && ui.suggestionIconShort]}><InterfaceIcon name={card.icon} size={short ? 19 : 22} color={IOS.secondary} /></View>
        <Text numberOfLines={2} style={[ui.suggestionTitle, short && ui.suggestionTitleShort]}>{card.title}</Text>
        {short ? null : <Text numberOfLines={2} style={ui.suggestionHint}>{card.hint}</Text>}
      </Tap>
    </Rise>)}
  </View>)}</View>;
}

/** The cards come up one after another. */
function Rise({ delay, still, style, children }: { delay: number; still: boolean; style: StyleProp<ViewStyle>; children: ReactNode }) {
  const progress = useRef(new Animated.Value(still ? 1 : 0)).current;
  useEffect(() => {
    if (still) { progress.setValue(1); return; }
    const rise = Animated.timing(progress, { toValue: 1, delay, duration: 280, easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== 'web', isInteraction: false });
    rise.start();
    return () => rise.stop();
  }, [delay, still, progress]);
  return <Animated.View style={[style, { opacity: progress, transform: [{ translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [12, 0] }) }] }]}>{children}</Animated.View>;
}
