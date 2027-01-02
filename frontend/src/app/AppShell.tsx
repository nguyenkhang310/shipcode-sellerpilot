import { StatusBar } from 'expo-status-bar';
import { memo, ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Linking, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { STORE_URL } from '../api/client';
import { useManagement } from '../features/dashboard/useManagement';
import { initialTab } from './navigation';
import { HEADER_HEIGHT, TopBar } from '../components/layout/TopBar';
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
import { PaperTheme, usePaperTheme, useTheme } from '../theme/ThemeProvider';
import { inExtension, extensionCall } from '../integrations/extension';
import { ExtensionBar } from '../integrations/ExtensionBar';
import { listenPortal, tellPortal } from '../integrations/demo';
import { useReducedMotion } from '../components/layout/useReducedMotion';
import type { ShopNotification } from '../api/types';
import { useLiveOpen } from '../features/assistant/live/liveOpen';
import { notificationText, openNotification, type NotificationKind } from '../features/notifications/content';
import { NotificationBanner } from '../features/notifications/NotificationBanner';
import { listenSystem, showSystem } from '../features/notifications/system';
import { systemAlerts } from '../features/notifications/systemAlerts';
import { useNotifications } from '../features/notifications/useNotifications';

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
  const i18n = useI18n(), { t, language } = i18n;
  const wide = useWideLayout();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<MainTab>(() => initialTab() === 'assistant' ? 'assistant' : 'home');
  const [route, setRoute] = useState<ManagementRoute | null>(null);
  const { data, days, selectedDate, onDate, loading, refreshing, error, onDays, refresh, pullRefresh } = useManagement(tab === 'home');
  const [shopRevision, setShopRevision] = useState(0);
  const [news, setNews] = useState<ShopNotification | null>(null);
  const live = useLiveOpen();
  const { items: notifications, unread, tasks: latestTasks, refresh: checkNotifications, markRead } = useNotifications(fresh => {
    setNews(fresh[0] ?? null);
    for (const item of fresh) { const { title, body } = notificationText(item, i18n); showSystem(item.kind, title, body); }
  });
  // The dashboard refreshes itself every few seconds; the other tabs rely on the notification check.
  const tasks = tab === 'home' ? data?.tasks ?? latestTasks : latestTasks ?? data?.tasks;
  const refreshShop = useCallback(() => {
    setShopRevision(value => value + 1);
    void refresh(); void checkNotifications();
  }, [refresh, checkNotifications]);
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
  const openNews = useCallback((kind: NotificationKind) => { Keyboard.dismiss(); setNews(null); openNotification(kind, setRoute, openStore); void markRead(); }, [openStore, markRead]);
  useEffect(() => { void systemAlerts.restore(language); }, [language]);
  useEffect(() => listenSystem(openNews, () => void checkNotifications()), [openNews, checkNotifications]);
  const newProduct = useCallback(() => ask('Đăng sản phẩm mới lên shop, giúp mình soạn tiêu đề và mô tả.'), [ask]);
  const portal = useRef<Parameters<typeof listenPortal>[0]>(() => {});
  portal.current = message => {
    if (message.sellerpilot === 'refresh') { refreshShop(); return; }
    setRoute(null);
    if (message.sellerpilot === 'tab') switchTab(message.tab);
    else if (message.sellerpilot === 'theme') onDarkModeChange(message.dark);
    else if (message.sellerpilot === 'language') i18n.setLanguage(message.language);
    else {
      switchTab('assistant');
      if (message.sellerpilot === 'ask') chat.current?.ask(message.text as Parameters<AskQuestion>[0]);
      else if (message.sellerpilot === 'photo') chat.current?.attachPhoto(message.uri, message.text);
      else chat.current?.startLive();
    }
  };
  useEffect(() => listenPortal(message => portal.current(message)), []);
  useEffect(() => tellPortal({ tab, dark: darkMode, live, language }), [tab, darkMode, live, language]);
  const chatting = tab === 'assistant';
  const page = usePaperTheme(chatting).IOS.bg;
  // On phones the conversation runs under a floating header, up to the top edge.
  const floating = chatting && !wide && !inExtension();
  // Keep the avoiding view at screen origin. The safe area belongs INSIDE it;
  // otherwise frame.y already includes the top inset and an offset counts it twice.
  return <View style={ui.outer}><View style={[ui.app, wide && ui.appWide]}>
    <StatusBar style={darkMode ? 'light' : 'dark'} />
    {wide ? <SideNav tab={tab} onTab={switchTab} onProfile={openProfile} /> : null}
    <KeyboardFrame style={{ flex: 1, backgroundColor: page }}><View style={{ flex: 1, paddingTop: floating ? 0 : insets.top }}>
      <PaperTheme on={chatting}><View pointerEvents="box-none" style={floating && { position: 'absolute', top: insets.top, left: 0, right: 0, zIndex: 10 }}><TopBar tab={tab} floating={floating} unread={unread} hasTasks={Object.values(tasks ?? {}).some(value => value > 0)} onProfile={openProfile}
        onTasks={() => { Keyboard.dismiss(); setNews(null); setRoute({ kind: 'tasks' }); void markRead(); }} onNewProduct={newProduct}
        onHistory={() => { Keyboard.dismiss(); chat.current?.openHistory(); }} onNewChat={() => { Keyboard.dismiss(); chat.current?.newConversation(); }} /></View></PaperTheme>
      {inExtension() ? <ExtensionBar /> : null}
      <View style={ui.host}>
        <Scene name="home" active={tab === 'home'}><DashboardTab data={data} loading={loading} refreshing={refreshing} onPullRefresh={pullDashboard} error={error} days={days} selectedDate={selectedDate} onDate={onDate} reduceMotion={reduceMotion} onDays={onDays} onRefresh={refreshShop} onOpen={setRoute} onAsk={ask} onStore={openStore} /></Scene>
        <PaperTheme><Scene name="assistant" active={chatting}><AssistantTab ref={chat} active={chatting} headerSpace={wide || inExtension() ? 0 : insets.top + HEADER_HEIGHT} keyboardVisible={keyboardVisible} reduceMotion={reduceMotion} pendingOrders={tasks?.pending_orders} lowStock={tasks?.low_stock_products} onShopChanged={refreshShop} onToast={showToast} /></Scene></PaperTheme>
        {(['products', 'orders', 'shop'] as const).map(key => <Scene key={key} name={key} active={tab === key}><ManagementTab revision={shopRevision} embedded active={tab === key} route={PANEL_ROUTES[key]!} onClose={keepPanelOpen} onOpen={setRoute} data={key === 'shop' ? data : null} onAsk={ask} onStore={openStore} connectionError={key === 'shop' ? error : ''} refreshing={key === 'shop' && loading} darkMode={darkMode} onDarkMode={onDarkModeChange} onRefresh={refreshShop} /></Scene>)}
      </View>
    </View></KeyboardFrame>
    {wide ? null : <BottomNav tab={tab} onTab={switchTab} hidden={keyboardVisible} reduceMotion={reduceMotion} />}
    {route ? <ManagementSheet revision={shopRevision} route={route} onClose={() => setRoute(null)} onOpen={setRoute} data={data} tasks={tasks} notifications={notifications} onAsk={ask} onStore={openStore} connectionError={error} refreshing={loading} darkMode={darkMode} onDarkMode={onDarkModeChange} onRefresh={refreshShop} /> : null}
    {news && !live ? <NotificationBanner item={news} reduceMotion={reduceMotion} onOpen={() => openNews(news.kind)} onClose={() => setNews(null)} /> : null}
    {toast ? <View pointerEvents="none" accessibilityLiveRegion="polite" style={ui.toast}><Text style={ui.toastText}>{toast}</Text></View> : null}
  </View></View>;
}
