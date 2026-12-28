import { Ref, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Animated, Easing, Image, Platform, ScrollView,
  StyleSheet, Text, TextInput, TextInputInstance, useWindowDimensions, View, type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useI18n } from '../../i18n/LanguageProvider';
import { LANGUAGES } from '../../i18n/languages';
import { Segmented } from '../../components/ui/Segmented';
import { Tap } from '../../components/ui/Tap';
import { useTheme } from '../../theme/ThemeProvider';
import { useAuth } from './AuthProvider';
import { KeyboardFrame } from '../../components/layout/KeyboardFrame';
import { useFormScroll } from '../../components/layout/useFormScroll';
import { useKeyboard } from '../../components/layout/useKeyboard';
import { useReducedMotion } from '../../components/layout/useReducedMotion';
import { SHIPCODE_INTRO } from '../../components/ui/brandAssets';
import { BrandLockup } from './BrandLockup';

export function LoginScreen({ locked: lockedMode, entrance, travel, logoRef, logoVisible }: {
  locked: boolean; entrance: Animated.Value; travel: number; logoRef: Ref<ViewInstance>; logoVisible: boolean;
}) {
  const auth = useAuth()!;
  const { ui, IOS, BRAND } = useTheme();
  const { t, tr, language, setLanguage } = useI18n();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  // Web reports a shorter window while the keyboard is open. The logo keeps its size.
  const keyboard = useKeyboard(), fullHeight = useRef(height);
  if (!keyboard.visible) fullHeight.current = height;
  const compact = fullHeight.current < 720;
  const submitButton = useRef<ViewInstance>(null);
  const form = useFormScroll(submitButton);
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [help, setHelp] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [hideServerError, setHideServerError] = useState(false);
  const [focused, setFocused] = useState<'login' | 'password' | null>(null);
  const passwordInput = useRef<TextInputInstance>(null);
  const locked = lockedMode;
  const success = auth.phase === 'signed_in';
  // The form rises with the landing logo over the same distance, so the product
  // name never crosses the text below it.
  const appear = (from: number, to: number) => entrance.interpolate({ inputRange: [from, to], outputRange: [0, 1], extrapolate: 'clamp' });
  const rise = [{ translateY: entrance.interpolate({ inputRange: [0, 1], outputRange: [Math.max(travel, 24), 0] }) }];
  useEffect(() => { if (success) { setPassword(''); setVisible(false); setSubmitted(false); } }, [success]);
  useEffect(() => { setHideServerError(false); if (auth.error) setSubmitted(false); }, [auth.error]);

  const loginInvalid = submitted && !login.trim();
  const passwordInvalid = submitted && !password;
  const error = loginInvalid ? t('Nhập email hoặc tên đăng nhập của bạn.')
    : passwordInvalid ? t('Nhập mật khẩu của bạn.') : !hideServerError ? tr(auth.error) : '';
  const submit = () => {
    setSubmitted(true); setHideServerError(false);
    if (login.trim() && password && !auth.busy) void auth.signIn(login, password);
  };
  const edit = () => { setSubmitted(false); setHideServerError(true); };

  const method = tr(auth.capability.label);
  const box = (active: boolean, invalid: boolean) => [s.inputBox, { backgroundColor: IOS.raised, borderColor: invalid ? IOS.red : active ? BRAND.orange : IOS.raised }];
  const field = [s.input, { color: IOS.label }];

  return (
    <KeyboardFrame testID="login-screen" style={[s.screen, { backgroundColor: IOS.bg }]}>
      <ScrollView {...form.scroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" showsVerticalScrollIndicator={false}
        contentContainerStyle={[s.scroll, { paddingTop: Math.max(insets.top, 16), paddingBottom: Math.max(insets.bottom + 12, 24), paddingHorizontal: width < 360 ? 16 : 20 }]}>
        <Animated.View style={[s.languages, { opacity: appear(.55, 1) }]}>
          <Segmented label={t('Ngôn ngữ ứng dụng')} value={language} onChange={setLanguage}
            options={LANGUAGES.map(item => [item.code, item.short] as const)} />
        </Animated.View>
        <View style={s.layout}>
          <View style={{ flex: 1 }} />
          <View accessible accessibilityRole="header" accessibilityLabel="SellerPilot" style={[s.hero, { marginTop: compact ? -8 : 0, opacity: logoVisible ? 1 : 0 }]}>
            <BrandLockup ref={logoRef} size={compact ? 132 : 184}>
              <Image source={SHIPCODE_INTRO} resizeMode="contain" fadeDuration={0} style={{ width: '100%', height: '100%' }} />
            </BrandLockup>
          </View>
          <Animated.Text style={[ui.caption, s.lead, width < 360 && { fontSize: 15 }, { opacity: appear(.3, .8), transform: rise }]}>{locked ? t('Mở khóa để tiếp tục công việc của bạn.') : t('Đăng nhập để tiếp tục công việc của bạn.')}</Animated.Text>
          <Animated.View testID="login-card" style={[ui.card, { borderRadius: 28, padding: width < 360 ? 16 : 20, opacity: appear(.35, .9), transform: rise }]}>
            {locked ? (
              <>
                <View style={{ alignSelf: 'center', paddingVertical: 14 }}><Ionicons name="scan-outline" size={40} color={BRAND.orangeInk} /></View>
                <Text style={[ui.loadingText, { marginBottom: 20 }]}>{t('Sử dụng {method} để mở khóa phiên của bạn trên thiết bị này.', { method })}</Text>
                {auth.error ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[ui.error, { marginBottom: 10 }]}>{tr(auth.error)}</Text> : null}
                <LoginSubmit label={t('Mở khóa bằng {method}', { method })} busy={auth.busy} success={success}
                  disabled={!auth.capability.available} onPress={() => void auth.unlock()} />
                <Tap accessibilityRole="button" disabled={auth.busy} onPress={auth.usePassword} style={s.secondaryAction}>
                  <Text style={ui.linkText}>{t('Dùng mật khẩu tài khoản')}</Text>
                </Tap>
              </>
            ) : (
              <>
                <View style={s.field}>
                  <Text style={ui.fieldLabel}>{t('Email hoặc tên đăng nhập')}</Text>
                  <View style={box(focused === 'login', loginInvalid)}>
                    <TextInput accessibilityLabel={t('Email hoặc tên đăng nhập')} value={login} editable={!auth.busy && !success}
                      onChangeText={value => { setLogin(value); edit(); }} onFocus={event => { form.field.onFocus(event); setFocused('login'); }} onBlur={() => { form.field.onBlur(); setFocused(null); }}
                      placeholder={t('Tên tài khoản của bạn')} placeholderTextColor={IOS.secondary}
                      autoComplete="username" textContentType="username" autoCapitalize="none" autoCorrect={false}
                      maxLength={180} returnKeyType="next" onSubmitEditing={() => passwordInput.current?.focus()} style={field} />
                  </View>
                </View>
                <View style={s.field}>
                  <Text style={ui.fieldLabel}>{t('Mật khẩu')}</Text>
                  <View style={box(focused === 'password', passwordInvalid)}>
                    <TextInput ref={passwordInput} accessibilityLabel={t('Mật khẩu')} value={password} editable={!auth.busy && !success}
                      onChangeText={value => { setPassword(value); edit(); }} onFocus={event => { form.field.onFocus(event); setFocused('password'); }} onBlur={() => { form.field.onBlur(); setFocused(null); }}
                      placeholder={t('Nhập mật khẩu')} placeholderTextColor={IOS.secondary}
                      autoComplete="current-password" textContentType="password" secureTextEntry={success || !visible}
                      autoCapitalize="none" autoCorrect={false} maxLength={256} returnKeyType="go" onSubmitEditing={submit} style={field} />
                    <Tap accessibilityRole="button" accessibilityLabel={visible ? t('Ẩn mật khẩu') : t('Hiện mật khẩu')}
                      onPress={() => setVisible(value => !value)} style={s.eye}>
                      <Ionicons name={visible ? 'eye-off-outline' : 'eye-outline'} size={21} color={IOS.secondary} />
                    </Tap>
                  </View>
                </View>
                {error ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={[ui.error, { marginBottom: 12 }]}>{error}</Text> : null}
                <View ref={submitButton} collapsable={false}><LoginSubmit label={t('Đăng nhập')} busy={auth.busy} success={success} onPress={submit} /></View>
                {auth.biometric && auth.capability.available && Platform.OS !== 'web' ? (
                  <Tap accessibilityRole="button" accessibilityLabel={t('Đăng nhập bằng {method}', { method })}
                    disabled={auth.busy} onPress={() => void auth.unlock()} style={s.secondaryAction}>
                    <Ionicons name="scan-outline" size={20} color={BRAND.orangeInk} /><Text style={ui.linkText}>{t('Sử dụng {method}', { method })}</Text>
                  </Tap>
                ) : null}
                <Tap accessibilityRole="button" accessibilityLabel={t('Trợ giúp đăng nhập')} accessibilityState={{ expanded: help }}
                  onPress={() => setHelp(value => !value)} style={[s.secondaryAction, { marginBottom: -8 }]}>
                  <Text style={ui.linkText}>{t('Quên mật khẩu?')}</Text>
                </Tap>
                {help ? <Text style={[ui.caption, { marginTop: 10 }]}>{t('Dùng tài khoản SellerPilot của shop nội bộ. Nếu quên mật khẩu, liên hệ người quản lý hệ thống để khôi phục. Đây chưa phải bước đăng nhập hoặc cấp quyền Shopee.')}</Text> : null}
              </>
            )}
          </Animated.View>
          <View style={{ flex: 1.4 }} />
        </View>
      </ScrollView>
    </KeyboardFrame>
  );
}

function LoginSubmit({ label, busy, success, disabled = false, onPress }: {
  label: string; busy: boolean; success: boolean; disabled?: boolean; onPress: () => void;
}) {
  const { ui, BRAND } = useTheme();
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    const animation = Animated.timing(progress, { toValue: busy || success ? 1 : 0,
      duration: reduced ? 0 : 180, easing: Easing.out(Easing.cubic), useNativeDriver: Platform.OS !== 'web', isInteraction: false });
    animation.start(); return () => animation.stop();
  }, [busy, success, reduced, progress]);
  const idle = progress.interpolate({ inputRange: [0, 1], outputRange: [1, 0] });
  return <Tap accessibilityRole="button" accessibilityLabel={label}
    accessibilityState={{ disabled: disabled || busy || success, busy }} disabled={disabled || busy || success}
    onPress={onPress} style={[s.submit, disabled && { opacity: .55 }]}>
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: 27, backgroundColor: BRAND.orange, opacity: idle }]} />
    <Animated.Text style={[ui.primaryText, { opacity: idle }]}>{label}</Animated.Text>
    {(busy || success) ? <Animated.View testID={success ? 'login-success' : 'login-progress'} pointerEvents="none" style={[s.progressCircle,
      { backgroundColor: BRAND.orange, opacity: progress, transform: [{ scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.86, 1] }) }] }]}>
      {success ? <Ionicons name="checkmark" color={BRAND.onOrange} size={26} /> : <ActivityIndicator color={BRAND.onOrange} />}
    </Animated.View> : null}
  </Tap>;
}

const s = StyleSheet.create({
  screen: { flex: 1 },
  scroll: { flexGrow: 1, alignItems: 'center' },
  layout: { flexGrow: 1, width: '100%', maxWidth: 440 },
  languages: { width: 162, alignSelf: 'flex-end' },
  hero: { alignItems: 'center' },
  lead: { fontSize: 16, lineHeight: 23, textAlign: 'center', marginTop: 6, marginBottom: 22 },
  field: { gap: 7, marginBottom: 16 },
  inputBox: { height: 54, borderRadius: 17, borderWidth: 1.5, flexDirection: 'row', alignItems: 'center' },
  input: { flex: 1, minWidth: 0, height: '100%', paddingVertical: 0, paddingHorizontal: 15, fontSize: 16,
    textAlignVertical: 'center', includeFontPadding: false,
    ...Platform.select({ web: { outlineStyle: 'none' } as object, default: {} }) },
  eye: { width: 48, height: '100%', alignItems: 'center', justifyContent: 'center' },
  submit: { minHeight: 54, marginTop: 4, paddingHorizontal: 20, paddingVertical: 14, alignItems: 'center', justifyContent: 'center' },
  progressCircle: { position: 'absolute', width: 54, height: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center' },
  secondaryAction: { minHeight: 44, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, marginTop: 8 },
});
