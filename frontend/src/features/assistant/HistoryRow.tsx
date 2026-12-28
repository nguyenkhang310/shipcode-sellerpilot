import { SystemIcon } from '../../components/ui/SystemIcon';
import { useEffect, useRef } from 'react';
import { ActivityIndicator, Animated, PanResponder, Platform, Pressable, Text, View } from 'react-native';
import { ConversationSummary } from '../../api/types';
import { useI18n } from '../../i18n/LanguageProvider';
import { Tap } from '../../components/ui/Tap';
import { useTheme } from '../../theme/ThemeProvider';

const ACTION_WIDTH = 136;
type Props = {
  item: ConversationSummary; selected: boolean; revealed: boolean; disabled: boolean; busy: boolean;
  onReveal: (id: string | null) => void; onOpen: () => void; onPin: () => void; onDelete: () => void;
};

export function HistoryRow(props: Props) {
  const { ui, IOS } = useTheme();
  const { t, shortDay } = useI18n();
  const latest = useRef(props); latest.current = props;
  const x = useRef(new Animated.Value(0)).current;
  const origin = useRef(0);
  useEffect(() => {
    const animation = Animated.spring(x, { toValue: props.revealed ? -ACTION_WIDTH : 0, speed: 24, bounciness: 0, useNativeDriver: Platform.OS !== 'web' });
    animation.start(); return () => animation.stop();
  }, [props.revealed, x]);
  const gesture = useRef(PanResponder.create({
    onMoveShouldSetPanResponderCapture: (_event, state) => !latest.current.disabled && Math.abs(state.dx) > 10 && Math.abs(state.dx) > Math.abs(state.dy) * 1.4,
    onMoveShouldSetPanResponder: (_event, state) => !latest.current.disabled && Math.abs(state.dx) > 10 && Math.abs(state.dx) > Math.abs(state.dy) * 1.4,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => { origin.current = latest.current.revealed ? -ACTION_WIDTH : 0; x.stopAnimation(); },
    onPanResponderMove: (_event, state) => x.setValue(Math.min(0, Math.max(-ACTION_WIDTH, origin.current + state.dx))),
    onPanResponderRelease: (_event, state) => {
      const open = origin.current + state.dx < -ACTION_WIDTH * .4;
      latest.current.onReveal(open ? latest.current.item.id : null);
      Animated.spring(x, { toValue: open ? -ACTION_WIDTH : 0, speed: 24, bounciness: 0, useNativeDriver: Platform.OS !== 'web' }).start();
    },
    onPanResponderTerminate: () => Animated.spring(x, { toValue: latest.current.revealed ? -ACTION_WIDTH : 0, useNativeDriver: Platform.OS !== 'web' }).start(),
  })).current;
  const action = (color: string) => ({ flex: 1, minHeight: 54, alignItems: 'center' as const, justifyContent: 'center' as const, gap: 5, borderRadius: 16, backgroundColor: color });
  const updated = new Date(props.item.updated_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
  return <View testID={'history-row-' + props.item.id} style={{ overflow: 'hidden', borderRadius: 18, marginBottom: 4 }} {...gesture.panHandlers}>
    <View pointerEvents={props.revealed ? 'auto' : 'none'} accessibilityElementsHidden={!props.revealed} importantForAccessibility={props.revealed ? 'auto' : 'no-hide-descendants'} aria-hidden={!props.revealed}
      style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: ACTION_WIDTH, flexDirection: 'row', paddingLeft: 6, gap: 6 }}>
      <Tap accessibilityRole="button" accessibilityLabel={props.item.is_pinned ? t('Bỏ ghim cuộc trò chuyện') : t('Ghim cuộc trò chuyện')} disabled={props.disabled} onPress={props.onPin} style={action(IOS.fill)}>
        {props.busy ? <ActivityIndicator color={IOS.label} /> : <SystemIcon name={props.item.is_pinned ? 'pin-outline' : 'pin'} size={20} color={IOS.label} />}<Text style={{ color: IOS.label, fontSize: 13 }}>{props.item.is_pinned ? t('Bỏ ghim') : t('Ghim')}</Text>
      </Tap>
      <Tap accessibilityRole="button" accessibilityLabel={t('Xóa cuộc trò chuyện')} disabled={props.disabled} onPress={props.onDelete} style={action(IOS.redSoft)}>
        <SystemIcon name="trash-outline" size={20} color={IOS.red} /><Text style={{ color: IOS.red, fontSize: 13 }}>{t('Xóa')}</Text>
      </Tap>
    </View>
    <Animated.View style={{ transform: [{ translateX: x }], flexDirection: 'row', alignItems: 'center', borderRadius: 18, backgroundColor: props.selected ? IOS.card : IOS.bg }}>
      <Pressable accessibilityRole="button" accessibilityLabel={props.item.title} accessibilityState={{ selected: props.selected }} disabled={props.disabled}
        onPress={() => props.revealed ? props.onReveal(null) : props.onOpen()} onLongPress={() => props.onReveal(props.revealed ? null : props.item.id)}
        style={({ pressed }) => ({ flex: 1, minWidth: 0, paddingVertical: 12, paddingLeft: 14, gap: 2, opacity: pressed ? .65 : 1 })}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>{props.item.is_pinned ? <SystemIcon name="pin" size={13} color={IOS.secondary} /> : null}<Text numberOfLines={2} style={[ui.productName, { flex: 1 }, props.selected && { fontWeight: '600' }]}>{props.item.title}</Text></View>
        <Text style={[ui.caption, { fontSize: 13 }]}>{shortDay(updated)}</Text>
      </Pressable>
      <Tap accessibilityRole="button" accessibilityLabel={t('Thao tác: {title}', { title: props.item.title })} accessibilityState={{ expanded: props.revealed }} disabled={props.disabled} onPress={() => props.onReveal(props.revealed ? null : props.item.id)} style={{ width: 44, minHeight: 60, alignItems: 'center', justifyContent: 'center' }}><SystemIcon name="ellipsis-horizontal" size={19} color={IOS.secondary} /></Tap>
    </Animated.View>
  </View>;
}
