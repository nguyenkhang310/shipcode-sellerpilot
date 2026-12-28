import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNarrowLayout, useWideLayout } from '../../components/layout/useLayout';
import { Tap } from '../../components/ui/Tap';
import { useI18n } from '../../i18n/LanguageProvider';
import { useTheme } from '../../theme/ThemeProvider';
import { shiftDay, todayInShop } from './dates';

const choices = [1, 7, 30] as const;
const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'] as const;
const monthOf = (date: string) => date.slice(0, 7) + '-01';
const shiftMonth = (month: string, delta: number) => {
  const date = new Date(month + 'T12:00:00Z'); date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0, 10);
};

export function PeriodPicker({ days, date, onDays, onDate, reduceMotion }: {
  days: number; date: string | null; onDays: (days: number) => void; onDate: (date: string) => void; reduceMotion: boolean;
}) {
  const { IOS, BRAND, ui } = useTheme();
  const narrow = useNarrowLayout(), wide = useWideLayout();
  const { t, day: displayDate, month: monthLabel } = useI18n();
  const insets = useSafeAreaInsets();
  const today = todayInShop();
  const [open, setOpen] = useState(false), [pending, setPending] = useState(date || today), [month, setMonth] = useState(monthOf(date || today));
  const [width, setWidth] = useState(0);
  const selection = date ? 3 : Math.max(0, choices.findIndex(value => value === days));
  const x = useRef(new Animated.Value(0)).current, measured = useRef(0);
  const cellWidth = Math.max(0, (width - 8) / 4);
  useEffect(() => {
    if (measured.current !== cellWidth || reduceMotion) { measured.current = cellWidth; x.setValue(selection * cellWidth); return; }
    const animation = Animated.timing(x, { toValue: selection * cellWidth, duration: 180, easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== 'web', isInteraction: false });
    animation.start(); return () => animation.stop();
  }, [selection, cellWidth, reduceMotion, x]);
  const show = () => { setPending(date || today); setMonth(monthOf(date || today)); setOpen(true); };
  const firstWeekday = (new Date(month + 'T12:00:00Z').getUTCDay() + 6) % 7;
  const nextMonth = shiftMonth(month, 1);
  const length = new Date(shiftDay(nextMonth, -1) + 'T12:00:00Z').getUTCDate();
  const cells = Array.from({ length: 42 }, (_, index) => {
    const day = index - firstWeekday + 1;
    return day > 0 && day <= length ? month.slice(0, 8) + String(day).padStart(2, '0') : null;
  });
  const chosenDay = date || today;
  return <>
    <View testID="period-picker" onLayout={event => setWidth(event.nativeEvent.layout.width)} style={ui.segment}>
      {cellWidth ? <Animated.View testID="period-indicator" pointerEvents="none" style={[ui.segmentSelected, s.indicator, { width: cellWidth, transform: [{ translateX: x }] }]} /> : null}
      {choices.map((value, index) => <Pressable key={value} accessibilityRole="button" accessibilityState={{ selected: selection === index }} onPress={() => onDays(value)} style={ui.segmentItem}>
        <Text numberOfLines={1} style={[ui.segmentText, narrow && { fontSize: 13 }, selection === index && ui.segmentTextSelected]}>{value === 1 ? t('Hôm nay') : t('{days} ngày', { days: value })}</Text></Pressable>)}
      <Pressable accessibilityRole="button" accessibilityLabel={t('Chọn ngày xem số liệu')} accessibilityState={{ selected: Boolean(date), expanded: open }} onPress={show} style={ui.segmentItem}><Ionicons name="calendar-outline" size={19} color={date ? IOS.label : IOS.secondary} /></Pressable>
    </View>
    <View style={s.dateRow}>
      <Text numberOfLines={1} style={[ui.caption, ui.grow]}>{days === 1 ? (date ? displayDate(date) : t('Hôm nay') + ' · ' + displayDate(today)) : t('{days} ngày gần nhất', { days })}</Text>
      <Tap accessibilityRole="button" accessibilityLabel={t('Xem ngày trước')} disabled={days !== 1 || chosenDay <= '1970-01-01'} onPress={() => onDate(shiftDay(chosenDay, -1))} style={[ui.circleButton, { opacity: days === 1 ? 1 : .3 }]}><Ionicons name="chevron-back" size={18} color={IOS.label} /></Tap>
      <Tap accessibilityRole="button" accessibilityLabel={t('Xem ngày sau')} disabled={days !== 1 || chosenDay >= today} onPress={() => onDate(shiftDay(chosenDay, 1))} style={[ui.circleButton, { opacity: days === 1 && chosenDay < today ? 1 : .3, marginRight: -10 }]}><Ionicons name="chevron-forward" size={18} color={IOS.label} /></Tap>
    </View>
    <Modal visible={open} transparent animationType={reduceMotion ? 'none' : 'fade'} onRequestClose={() => setOpen(false)}>
      <View style={[ui.modalOverlay, wide && ui.dialogOverlay]}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('Đóng lịch chọn ngày')} onPress={() => setOpen(false)} style={StyleSheet.absoluteFill} />
        <View accessibilityViewIsModal style={[s.calendar, wide && { borderRadius: 30 }, { backgroundColor: IOS.card, paddingBottom: Math.max(insets.bottom, 18) }]}>
          <View style={ui.between}><Text accessibilityRole="header" style={ui.sheetTitle}>{t('Chọn ngày')}</Text><Tap accessibilityRole="button" accessibilityLabel={t('Đóng lịch')} onPress={() => setOpen(false)} style={ui.sheetClose}><Ionicons name="close" size={21} color={IOS.label} /></Tap></View>
          <ScrollView style={{ flexShrink: 1, minHeight: 0 }}>
            <View style={[ui.between, { marginTop: 8 }]}>
              <Tap accessibilityRole="button" accessibilityLabel={t('Tháng trước')} disabled={month <= '1970-01-01'} onPress={() => setMonth(shiftMonth(month, -1))} style={ui.circleButton}><Ionicons name="chevron-back" size={18} color={IOS.label} /></Tap>
              <Text accessibilityLiveRegion="polite" style={ui.listTitle}>{monthLabel(month)}</Text>
              <Tap accessibilityRole="button" accessibilityLabel={t('Tháng sau')} disabled={nextMonth > today} onPress={() => setMonth(nextMonth)} style={[ui.circleButton, nextMonth > today && { opacity: .3 }]}><Ionicons name="chevron-forward" size={18} color={IOS.label} /></Tap>
            </View>
            <View style={{ flexDirection: 'row' }}>{WEEKDAYS.map(day => <Text key={day} style={[ui.caption, s.weekday]}>{t(day)}</Text>)}</View>
            {Array.from({ length: 6 }, (_, week) => <View key={week} style={{ flexDirection: 'row' }}>{cells.slice(week * 7, week * 7 + 7).map((value, index) => value ? <Pressable key={value} accessibilityRole="button" accessibilityLabel={t('Ngày {date}', { date: displayDate(value) })} accessibilityState={{ selected: value === pending, disabled: value > today }} disabled={value > today} onPress={() => setPending(value)}
              style={[s.day, { opacity: value > today ? .28 : 1 }]}><View style={[s.dayMark, value === pending ? { backgroundColor: BRAND.orange } : value === today && { backgroundColor: IOS.fill }]}>
              <Text style={{ fontSize: 16, fontWeight: value === pending ? '700' : '400', color: value === pending ? BRAND.onOrange : IOS.label, fontVariant: ['tabular-nums'] }}>{Number(value.slice(8))}</Text></View></Pressable> : <View key={'empty-' + index} style={s.day} />)}</View>)}
          </ScrollView>
          <Tap accessibilityRole="button" onPress={() => { onDate(pending); setOpen(false); }} style={[ui.primaryButton, { marginTop: 14 }]}><Text style={ui.primaryText}>{t('Xem ngày {date}', { date: displayDate(pending) })}</Text></Tap>
        </View>
      </View>
    </Modal>
  </>;
}

const s = StyleSheet.create({
  indicator: { position: 'absolute', left: 4, top: 4, bottom: 4, borderRadius: 19 },
  dateRow: { flexDirection: 'row', alignItems: 'center', minHeight: 50, paddingLeft: 6 },
  calendar: { width: '100%', maxWidth: 460, maxHeight: '94%', paddingHorizontal: 20, paddingTop: 18, borderTopLeftRadius: 30, borderTopRightRadius: 30 },
  weekday: { flex: 1, textAlign: 'center', fontSize: 13, paddingVertical: 8 },
  day: { flex: 1, height: 46, alignItems: 'center', justifyContent: 'center' },
  dayMark: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
});
