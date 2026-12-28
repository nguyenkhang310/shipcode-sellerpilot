import { Ionicons } from '@expo/vector-icons';
import type { ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Tap } from '../../components/ui/Tap';
import { KeyboardFrame } from '../../components/layout/KeyboardFrame';
import type { useFormScroll } from '../../components/layout/useFormScroll';
import { useKeyboard } from '../../components/layout/useKeyboard';
import { useWideLayout } from '../../components/layout/useLayout';
import { useTheme } from '../../theme/ThemeProvider';

/** Shared frame of the order and product editors: title, scrolling form, pinned actions. */
export function EditorSheet({ visible, title, subtitle, closeLabel, backdropLabel, busy, reduceMotion, onClose, form, scrollTestID, header, footer, children }: {
  visible: boolean; title: string; subtitle: string; closeLabel: string; backdropLabel: string; busy: boolean; reduceMotion: boolean;
  onClose: () => void; form: ReturnType<typeof useFormScroll>; scrollTestID?: string;
  header?: ReactNode; footer?: ReactNode; children: ReactNode;
}) {
  const { ui, IOS } = useTheme();
  const insets = useSafeAreaInsets();
  const wide = useWideLayout();
  // While typing, only the title, the form and its save action stay on screen.
  const typing = useKeyboard().visible;
  return <Modal visible={visible} transparent animationType={reduceMotion ? 'none' : wide ? 'fade' : 'slide'} onRequestClose={onClose}>
    <KeyboardFrame style={[ui.modalOverlay, wide && ui.dialogOverlay]}>
      <Pressable accessibilityRole="button" accessibilityLabel={backdropLabel} onPress={onClose} style={StyleSheet.absoluteFill} />
      <View accessibilityViewIsModal style={[ui.sheet, { minHeight: 0, maxHeight: typing ? '98%' : '94%', paddingBottom: typing ? 10 : Math.max(insets.bottom, 16) }, wide && ui.dialog]}>
        {wide ? null : <View style={ui.sheetHandle} />}
        <View style={ui.sheetHeader}>
          <View style={ui.grow}><Text accessibilityRole="header" style={ui.sheetTitle}>{title}</Text>{subtitle && !typing ? <Text style={ui.caption}>{subtitle}</Text> : null}</View>
          <Tap accessibilityRole="button" accessibilityLabel={closeLabel} disabled={busy} onPress={onClose} style={ui.sheetClose}><Ionicons name="close" size={21} color={IOS.label} /></Tap>
        </View>
        {typing ? null : header}
        <ScrollView {...form.scroll} testID={scrollTestID} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
          style={{ flexShrink: 1, minHeight: 0 }} contentContainerStyle={[ui.sheetScroll, { gap: 12 }]}>{children}</ScrollView>
        {footer ? <View style={ui.sheetFooter}>{footer}</View> : null}
      </View>
    </KeyboardFrame>
  </Modal>;
}
