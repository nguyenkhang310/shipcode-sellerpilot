import { Ionicons } from '@expo/vector-icons';
import { Text, View } from 'react-native';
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
    message: 'Những sản phẩm nào sắp hết hàng?', only: 'extension' },
  { icon: 'orders', title: 'Việc cần làm hôm nay', hint: 'Đơn chờ, hàng sắp hết và đánh giá',
    message: 'Việc cần làm hôm nay', only: 'app' },
  { icon: 'search', title: 'Tìm sản phẩm trong shop', hint: 'Giá, tồn kho và phân loại',
    message: 'Shop đang có những sản phẩm nào?' },
  { icon: 'plan', title: 'Lập kế hoạch cho shop', hint: 'Việc cần làm trong 7 ngày tới',
    message: 'Phân tích số liệu 7 ngày qua và lập kế hoạch kinh doanh 7 ngày tới. Chọn sản phẩm ưu tiên, lịch hành động, ý tưởng video TikTok và cách đo kết quả.' },
] as const;

export function ChatWelcome({ compact, titleOnly, onAsk }: { compact: boolean; titleOnly: boolean; onAsk: AskQuestion }) {
  const { ui, IOS, desktop } = useTheme();
  const { t } = useI18n();
  // The day's queues come from the shop itself, which the marketplace side panel does not read.
  const prompts = PROMPTS.filter(prompt => !('only' in prompt) || prompt.only === (desktop ? 'extension' : 'app'));
  return <>
    <View style={ui.welcome}>
      <BrandLogo size={desktop || titleOnly ? 40 : compact ? 46 : 56} />
      <Text accessibilityRole="header" style={[ui.welcomeTitle, { marginTop: compact || desktop ? 8 : 14 }, titleOnly && { fontSize: 23, lineHeight: 30, letterSpacing: -.6 }]}>{t('Mình giúp gì cho shop hôm nay?')}</Text>
    </View>
    {titleOnly ? null : <View style={[ui.promptList, compact && { marginTop: 16 }]}>{prompts.map((prompt, index) => <View key={prompt.title}>
      {index ? <View style={[ui.separator, { marginLeft: desktop ? 55 : 70 }]} /> : null}
      <Tap accessibilityRole="button" accessibilityLabel={t(prompt.title)} onPress={() => onAsk(prompt.message)} style={[ui.prompt, compact && !desktop && { minHeight: 58, paddingVertical: 8 }]}>
        <View style={ui.iconTile}><InterfaceIcon name={prompt.icon} size={desktop ? 17 : 20} color={IOS.label} /></View>
        <View style={ui.grow}><Text style={ui.promptText}>{t(prompt.title)}</Text><Text style={ui.promptHint}>{t(prompt.hint)}</Text></View>
        <Ionicons name="chevron-forward" size={16} color={IOS.tertiary} accessible={false} aria-hidden />
      </Tap>
    </View>)}</View>}
    {titleOnly || compact || desktop ? null : <Text style={[ui.caption, { textAlign: 'center', marginTop: 16, paddingHorizontal: 12 }]}>{t('Ảnh và giọng nói được gửi cho AI xử lý. Tránh gửi thông tin riêng tư.')}</Text>}
  </>;
}
