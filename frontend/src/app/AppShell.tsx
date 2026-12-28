import { StatusBar } from 'expo-status-bar';
import { memo, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Linking, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { STORE_URL } from '../api/client';
import { useManagement } from '../features/dashboard/useManagement';
import { initialTab } from './navigation';
import { TopBar } from '../components/layout/TopBar';
import { BottomNav, MainTab } from '../components/layout/BottomNav';
import { SideNav } from '../components/layout/SideNav';
import { KeyboardFrame } from '../components/layout/KeyboardFrame';
import { useKeyboard } from '../components/layout/useKeyboard';
import { useWideLayout } from '../components/layout/useLayout';
import type { AskQuestion } from '../features/assistant/question';
import { useI18n } from '../i18n/LanguageProvider';
import { DashboardScreen, ManagementRoute } from '../features/dashboard/DashboardScreen';
import { ManagementSheet } from '../features/dashboard/ManagementSheet';
import { AssistantChat, AssistantHandle } from '../features/assistant/AssistantChat';
import { LiveStage } from '../features/assistant/live/LiveStage';
import { useTheme } from '../theme/ThemeProvider';
import { inExtension, extensionCall } from '../integrations/extension';
import { ExtensionBar } from '../integrations/ExtensionBar';
import { useReducedMotion } from '../components/layout/useReducedMotion';

const PANEL_ROUTES: Partial<Record<MainTab, ManagementRoute>> = { products: { kind: 'products' }, orders: { kind: 'orders' }, shop: { kind: 'settings' } };
const DashboardTab = memo(DashboardScreen);
const AssistantTab = memo(AssistantChat);
const ManagementTab = memo(ManagementSheet);
const keepPanelOpen = () => {};

function Scene({ name, active, children }: { name: MainTab; active: boolean; children: ReactNode }) {
  const { ui } = useTheme();
  // Keep tab state and scroll position mounted. The dock selection owns tab
  // motion; do not fade/slide an entire chart or list under the glass as well.
  return <View testID={'tab-scene-' + name} pointerEvents={active ? 'auto' : 'none'} accessibilityElementsHidden={!active} importantForAccessibility={active ? 'auto' : 'no-hide-descendants'} aria-hidden={!active} style={[ui.scene, { zIndex: active ? 1 : 0, display: active ? 'flex' : 'none' }]}>{children}</View>;
}

export function AppShell({ darkMode, onDarkModeChange }: { darkMode: boolean; onDarkModeChange: (value: boolean) => void }) {
  const { ui } = useTheme();
  const { t } = useI18n();
  const wide = useWideLayout();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<MainTab>(() => initialTab() === 'assistant' ? 'assistant' : 'home');
  const [route, setRoute] = useState<ManagementRoute | null>(null);
  const { data, days, selectedDate, onDate, loading, refreshing, error, onDays, refresh, pullRefresh } = useManagement(tab === 'home');
  const [shopRevision, setShopRevision] = useState(0);
  const refreshShop = useCallback(() => {
    setShopRevision(value => value + 1);
    void refresh();
  }, [refresh]);
  const [toast, setToast] = useState('');
  const reduceMotion = useReducedMotion();
  const { visible: keyboardVisible } = useKeyboard();
  const chat = useRef<AssistantHandle>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showToast = useCallback((message: string) => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast(message); toastTimer.current = setTimeout(() => setToast(''), 3600);
  }, []);
  useEffect(() => () => { if (toastTimer.current) clearTimeout(toastTimer.current); }, []);
  const switchTab = useCallback((next: MainTab) => {
    if (next === tab) return;
    Keyboard.dismiss(); setTab(next);
    // useManagement owns the one background read when home becomes active.
  }, [tab]);
  const ask = useCallback<AskQuestion>((message, values) => { setRoute(null); setTab('assistant'); chat.current?.ask(message, values); }, []);
  const pullDashboard = useCallback(() => { void pullRefresh(); }, [pullRefresh]);
  const openStore = useCallback((path = '/seller') => {
    void (inExtension() ? extensionCall('open_store', {path}) : Linking.openURL(STORE_URL + path))
      .catch(() => showToast(t('Chưa mở được gian hàng. Kiểm tra kết nối với máy chạy shop.')));
  }, [showToast, t]);
  const openProfile = useCallback(() => { Keyboard.dismiss(); setRoute({ kind: 'settings' }); }, []);
  const newProduct = useCallback(() => ask('Đăng sản phẩm mới lên shop, giúp mình soạn tiêu đề và mô tả.'), [ask]);
  // Keep the avoiding view at screen origin. The safe area belongs INSIDE it;
  // otherwise frame.y already includes the top inset and an offset counts it twice.
  return <View style={ui.outer}><View style={[ui.app, wide && ui.appWide]}>
    <StatusBar style={darkMode ? 'light' : 'dark'} />
    {wide ? <SideNav tab={tab} onTab={switchTab} onProfile={openProfile} /> : null}
    <KeyboardFrame style={{ flex: 1 }}><View style={{ flex: 1, paddingTop: insets.top }}>
      <TopBar tab={tab} hasTasks={Boolean(data && Object.values(data.tasks).some(value => value > 0))} onProfile={openProfile}
        onTasks={() => { Keyboard.dismiss(); setRoute({ kind: 'tasks' }); }} onNewProduct={newProduct}
        onHistory={() => { Keyboard.dismiss(); chat.current?.openHistory(); }} onNewChat={() => { Keyboard.dismiss(); chat.current?.newConversation(); }} />
      {inExtension() ? <ExtensionBar /> : null}
      <View style={ui.host}>
        <Scene name="home" active={tab === 'home'}><DashboardTab data={data} loading={loading} refreshing={refreshing} onPullRefresh={pullDashboard} error={error} days={days} selectedDate={selectedDate} onDate={onDate} reduceMotion={reduceMotion} onDays={onDays} onRefresh={refreshShop} onOpen={setRoute} onAsk={ask} onStore={openStore} /></Scene>
        <Scene name="assistant" active={tab === 'assistant'}><AssistantTab ref={chat} active={tab === 'assistant'} keyboardVisible={keyboardVisible} reduceMotion={reduceMotion} onShopChanged={refreshShop} onToast={showToast} /></Scene>
        {(['products', 'orders', 'shop'] as const).map(key => <Scene key={key} name={key} active={tab === key}><ManagementTab revision={shopRevision} embedded active={tab === key} route={PANEL_ROUTES[key]!} onClose={keepPanelOpen} onOpen={setRoute} data={key === 'shop' ? data : null} onAsk={ask} onStore={openStore} connectionError={key === 'shop' ? error : ''} refreshing={key === 'shop' && loading} darkMode={darkMode} onDarkMode={onDarkModeChange} onRefresh={refreshShop} /></Scene>)}
      </View>
      {inExtension() ? null : <LiveStage reduceMotion={reduceMotion} />}
    </View></KeyboardFrame>
    {!keyboardVisible && !wide ? <BottomNav tab={tab} onTab={switchTab} reduceMotion={reduceMotion} /> : null}
    {route ? <ManagementSheet revision={shopRevision} route={route} onClose={() => setRoute(null)} onOpen={setRoute} data={data} onAsk={ask} onStore={openStore} connectionError={error} refreshing={loading} darkMode={darkMode} onDarkMode={onDarkModeChange} onRefresh={refreshShop} /> : null}
    {toast ? <View pointerEvents="none" accessibilityLiveRegion="polite" style={ui.toast}><Text style={ui.toastText}>{toast}</Text></View> : null}
  </View></View>;
}
