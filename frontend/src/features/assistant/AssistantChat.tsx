import { ProtectedImage } from '../../components/ui/ProtectedImage';
import { useBottomInset, useWideLayout } from '../../components/layout/useLayout';
import { EdgeFade, HeaderFade } from '../../components/ui/EdgeFade';
import { Tap } from '../../components/ui/Tap';
import { useI18n } from '../../i18n/LanguageProvider';
import type { AppLanguage } from '../../i18n/languages';
import { translateText, type Message as MessageKey } from '../../i18n/translate';
import type { AskQuestion } from './question';
import { SystemIcon } from '../../components/ui/SystemIcon';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { forwardRef, useCallback, useEffect, useLayoutEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Animated, Keyboard, Platform, ScrollView, ScrollViewInstance, Share, Text, TextInput, TextInputInstance, useWindowDimensions, View } from 'react-native';
import { cancelChatRequest, createMessageId, isTerminalChatError, recoverChatRequest } from '../../api/chatRequests';
import { API_URL, ApiError } from '../../api/client';
import { inExtension, isShopeeExtension } from '../../integrations/extension';
import { decidePriceProposal, decideProductDraft, decideProductEdit, deleteConversation, pinConversation, getConversation, getConversations, sendSellerMessage, uploadProductImages } from '../../api/sellerPilot';
import { ChatData, ConversationSummary, PriceProposal, ProductDraft, ProductEditProposal } from '../../api/types';
import { ProductEditCard } from './ProductEditCard';
import { ProductDraftCard } from './ProductDraftCard';
import { PriceProposalCard } from './PriceProposalCard';
import { ChatWelcome, type WelcomeCounts } from './ChatWelcome';
import { BrandLogo } from '../../components/ui/BrandLogo';
import { useTheme } from '../../theme/ThemeProvider';
import { MessageText, SpokenText } from './MessageText';
import { ChatReportCard } from './ChatReportCard';
import { AssistantMark, TypingIndicator } from './TypingIndicator';
import { Message, assistantContent, assistantMessage, chatTimeline, latestProductCards, liveShopResults, restoreMessages, uploadedImageUris } from './chatMessages';
import { GlassSurface } from '../../components/ui/LiquidGlass';
import { HistoryRow } from './HistoryRow';
import { MessageEntrance } from './MessageEntrance';
import { ChatHistoryDrawer } from './ChatHistoryDrawer';
import { BatchOrders } from '../dashboard/BatchOrders';
import { OrderEditor } from '../dashboard/OrderEditor';
import { DailyPlanAction, OrderChatAction } from './OrderChatAction';
import { useAuth } from '../auth/AuthProvider';
import { LiveConversation, type LiveCaption, type LiveConversationHandle, type LiveShopResult } from './live/LiveConversation';
import { WaveIcon } from './live/WaveIcon';
import { useLivePreferences } from './live/preferences';
import { encodeProductImage, pickProductImages, type PendingImage } from './productImages';

export type AssistantHandle = { newConversation: () => void; openHistory: () => void; ask: AskQuestion;
  /** Put a photo in the message box, as if it had been picked. */ attachPhoto: (uri: string, text: string) => void; startLive: () => void };
type PendingChat = { id: string; conversationId: string; text: string; phase: 'uploading' | 'sending' | 'cancelling'; uploadId?: string;
  /** Sent again unchanged on a retry, even if the app's language changed meanwhile. */
  language?: AppLanguage; source?: string };
const MAX_PRODUCT_IMAGES = 6;
const PHOTO_REQUEST = 'Tạo bản nháp sản phẩm từ các ảnh này. Tự viết tiêu đề và mô tả, hỏi lại nếu chưa rõ sản phẩm.' satisfies MessageKey;
const INPUT_MIN_HEIGHT = 46;
const INPUT_MAX_HEIGHT = 128;
const INPUT_LINE_HEIGHT = 23;
const INPUT_VERTICAL_PADDING = 21;
const STORAGE_BASE = 'sellerpilot:conversation:' + (inExtension() ? location.origin + ':' + new URLSearchParams(location.search).get('scope') : API_URL);
const readableError = (e: unknown) => e instanceof ApiError
  ? e.code === 'active_product_draft' ? 'Máy chủ đang dùng luồng nhận ảnh cũ. Cần khởi động lại backend để nhận ảnh bổ sung; ảnh và lời nhắn của bạn vẫn được giữ.' : e.message
  : 'Chưa kết nối được SellerPilot. Kiểm tra Wi-Fi và máy đang chạy backend, rồi thử lại.';
const fallbackLabel = (reason: ChatData['fallback_reason']) => reason === 'invalid_response'
  ? 'Phản hồi AI chưa hợp lệ' : reason === 'provider_timeout' ? 'AI phản hồi quá lâu'
  : reason === 'provider_rate_limited' ? 'AI đang giới hạn lượt gọi'
  : reason === 'free_tier_restricted' ? 'OpenCode từ chối quyền miễn phí'
  : reason === 'free_model_unavailable' ? 'Model miễn phí chưa sẵn sàng'
  : reason === 'provider_rejected' ? 'Dịch vụ AI từ chối yêu cầu' : 'Chế độ cơ bản';

export const AssistantChat = forwardRef<AssistantHandle, { onShopChanged?: () => void; onToast?: (message: string) => void; keyboardVisible?: boolean; reduceMotion?: boolean; active?: boolean;
  /** Height of the floating header. Messages scroll beneath it. */
  headerSpace?: number;
} & Partial<WelcomeCounts>>(function AssistantChat({ onShopChanged, onToast, keyboardVisible = false, reduceMotion = false, active = true, headerSpace = 0, pendingOrders = 0, lowStock = 0 }, ref) {
  const { ui, IOS, BRAND, desktop, isDark } = useTheme();
  const { top: safeTop } = useSafeAreaInsets();
  const extensionPanel = inExtension();
  const auth = useAuth();
  const STORAGE = STORAGE_BASE + (auth?.user ? ':' + auth.user.shop.slug + ':' + auth.user.user.id : '');
  const { fontScale } = useWindowDimensions();
  const bottomInset = useBottomInset(), wide = useWideLayout();
  const { t, tr, language } = useI18n();
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [pendingImages, setPendingImages] = useState<PendingImage[]>([]);
  const [inputHeight, setInputHeight] = useState(INPUT_MIN_HEIGHT);
  const [typing, setTyping] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [selectingImages, setSelectingImages] = useState(false);
  const imageSelection = useRef(false);
  const [restoring, setRestoring] = useState(false);
  const [error, setError] = useState('');
  const [failedMessage, setFailedMessage] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [liveOpen, setLiveOpen] = useState(false);
  // At rest the box is one row, as wide as a message. In use it spreads out and gives the text the whole width.
  const composerOpen = !liveOpen && (typing || keyboardVisible || Boolean(draft) || pendingImages.length > 0);
  const [liveDraining, setLiveDraining] = useState(false);
  const [liveCaptions, setLiveCaptions] = useState<LiveCaption[]>([]);
  const livePreferences = useLivePreferences();
  const [liveResults, setLiveResults] = useState<LiveShopResult[]>([]);
  const live = useRef<LiveConversationHandle>(null);
  const liveGeneration = useRef(0);
  const liveProgress = useRef(new Animated.Value(0)).current;
  const composerOpacity = useMemo(() => liveProgress.interpolate({ inputRange: [0, .65, 1], outputRange: [1, 0, 0] }), [liveProgress]);
  const [orderId, setOrderId] = useState<number | null>(null);
  const [reviewingOrders, setReviewingOrders] = useState(false);
  const [history, setHistory] = useState<ConversationSummary[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [revealedHistoryId, setRevealedHistoryId] = useState<string | null>(null);
  const [historyBusy, setHistoryBusy] = useState<string | null>(null);
  const historyActionLock = useRef(false);
  const [decision, setDecision] = useState<number | null>(null);
  const [productDecision, setProductDecision] = useState<number | null>(null);
  const [decisionErrors, setDecisionErrors] = useState<Record<number, string>>({});
  const [productErrors, setProductErrors] = useState<Record<number, string>>({});
  const [editBusy, setEditBusy] = useState<number | null>(null);
  const [editErrors, setEditErrors] = useState<Record<number, string>>({});
  const [composerAreaHeight, setComposerAreaHeight] = useState(0);
  const scroll = useRef<ScrollViewInstance>(null), input = useRef<TextInputInstance>(null);
  const request = useRef<AbortController | null>(null), historyRequest = useRef<AbortController | null>(null);
  const generation = useRef(0), lock = useRef(false), decisionLock = useRef(false), nearBottom = useRef(true);
  const stopping = useRef(false);
  const dragging = useRef(false), userScrollUntil = useRef(0);
  const listHeight = useRef({ content: 0, visible: 0 }), keyboardMoved = useRef(0);
  const scrollFrame = useRef<number | null>(null);
  const immediateScroll = useRef(false);
  const reportAnchor = useRef<string | null>(null), threadTop = useRef(0);
  const readingReport = useRef(false);
  const seenLiveReports = useRef(new Set<string>());
  const holdReport = useCallback(() => {
    readingReport.current = true;
    reportAnchor.current = null;
    nearBottom.current = false;
  }, []);
  const pendingChat = useRef<PendingChat | null>(null);
  const draftHydrated = useRef(false);
  const conversationRef = useRef<string | null>(null);
  const [showLatest, setShowLatest] = useState(false);
  useEffect(() => { if (!active) setLiveOpen(false); }, [active]);
  const setMeasuredInputHeight = (measuredHeight: number) => {
    const nextHeight = Math.max(
      INPUT_MIN_HEIGHT,
      Math.min(INPUT_MAX_HEIGHT, Math.ceil(measuredHeight)),
    );
    setInputHeight(current => Math.abs(current - nextHeight) > 1 ? nextHeight : current);
  };
  const resizeComposerFromLines = (lineCount: number) => {
    setMeasuredInputHeight(Math.max(1, lineCount) * INPUT_LINE_HEIGHT * Math.max(1, fontScale) + INPUT_VERTICAL_PADDING);
  };
  const fitWebInput = useCallback(() => {
    const node = input.current as unknown as HTMLTextAreaElement | null;
    if (!node || typeof node.scrollHeight !== 'number') return;
    // Measure the actual textarea before paint. A hidden Text's delayed layout
    // event can otherwise leave the input expanded after the draft gets shorter.
    const {minHeight, maxHeight} = node.style;
    const scrollTop = node.scrollTop;
    // Zero avoids the textarea's default two-row intrinsic height on deletion.
    node.style.height = '0'; node.style.minHeight = '0'; node.style.maxHeight = 'none';
    const height = Math.max(INPUT_MIN_HEIGHT, Math.min(INPUT_MAX_HEIGHT, node.scrollHeight));
    node.style.height = height + 'px'; node.style.minHeight = minHeight; node.style.maxHeight = maxHeight;
    node.style.overflowY = height >= INPUT_MAX_HEIGHT ? 'auto' : 'hidden';
    node.scrollTop = node.selectionEnd === node.value.length ? node.scrollHeight : scrollTop;
    setMeasuredInputHeight(height);
  }, []);
  useLayoutEffect(() => { if (Platform.OS === 'web') fitWebInput(); }, [draft, fontScale, desktop, fitWebInput]);
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    // The text wraps anew when the window or the box changes width.
    const node = input.current as unknown as HTMLTextAreaElement;
    let width = node.clientWidth;
    const observer = new ResizeObserver(() => {
      if (node.clientWidth === width) return;
      width = node.clientWidth; fitWebInput();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [fitWebInput]);
  /** iOS measures the end of a list by its height on screen, which still changes while the keyboard moves. */
  const scrollToEnd = (animated: boolean) => Platform.OS === 'ios'
    ? scroll.current?.scrollTo({ y: Math.max(0, listHeight.current.content - listHeight.current.visible), animated })
    : scroll.current?.scrollToEnd({ animated });
  const followBottom = (animated = true) => {
    if (!nearBottom.current || reportAnchor.current) return;
    if (!animated) immediateScroll.current = true;
    if (scrollFrame.current !== null) return;
    scrollFrame.current = requestAnimationFrame(() => {
      scrollFrame.current = null;
      const smooth = !immediateScroll.current && !reduceMotion;
      immediateScroll.current = false;
      if (nearBottom.current && !reportAnchor.current) scrollToEnd(smooth);
    });
  };
  const goBottom = () => { reportAnchor.current = null; readingReport.current = false; userScrollUntil.current = 0; nearBottom.current = true; setShowLatest(false); followBottom(); };
  const remember = (id: string | null) => {
    if (id !== conversationRef.current) reportAnchor.current = null;
    conversationRef.current = id; setConversationId(id);
    void (id ? AsyncStorage.setItem(STORAGE, id) : AsyncStorage.removeItem(STORAGE)).catch(() => {});
  };
  async function clearPending(entry: PendingChat) {
    if (pendingChat.current?.id !== entry.id) return;
    await AsyncStorage.removeItem(STORAGE + ':pending');
    if (pendingChat.current?.id === entry.id) pendingChat.current = null;
  }
  function appendAnswer(data: ChatData) {
    setMessages(items => {
      if (items.some(item => item.response?.run_id === data.run_id)) return items;
      readingReport.current = false;
      if (data.report && nearBottom.current) reportAnchor.current = data.run_id + ':a';
      return [...items, assistantMessage(data)];
    });
    if (data.product_draft?.status === 'published') onShopChanged?.();
  }
  function focusReport(id: string, top: number, pendingLive: boolean) {
    if (pendingLive && !seenLiveReports.current.has(id)) {
      seenLiveReports.current.add(id);
      if (nearBottom.current && !readingReport.current) reportAnchor.current = id;
    }
    if (reportAnchor.current !== id) return;
    readingReport.current = true;
    nearBottom.current = false;
    requestAnimationFrame(() => {
      if (reportAnchor.current !== id) return;
      reportAnchor.current = null;
      scroll.current?.scrollTo({ y: Math.max(0, threadTop.current + top - (headerSpace && headerSpace + 8)), animated: !reduceMotion });
      setShowLatest(false);
    });
  }
  const stop = async (showResult = true): Promise<boolean> => {
    if (stopping.current) return false;
    generation.current += 1; request.current?.abort(); request.current = null;
    const entry = pendingChat.current;
    if (!entry) { lock.current = false; setBusy(false); setRestoring(false); return true; }
    stopping.current = true;
    lock.current = true; setBusy(true); setRestoring(false); setError('Đang dừng phản hồi…');
    entry.phase = 'cancelling';
    try {
      await AsyncStorage.setItem(STORAGE + ':pending', JSON.stringify(entry));
      let { data } = await cancelChatRequest(entry.id);
      if (entry.uploadId) {
        const upload = await cancelChatRequest(entry.uploadId);
        if (data.status !== 'completed' && upload.data.status === 'completed') data = upload.data;
      }
      if (data.status === 'completed' && data.response && showResult) appendAnswer(data.response.data);
      await clearPending(entry); setFailedMessage('');
      setError(data.status === 'completed' ? '' : 'Đã dừng phản hồi.');
      return true;
    } catch {
      setFailedMessage(entry.text);
      setError('Chưa xác nhận được việc dừng trên máy chủ. Bấm thử lại khi có kết nối.');
      return false;
    } finally { stopping.current = false; lock.current = false; setBusy(false); }
  };
  const newConversation = async () => {
    if (!await stop(false)) return;
    draftHydrated.current = true;
    reportAnchor.current = null;
    remember(null); setMessages([]); setLiveCaptions([]); setLiveResults([]); setDraft(''); setPendingImages([]); setError(''); setFailedMessage('');
    setHistoryOpen(false); setLiveOpen(false); setDecisionErrors({}); nearBottom.current = true;
    setProductErrors({});
    void AsyncStorage.removeItem(STORAGE + ':draft').catch(() => {});
  };
  async function loadConversation(id: string, atStart = false) {
    if (!await stop(false)) return;
    const version = generation.current;
    const controller = new AbortController(); request.current = controller; lock.current = true;
    setRestoring(true); setError(''); setHistoryError('');
    try {
      const { data } = await getConversation(id, controller.signal);
      if (generation.current !== version) return;
      setMessages(restoreMessages(data.turns));
      setLiveCaptions([]); setLiveResults([]);
      remember(data.id); setHistoryOpen(false); setFailedMessage(''); nearBottom.current = true;
    } catch (e) {
      if (controller.signal.aborted || version !== generation.current) return;
      if (e instanceof ApiError && [404, 410].includes(e.status) && conversationRef.current === id) {
        remember(null); setMessages([]); setFailedMessage('');
      }
      // The chat this device remembered is gone: start a new one, nobody asked for the old one.
      if (atStart && e instanceof ApiError && [404, 410].includes(e.status)) { remember(null); return; }
      setHistoryError(readableError(e)); setError('Chưa mở được hội thoại. Bạn có thể thử lại trong Lịch sử.');
    } finally {
      if (generation.current === version) { lock.current = false; setRestoring(false); }
    }
  }
  async function loadHistory() {
    historyRequest.current?.abort(); const controller = new AbortController(); historyRequest.current = controller;
    setHistoryLoading(true); setHistoryError('');
    try { const { data } = await getConversations(controller.signal); if (!controller.signal.aborted) setHistory(data.items); }
    catch (e) { if (!controller.signal.aborted) setHistoryError(readableError(e)); }
    finally { if (!controller.signal.aborted) setHistoryLoading(false); }
  }
  const openHistory = () => { setLiveOpen(false); setRevealedHistoryId(null); setHistoryOpen(true); void loadHistory(); };
  async function togglePin(item: ConversationSummary) {
    if (historyActionLock.current) return;
    historyActionLock.current = true; setHistoryBusy(item.id); setHistoryError('');
    try {
      await pinConversation(item.id, !item.is_pinned);
      setRevealedHistoryId(null);
      await loadHistory();
    } catch (error) { setHistoryError(readableError(error)); }
    finally { historyActionLock.current = false; setHistoryBusy(null); }
  }
  async function removeHistory(item: ConversationSummary) {
    if (historyActionLock.current) return;
    historyActionLock.current = true; setHistoryBusy(item.id); setHistoryError('');
    try {
      if (conversationRef.current === item.id && !await stop(false)) {
        setHistoryError('Chưa dừng được tin nhắn đang xử lý. Bạn thử lại nhé.'); return;
      }
      await deleteConversation(item.id);
      if (conversationRef.current === item.id) {
        remember(null); setMessages([]); setDraft(''); setPendingImages([]); setError('');
        setFailedMessage(''); setDecisionErrors({}); setProductErrors({}); nearBottom.current = true;
        await AsyncStorage.multiRemove([STORAGE + ':draft', STORAGE + ':pending']).catch(() => {});
      }
      setRevealedHistoryId(null);
      setHistory(items => items.filter(row => row.id !== item.id));
    } catch (error) { setHistoryError(readableError(error)); }
    finally { historyActionLock.current = false; setHistoryBusy(null); }
  }
  function confirmDelete(item: ConversationSummary) {
    if (Platform.OS === 'web') {
      if (window.confirm(t('Xóa cuộc trò chuyện này? Không thể khôi phục.'))) void removeHistory(item);
    } else Alert.alert(t('Xóa cuộc trò chuyện?'), t('Không thể khôi phục lịch sử này.'), [
      { text: t('Hủy'), style: 'cancel' }, { text: t('Xóa'), style: 'destructive', onPress: () => void removeHistory(item) },
    ]);
  }
  async function send(value = draft, retry = false, source?: string) {
    const text = value.trim();
    if (lock.current || decisionLock.current || imageSelection.current || liveOpen || liveDraining) return;
    if (retry && pendingChat.current?.phase === 'uploading') {
      const entry = pendingChat.current, version = generation.current;
      lock.current = true; setBusy(true);
      try {
        const recovered = await recoverChatRequest(entry.uploadId!);
        if (generation.current !== version) return;
        if (!recovered) {
          await cancelChatRequest(entry.uploadId!);
          await clearPending(entry);
          setFailedMessage(''); setError('Ảnh chưa tải xong. Bạn chọn hoặc gửi lại ảnh nhé.');
          return;
        }
        entry.phase = 'sending';
        await AsyncStorage.setItem(STORAGE + ':pending', JSON.stringify(entry));
        if (generation.current !== version) return;
        setPendingImages([]);
        setMessages(items => items.some(item => item.id === 'local:' + entry.id) ? items : [...items, {
          id: 'local:' + entry.id, role: 'user', text: entry.text,
          imageUris: uploadedImageUris(recovered.data),
        }]);
      } catch (e) {
        if (generation.current !== version) return;
        if (isTerminalChatError(e)) {
          await clearPending(entry);
          setFailedMessage(''); // Retained attachments can now be sent as a fresh upload.
          if (e.code === 'conversation_deleted') { remember(null); setMessages([]); }
        } else setFailedMessage(entry.text);
        setError(readableError(e)); return;
      } finally { if (generation.current === version) { lock.current = false; setBusy(false); } }
      return send(entry.text, true);
    }
    if (pendingChat.current && (!retry || pendingChat.current.text !== text)) {
      setError('Tin nhắn trước chưa rõ kết quả. Bấm Thử lại hoặc dừng yêu cầu trước khi gửi tiếp.');
      return;
    }
    if (!retry && pendingImages.length) {
      await sendProductImages(pendingImages, text);
      return;
    }
    if (!text) return;
    if (retry && pendingChat.current?.phase === 'cancelling') { await stop(); return; }
    lock.current = true; setBusy(true);
    draftHydrated.current = true;
    if (!retry) setDraft('');
    setError(''); setFailedMessage('');
    const version = generation.current, controller = new AbortController(); request.current = controller;
    const entry: PendingChat = pendingChat.current || {
      id: createMessageId(), conversationId: conversationRef.current || createMessageId(), text, phase: 'sending', language, source,
    };
    pendingChat.current = entry;
    const userId = 'local:' + entry.id;
    setMessages(items => items.some(item => item.id === userId) ||
      (retry && items.at(-2)?.text === text && items.at(-1)?.role === 'assistant')
      ? items : [...items, { id: userId, role: 'user', text }]);
    reportAnchor.current = null;
    userScrollUntil.current = 0; nearBottom.current = true; setShowLatest(false);
    try {
      // Persist identity before sending, including the first turn of a new chat.
      await AsyncStorage.multiSet([[STORAGE, entry.conversationId], [STORAGE + ':pending', JSON.stringify(entry)]]);
      if (generation.current !== version) return;
      remember(entry.conversationId);
      const { data } = await sendSellerMessage(text, controller.signal, entry.conversationId, entry.id, retry, entry);
      if (generation.current !== version) return;
      appendAnswer(data);
      await clearPending(entry);
    } catch (e) {
      if (version !== generation.current || controller.signal.aborted) return;
      if (e instanceof ApiError && e.code === 'conversation_deleted') {
        await clearPending(entry); remember(null); setMessages([]); setFailedMessage(''); setError(e.message); return;
      }
      if (isTerminalChatError(e)) {
        await clearPending(entry);
      }
      setFailedMessage(text); setError(readableError(e));
    } finally { if (version === generation.current) { lock.current = false; setBusy(false); request.current = null; } }
  }
  useImperativeHandle(ref, () => ({ newConversation, openHistory, ask: (message, values) => {
    const text = t(message, values);
    if (lock.current) { setDraft(text); onToast?.(t('Đã điền câu hỏi. Bạn có thể gửi khi phản hồi hiện tại hoàn tất.')); }
    else void send(text, false, translateText('vi', message, values));
  }, attachPhoto: (uri, text) => {
    if (lock.current) return;
    setPendingImages([{ uri, fileName: 'product.jpg', mimeType: 'image/jpeg' }]); setDraft(text);
  },
  startLive: () => live.current?.start() }));
  useEffect(() => {
    const version = generation.current;
    setRestoring(true);
    void AsyncStorage.multiGet([STORAGE, STORAGE + ':draft', STORAGE + ':pending']).then(async entries => {
      if (generation.current !== version || lock.current) return;
      draftHydrated.current = true;
      const savedDraft = entries[1]?.[1], savedId = entries[0]?.[1];
      if (savedDraft) setDraft(savedDraft);
      const raw = entries[2]?.[1];
      let pending: PendingChat | null = null;
      try {
        const value = raw ? JSON.parse(raw) as PendingChat : null;
        const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        if (value && uuid.test(value.id) && uuid.test(value.conversationId) && typeof value.text === 'string'
          && ['uploading', 'sending', 'cancelling'].includes(value.phase)
          && (value.phase !== 'uploading' || typeof value.uploadId === 'string' && uuid.test(value.uploadId))) pending = value;
      } catch { /* An invalid local record must never be submitted. */ }
      if (!pending) {
        setRestoring(false);
        if (savedId) await loadConversation(savedId, true);
        return;
      }
      pendingChat.current = pending;
      remember(pending.conversationId);
      try {
        const { data } = await getConversation(pending.conversationId);
        if (generation.current !== version) return;
        setMessages(restoreMessages(data.turns));
      } catch { /* A first turn may not have committed yet; join it below. */ }
      if (generation.current !== version) return;
      setRestoring(false);
      if (pending.phase === 'cancelling') await stop();
      else await send(pending.text, true);
    }).catch(() => { draftHydrated.current = true; setRestoring(false); setError('Chưa khôi phục được tin nhắn đang chờ. Bạn mở lại ứng dụng để thử lại.'); });
    return () => { generation.current++; request.current?.abort(); historyRequest.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!draftHydrated.current) return;
    const timer = setTimeout(() => { void AsyncStorage.setItem(STORAGE + ':draft', draft).catch(() => {}); }, 400);
    return () => clearTimeout(timer);
  }, [draft]);
  useEffect(() => { if (!draft) setInputHeight(INPUT_MIN_HEIGHT); }, [draft]);
  useEffect(() => {
    followBottom(false);
  }, [inputHeight, pendingImages.length]);
  useLayoutEffect(() => { keyboardMoved.current = Date.now(); }, [keyboardVisible]);
  useEffect(() => {
    // Content growth emits scroll events too. Only a real drag/wheel changes
    // following intent; otherwise a long answer incorrectly marks us "scrolled up".
    if (Platform.OS !== 'web') return;
    // The native contract returns a numeric handle; React Native Web returns
    // the DOM node. Narrow the web-only adapter instead of using legacy refs.
    const node = scroll.current?.getScrollableNode() as unknown as HTMLElement | undefined;
    const intent = () => {
      userScrollUntil.current = Date.now() + 1500;
      // A queued animation must yield immediately, before the throttled scroll
      // event arrives; otherwise it can undo the seller's wheel/touch movement.
      nearBottom.current = false;
      readingReport.current = false;
      reportAnchor.current = null;
    };
    node?.addEventListener('wheel', intent, { passive: true });
    node?.addEventListener('touchmove', intent, { passive: true });
    return () => {
      node?.removeEventListener('wheel', intent);
      node?.removeEventListener('touchmove', intent);
    };
  }, []);
  useEffect(() => {
    followBottom();
  }, [messages, busy, restoring]);
  useEffect(() => () => {
    reportAnchor.current = null;
    if (scrollFrame.current !== null) cancelAnimationFrame(scrollFrame.current);
  }, []);
  async function decide(proposal: PriceProposal, choice: 'confirm' | 'reject') {
    if (decisionLock.current || lock.current || restoring) return;
    const version = generation.current;
    decisionLock.current = true; setDecision(proposal.id); setDecisionErrors(errors => ({ ...errors, [proposal.id]: '' }));
    try {
      const { data } = await decidePriceProposal(proposal.id, choice);
      if (data.status === 'approved') onShopChanged?.();
      if (version !== generation.current) return;
      setMessages(items => items.map(item => item.response?.proposal?.id === data.id
        ? { ...item, response: { ...item.response, proposal: data } } : item));
      onToast?.(t(data.status === 'approved' ? 'Đã cập nhật giá trên shop.' : data.status === 'rejected' ? 'Đã bỏ qua đề xuất. Giá giữ nguyên.' : 'Giá đã thay đổi. Hãy tạo đề xuất mới.'));
    } catch (e) {
      onShopChanged?.(); // A lost reply may follow a successful server-side write.
      if (version !== generation.current) return;
      if (e instanceof ApiError && e.status === 409) setMessages(items => items.map(item => item.response?.proposal?.id === proposal.id
        ? { ...item, response: { ...item.response, proposal: { ...item.response.proposal, status: 'conflict' } } } : item));
      setDecisionErrors(errors => ({ ...errors, [proposal.id]: readableError(e) }));
    }
    finally { decisionLock.current = false; setDecision(null); }
  }
  async function decideEdit(proposal: ProductEditProposal, choice: 'confirm' | 'reject') {
    if (decisionLock.current || lock.current || restoring) return;
    const version = generation.current;
    decisionLock.current = true; setEditBusy(proposal.id);
    setEditErrors(errors => ({ ...errors, [proposal.id]: '' }));
    try {
      const { data } = await decideProductEdit(proposal.id, choice);
      if (data.status === 'approved') onShopChanged?.();
      if (version !== generation.current) return;
      setMessages(items => items.map(item => item.response?.product_edit_proposal?.id === data.id
        ? { ...item, response: { ...item.response, product_edit_proposal: data } } : item));
      if (data.status === 'approved') onToast?.(t(data.action === 'archive' ? 'Đã xóa sản phẩm khỏi gian hàng.' : 'Đã cập nhật sản phẩm trên shop.'));
    } catch (e) {
      onShopChanged?.();
      if (version !== generation.current) return;
      if (e instanceof ApiError && e.status === 409) setMessages(items => items.map(item => item.response?.product_edit_proposal?.id === proposal.id
        ? { ...item, response: { ...item.response, product_edit_proposal: { ...item.response.product_edit_proposal, status: 'conflict' } } } : item));
      setEditErrors(errors => ({ ...errors, [proposal.id]: readableError(e) }));
    } finally { decisionLock.current = false; setEditBusy(null); }
  }
  async function pickProductImage() {
    if (lock.current || decisionLock.current || imageSelection.current) return;
    const version = generation.current;
    setError('');
    const remaining = MAX_PRODUCT_IMAGES - pendingImages.length;
    if (remaining <= 0) {
      setError(t('Mỗi sản phẩm chọn tối đa {max} ảnh.', { max: MAX_PRODUCT_IMAGES }));
      return;
    }
    imageSelection.current = true; setSelectingImages(true);
    input.current?.blur();
    try {
      const normalizedImages = await pickProductImages(remaining);
      if (version !== generation.current || !normalizedImages.length) return;
      setPendingImages(current => [...current, ...normalizedImages].slice(0, MAX_PRODUCT_IMAGES));
    } catch {
      if (version === generation.current) setError('Chưa xử lý được ảnh. Bạn thử chọn lại giúp mình nhé.');
    } finally { imageSelection.current = false; setSelectingImages(false); }
  }
  async function sendProductImages(uploadAssets: PendingImage[], text: string) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setFailedMessage('');
    setError(''); setPendingImages([]); setDraft('');
    const version = generation.current, controller = new AbortController(); request.current = controller;
    const listingRequest = text || t(PHOTO_REQUEST);
    const entry: PendingChat = { id: createMessageId(), uploadId: createMessageId(),
      conversationId: conversationRef.current || createMessageId(), text: listingRequest, phase: 'uploading',
      language, source: text ? undefined : PHOTO_REQUEST };
    pendingChat.current = entry;
    const userId = 'local:' + entry.id;
    userScrollUntil.current = 0; nearBottom.current = true; setShowLatest(false);
    let uploaded: ChatData | null = null;
    let preparedAssets = uploadAssets;
    try {
      // Fast Refresh can preserve an attachment selected by an older app build.
      // Re-read attachments here so every image uses the reliable JSON route.
      if (preparedAssets.some(asset => !asset.base64)) {
        preparedAssets = await Promise.all(preparedAssets.map(encodeProductImage));
        if (generation.current !== version) return;
      }
      await AsyncStorage.multiSet([[STORAGE, entry.conversationId], [STORAGE + ':pending', JSON.stringify(entry)]]);
      if (generation.current !== version) return;
      remember(entry.conversationId);
      uploaded = (await uploadProductImages(preparedAssets, entry.conversationId, controller.signal, entry.uploadId)).data;
      if (generation.current !== version) return;
      remember(uploaded.conversation_id);
      setMessages(items => [...items, {
        id: userId,
        role: 'user',
        text: text || t('Đã gửi {count} ảnh sản phẩm', { count: preparedAssets.length }),
        imageUris: preparedAssets.map(asset => asset.uri),
      }]);
      entry.phase = 'sending';
      await AsyncStorage.setItem(STORAGE + ':pending', JSON.stringify(entry));
      if (generation.current !== version) return;
      const response = (await sendSellerMessage(listingRequest, controller.signal, entry.conversationId, entry.id, false, entry)).data;
      if (generation.current !== version) return;
      appendAnswer(response);
      await clearPending(entry);
    } catch (e) {
      if (version !== generation.current || controller.signal.aborted) return;
      const terminal = isTerminalChatError(e);
      if (terminal) await clearPending(entry);
      if (terminal && e.code === 'conversation_deleted') { remember(null); setMessages([]); }
      if (uploaded) {
        setMessages(items => [...items, assistantMessage(uploaded!)]);
        setFailedMessage(entry.text);
      } else {
        setPendingImages(preparedAssets);
        setDraft(text); setFailedMessage(terminal ? '' : entry.text);
      }
      setError(readableError(e));
    } finally {
      if (version === generation.current) { lock.current = false; setBusy(false); request.current = null; }
    }
  }
  async function decideDraft(productDraft: ProductDraft, choice: 'publish' | 'cancel') {
    if (decisionLock.current || lock.current || restoring) return;
    const version = generation.current, decidedConversation = conversationRef.current;
    decisionLock.current = true; setProductDecision(productDraft.id);
    setProductErrors(errors => ({ ...errors, [productDraft.id]: '' }));
    try {
      const { data } = await decideProductDraft(productDraft.id, choice);
      if (data.status === 'published') onShopChanged?.();
      if (version !== generation.current || conversationRef.current !== decidedConversation) return;
      setMessages(items => {
        const index = items.findLastIndex(item => item.response?.product_draft?.id === data.id);
        return items.map((item, itemIndex) => itemIndex === index && item.response
          ? { ...item, response: { ...item.response, product_draft: data } } : item);
      });
      const targetConvoId = conversationRef.current || conversationId;
      if (targetConvoId) {
        try {
          const convo = await getConversation(targetConvoId);
          if (version === generation.current && conversationRef.current === decidedConversation && convo?.data?.turns?.length) setMessages(restoreMessages(convo.data.turns));
        } catch { /* ignore */ }
      }
      if (version !== generation.current || conversationRef.current !== decidedConversation) return;
      onToast?.(t(data.status === 'filled' ? 'Đã điền form. Kiểm tra các mục trên trang người bán trước khi lưu.' : data.status === 'published' ? 'Đã đăng sản phẩm lên gian hàng.' : 'Đã hủy bản nháp sản phẩm.'));
    } catch (e) {
      onShopChanged?.();
      if (version !== generation.current || conversationRef.current !== decidedConversation) return;
      setProductErrors(errors => ({ ...errors, [productDraft.id]: readableError(e) }));
    } finally {
      decisionLock.current = false; setProductDecision(null);
    }
  }
  async function share(text: string) {
    try {
      if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
        await navigator.clipboard.writeText(text); onToast?.(t('Đã sao chép câu trả lời.'));
      } else await Share.share({ message: text });
    } catch { onToast?.(t('Chưa thể chia sẻ. Bạn có thể nhấn giữ để chọn văn bản.')); }
  }
  const last = messages[messages.length - 1];
  const decisionPending = decision !== null || productDecision !== null || editBusy !== null;
  const actionsDisabled = busy || restoring || decisionPending || selectingImages || liveOpen || liveDraining;
  const liveAvailable = Boolean(active && auth?.user && !inExtension() && livePreferences?.ready);
  const showLiveButton = liveAvailable && !draft.trim() && !pendingImages.length && !busy;
  const threadMessages = useMemo(() => chatTimeline(messages, liveCaptions, liveResults), [messages, liveCaptions, liveResults]);
  const hasThread = threadMessages.length > 0;
  const browserMode = isShopeeExtension();
  const showOrderFromChat = (id: number) => {
    if (liveOpen) live.current?.openOrder(id);
    else { input.current?.blur(); setOrderId(id); }
  };
  const productCardMessageIds = useMemo(() => latestProductCards(messages), [messages]);
  const latestEditCards = useMemo(() => new Map(messages.flatMap(message => {
    const proposal = message.response?.product_edit_proposal;
    return proposal ? [[proposal.id, message.id] as const] : [];
  })), [messages]);

  // The messages are rebuilt only when they change, so opening the keyboard or typing
  // never waits for a long conversation. Their buttons still run with the latest state.
  const actions = { focusReport, share, decide, decideEdit, decideDraft, showOrderFromChat };
  const latest = useRef(actions);
  useLayoutEffect(() => { latest.current = actions; });
  const thread = useMemo(() => threadMessages.map(message => {
    if (message.role === 'user') {
      const images = message.imageUris ?? [];
      return <MessageEntrance key={message.id} style={ui.userMessageRow}
        animate={!message.livePending && message.id === last?.id} reduceMotion={reduceMotion}>
        <View testID="user-message" style={[ui.userBubble, images.length > 0 && ui.userBubbleMedia]}>
          {images.length === 1 ? <ProtectedImage testID="user-image-single" source={{ uri: images[0] }}
            style={ui.userImageSingle} resizeMode="cover" /> : images.length > 1 ?
            <ScrollView testID="user-image-gallery" horizontal style={ui.userImageScroller}
              showsHorizontalScrollIndicator={false} contentContainerStyle={ui.userImageRow}>
              {images.map((uri, index) => <ProtectedImage key={uri + index} source={{ uri }}
                style={ui.userImageMultiple} resizeMode="cover" />)}
            </ScrollView> : null}
          <Text selectable style={[ui.userText, images.length > 0 && ui.userTextWithMedia]}>{images.length ? tr(message.text) : message.text}</Text>
        </View>
      </MessageEntrance>;
    }
    const { text, originalText, expected, details, reports, results } = assistantContent(message);
    const showReports = !browserMode && reports.length > 0;
    const editProposal = message.response?.product_edit_proposal, priceProposal = message.response?.proposal;
    const orderIds = [...new Set(results.flatMap(result => result.order_id ? [result.order_id] : []))];
    const answer = browserMode ? originalText : text;
    // Written by the server once the photos are saved, in Vietnamese.
    const copy = message.response?.tool === 'create_product_draft' ? tr(answer) : answer;
    const body = [expected ? '' : copy, ...details].filter(Boolean).join('\n\n');
    return <MessageEntrance key={message.id} style={ui.assistantMessageRow}
      animate={!message.livePending && !message.response?.facts?.voice && message.id === last?.id} reduceMotion={reduceMotion}
      onLayout={showReports ? event => latest.current.focusReport(message.id, event.nativeEvent.layout.y, Boolean(message.livePending)) : undefined}>
    <View style={ui.assistantContent}>
      {desktop ? <View style={ui.assistantHead}><BrandLogo size={22} /><Text style={ui.assistantName}>SellerPilot</Text></View> : null}
      {expected || body || showReports ? <View testID={showReports ? 'assistant-report-group' : undefined} style={ui.assistantBubble}>
        {expected ? <SpokenText text={copy} expected={expected} /> : null}
        {body ? <View testID={showReports ? 'assistant-report-copy' : undefined}><MessageText text={body} /></View> : null}
        {showReports && reports.map(({ key, report }) => <ChatReportCard key={key} report={report} onInteract={holdReport} />)}
      </View> : null}
    {editProposal && latestEditCards.get(editProposal.id) === message.id
      ? <ProductEditCard proposal={editProposal} busy={actionsDisabled} error={editErrors[editProposal.id]} onDecide={choice => void latest.current.decideEdit(editProposal, choice)} /> : null}
    {!browserMode && (orderIds.length ? orderIds.map(id => <OrderChatAction key={id} action={{ id }} onOpen={id => latest.current.showOrderFromChat(id)} />)
      : <OrderChatAction action={message.response?.facts?.order_action} onOpen={id => latest.current.showOrderFromChat(id)} />)}
    {browserMode ? null : <DailyPlanAction facts={message.response?.facts} onOpen={() => setReviewingOrders(true)} />}
    {priceProposal ? <PriceProposalCard proposal={priceProposal} busy={actionsDisabled} saving={decision === priceProposal.id}
      error={decisionErrors[priceProposal.id]} onDecide={choice => void latest.current.decide(priceProposal, choice)} /> : null}
    {productCardMessageIds.has(message.id) && message.response?.product_draft ? <ProductDraftCard draft={message.response.product_draft} busy={actionsDisabled} saving={productDecision === message.response.product_draft.id} error={productErrors[message.response.product_draft.id]} browser={isShopeeExtension()} onDecide={choice => void latest.current.decideDraft(message.response!.product_draft!, choice)} /> : null}
    {!message.livePending && (originalText || message.response?.mode === 'fallback') ? <View style={ui.messageActions}>
      {originalText ? <Tap accessibilityRole="button" accessibilityLabel={Platform.OS === 'web' ? t('Sao chép câu trả lời') : t('Chia sẻ câu trả lời')} onPress={() => void latest.current.share(originalText)} style={ui.messageAction}><SystemIcon name={Platform.OS === 'web' ? 'copy-outline' : 'share-outline'} size={17} color={IOS.secondary} /></Tap> : null}
      {message.response?.mode === 'fallback' ? <Text style={ui.sourceText}>{t(fallbackLabel(message.response.fallback_reason))}</Text> : null}
    </View> : null}
    </View></MessageEntrance>;
  }), [threadMessages, last?.id, productCardMessageIds, latestEditCards, actionsDisabled, decision, productDecision,
  decisionErrors, productErrors, editErrors, browserMode, desktop, reduceMotion, holdReport, ui, IOS, t, tr]);

  const canSend = Boolean(draft.trim() || pendingImages.length);
  const addPhoto = <Tap accessibilityRole="button" accessibilityLabel={t('Mở thư viện ảnh')} disabled={actionsDisabled}
    onPress={() => void pickProductImage()} style={ui.composerPlus}>
    <View style={[ui.composerCircle, { backgroundColor: desktop ? IOS.raised : IOS.fill }]}><SystemIcon name="add" size={desktop ? 25 : 22} color={IOS.label} /></View>
  </Tap>;
  const sendButton = showLiveButton ? <Tap accessibilityRole="button" accessibilityLabel={t('Trò chuyện Live')} disabled={actionsDisabled || Boolean(pendingChat.current)} onPress={() => { input.current?.blur(); live.current?.start(); }} style={ui.send}>
    <View style={[ui.composerCircle, { backgroundColor: IOS.label }]}><WaveIcon size={20} color={IOS.bg} /></View>
  </Tap> :
    <Tap accessibilityRole="button" accessibilityLabel={busy ? t('Dừng chờ phản hồi') : t('Gửi tin nhắn')} disabled={!busy && (!canSend || restoring || decisionPending || selectingImages || liveDraining)} onPress={() => { if (busy) { void stop(); } else void send(); }} style={ui.send}>
      <View style={[ui.composerCircle, { backgroundColor: busy || canSend && !restoring && !liveDraining ? BRAND.orange : IOS.fill }]}><SystemIcon name={busy ? 'stop' : 'arrow-up'} size={busy ? 16 : 21} color={busy || canSend ? BRAND.onOrange : IOS.tertiary} /></View>
    </Tap>;

  return <View style={ui.chat}>
    {headerSpace ? <HeaderFade height={headerSpace + 12} solid={safeTop + 6} />
      : hasThread && !liveOpen ? <View style={{ height: 0, zIndex: 1 }}><EdgeFade edge="bottom" size={16} /></View> : null}
    <ScrollView ref={scroll} testID="chat-scroll" style={{ flex: 1 }} automaticallyAdjustKeyboardInsets={false} contentInsetAdjustmentBehavior="never" showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive"
      contentContainerStyle={[ui.chatScroll, ui.chatColumn, !hasThread && ui.chatEmpty, headerSpace > 0 && { paddingTop: hasThread ? headerSpace + 14 : headerSpace }]}
      onLayout={event => {
        listHeight.current.visible = event.nativeEvent.layout.height;
        // The conversation rises with the keyboard; other changes put it in place at once.
        if (hasThread) followBottom(Platform.OS === 'ios' && Date.now() - keyboardMoved.current < 500);
      }}
      onScrollBeginDrag={() => {
        dragging.current = true;
        nearBottom.current = false;
        reportAnchor.current = null;
      }}
      onScrollEndDrag={() => { dragging.current = false; userScrollUntil.current = Date.now() + 1500; }}
      onMomentumScrollEnd={() => { dragging.current = false; userScrollUntil.current = 0; }}
      onScroll={event => {
        const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
        // Only a scroll the seller started counts. Photos that load late move the page too.
        if (!dragging.current && Date.now() > userScrollUntil.current) return;
        readingReport.current = false;
        nearBottom.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 100;
        setShowLatest(!nearBottom.current);
      }} scrollEventThrottle={32}
      onContentSizeChange={(_width, height) => {
        listHeight.current.content = height;
        if (!hasThread) scroll.current?.scrollTo({ y: 0, animated: false });
        else if (nearBottom.current) followBottom(!liveOpen && !dragging.current);
        else if (!readingReport.current) setShowLatest(true);
      }}>
      {!hasThread && liveOpen ? <Animated.View style={[ui.welcome, { alignItems: 'center',
        opacity: liveProgress.interpolate({ inputRange: [0, .25, 1], outputRange: [0, 0, 1] }),
        transform: [{ scale: liveProgress.interpolate({ inputRange: [0, 1], outputRange: [.84, 1] }) }],
      }]}>
        <Text accessibilityRole="header" style={ui.sectionTitle}>SellerPilot Live</Text>
        <Text style={[ui.caption, { fontSize: 15, lineHeight: 22, textAlign: 'center', maxWidth: 300 }]}>{t('Cứ nói như đang trò chuyện. Ví dụ: “Hôm nay shop bán được bao nhiêu?”')}</Text>
        <Text style={[ui.caption, { textAlign: 'center', maxWidth: 300, marginTop: 6 }]}>{t('Tiếng Việt, English, 普通话 hay 廣東話 đều được.')}</Text>
      </Animated.View> : null}
      {!hasThread && !restoring && !liveOpen ? <ChatWelcome pendingOrders={pendingOrders} lowStock={lowStock} disabled={actionsDisabled} reduceMotion={reduceMotion}
        quiet={composerOpen && !(wide && typing && !draft && !pendingImages.length)}
        onAsk={message => void send(t(message), false, message)} onPhoto={() => void pickProductImage()} /> : null}
      {restoring ? <View style={ui.thinking}><ActivityIndicator color={BRAND.orangeInk} /><Text style={ui.thinkingText}>{t('Đang mở hội thoại…')}</Text></View> : <View style={ui.thread} onLayout={event => { threadTop.current = event.nativeEvent.layout.y; }}>
        {thread}
      </View>}
      {busy ? <TypingIndicator active={active} /> : !desktop && !restoring && last?.role === 'assistant' ? <View testID="assistant-mark" style={ui.assistantMark}><AssistantMark /></View> : null}
      {error ? <View accessibilityLiveRegion="polite" style={ui.errorCard}><Text style={ui.error}>{tr(error)}</Text>
        {failedMessage || pendingChat.current && !busy ? <View style={[ui.row, { flexWrap: 'wrap', gap: 8 }]}>
          {failedMessage ? <Tap accessibilityRole="button" accessibilityLabel={t('Thử lại')} disabled={busy} onPress={() => void send(failedMessage, true)} style={ui.secondaryButton}><SystemIcon name="refresh" color={IOS.label} size={17} /><Text style={ui.secondaryText}>{t('Thử lại')}</Text></Tap> : null}
          {pendingChat.current && !busy ? <Tap accessibilityRole="button" accessibilityLabel={t('Dừng yêu cầu')} onPress={() => void stop()} style={ui.secondaryButton}><Text style={ui.secondaryText}>{t('Dừng yêu cầu')}</Text></Tap> : null}
        </View> : null}
      </View> : null}
      {!liveOpen && !busy && !restoring && !keyboardVisible && last?.response?.suggestions?.length ? <ScrollView testID="chat-follow-ups" horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
        style={{ flexGrow: 0, height: Math.ceil(48 * fontScale + 12), maxHeight: Math.ceil(48 * fontScale + 12), marginTop: 14, marginHorizontal: desktop ? -14 : -18 }}
        contentContainerStyle={{ gap: 8, paddingHorizontal: desktop ? 14 : 18, alignItems: 'center' }}>
        {last.response.suggestions.slice(0, 3).map(suggestion => <Tap key={suggestion} accessibilityRole="button" onPress={() => void send(tr(suggestion), false, suggestion)} style={[ui.followUp, { maxWidth: 280 }]}>
          <Text numberOfLines={2} style={[ui.followUpText, { flexShrink: 1 }]}>{tr(suggestion)}</Text>
        </Tap>)}
      </ScrollView> : null}
    </ScrollView>
    {showLatest && hasThread ? <View pointerEvents="box-none" style={{ position: 'absolute', left: 0, right: 0, bottom: composerAreaHeight + 10, alignItems: 'center' }}>
      <Tap accessibilityRole="button" accessibilityLabel={t('Cuộn đến tin nhắn mới nhất')} onPress={goBottom} style={[ui.circleButton, ui.float]}><GlassSurface dark={isDark} radius={22} color={IOS.card} /><SystemIcon name="arrow-down" size={20} color={IOS.label} /></Tap>
    </View> : null}
    <View testID="chat-composer" onLayout={event => { const height = Math.ceil(event.nativeEvent.layout.height); setComposerAreaHeight(current => Math.abs(current - height) > 1 ? height : current); }} style={[ui.composerArea, composerOpen && ui.composerAreaOpen, ui.composerGlide, { paddingBottom: desktop || extensionPanel || keyboardVisible ? 8 : bottomInset, flexShrink: 0 }]}>
      {hasThread ? <EdgeFade edge="top" /> : null}
      <View style={ui.chatColumn}>
      <Animated.View pointerEvents={liveOpen ? 'none' : 'auto'} accessibilityElementsHidden={liveOpen} aria-hidden={liveOpen}
        importantForAccessibility={liveOpen ? 'no-hide-descendants' : 'auto'}
        style={liveOpen ? { position: 'absolute', bottom: 0, left: 0, right: 0, opacity: composerOpacity } : undefined}>
      {pendingImages.length ? <ScrollView testID="attachment-strip" horizontal style={ui.attachmentScroller} showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={ui.attachmentRow}>
        {pendingImages.map((pendingImage, index) => <View key={pendingImage.uri + index} style={ui.attachmentPreview}><ProtectedImage source={{ uri: pendingImage.uri }} style={ui.attachmentImage} resizeMode="cover" /><Tap accessibilityRole="button" accessibilityLabel={t('Bỏ ảnh số {index}', { index: index + 1 })} hitSlop={10} onPress={() => setPendingImages(items => items.filter((_item, itemIndex) => itemIndex !== index))} style={ui.attachmentRemove}><SystemIcon name="close" size={15} color="#FFF" /></Tap></View>)}
        {pendingImages.length < MAX_PRODUCT_IMAGES ? <Tap accessibilityRole="button" accessibilityLabel={t('Thêm ảnh sản phẩm')} onPress={() => void pickProductImage()} style={ui.attachmentAdd}><SystemIcon name="add" size={24} color={IOS.label} /><Text style={ui.attachmentCount}>{pendingImages.length}/{MAX_PRODUCT_IMAGES}</Text></Tap> : null}
      </ScrollView> : null}
      <View style={ui.composer}>
        {addPhoto}
        <View style={[ui.composerInputFrame, composerOpen && ui.composerInputOpen]}><TextInput ref={input} accessibilityLabel={t('Nhắn cho SellerPilot')} placeholder={pendingImages.length ? t('Thêm yêu cầu…') : t('Hỏi SellerPilot…')} placeholderTextColor={IOS.secondary} selectionColor={IOS.label} keyboardAppearance={isDark ? 'dark' : 'light'} value={draft} onChangeText={value => { setDraft(value); if (!value) setInputHeight(INPUT_MIN_HEIGHT); }} multiline maxLength={4000} scrollEnabled={inputHeight >= INPUT_MAX_HEIGHT - 1} returnKeyType="default" blurOnSubmit={false}
          onKeyPress={(extensionPanel || wide) && Platform.OS === 'web' ? event => {
            const key = event.nativeEvent as typeof event.nativeEvent & KeyboardEvent;
            if (key.key !== 'Enter' || key.shiftKey || key.isComposing || key.keyCode === 229) return;
            event.preventDefault();
            if (!key.repeat && !actionsDisabled && (draft.trim() || pendingImages.length)) void send();
          } : undefined}
          onFocus={() => {
            if (Platform.OS === 'web') setTyping(true);
            // The keyboard event opens the box on phones, in one movement. A hardware keyboard sends none.
            else setTimeout(() => { if (input.current?.isFocused() && !Keyboard.isVisible()) setTyping(true); }, 350);
          }} onBlur={() => setTyping(false)} style={[ui.composerInput, { height: inputHeight }]} editable={!restoring} />
          {Platform.OS !== 'web' ? <Text pointerEvents="none" accessible={false} aria-hidden onTextLayout={event => resizeComposerFromLines(event.nativeEvent.lines.length)} style={ui.composerMeasure}>{draft + '\u200B'}</Text> : null}</View>
        {sendButton}
      </View>
      </Animated.View>
      {liveAvailable && livePreferences ? <LiveConversation ref={live} visible={liveOpen} conversationId={conversationId} progress={liveProgress}
        preferences={livePreferences.value} reduceMotion={reduceMotion}
        onCaptions={setLiveCaptions} onResult={result => setLiveResults(items => {
          if (!result) return [];
          const index = result.id ? items.findIndex(item => item.id === result.id) : -1;
          return index < 0 ? [...items, result] : items.map((item, i) => i === index ? result : item);
        })} onShopChanged={onShopChanged}
        onSaved={turn => {
          if (generation.current !== liveGeneration.current) return;
          if (turn.response.conversation_id && conversationRef.current !== turn.response.conversation_id) remember(turn.response.conversation_id);
          setMessages(items => items.some(item => item.response?.run_id === turn.response.run_id) ? items : [...items, ...restoreMessages([turn])]);
          const id = turn.response.facts.live_turn_id;
          if (typeof id === 'string') setLiveCaptions(items => items.filter(item => item.turnId !== id));
          const ids = new Set(liveShopResults(turn.response).map(result => result.id).filter(Boolean));
          setLiveResults(items => items.filter(result => !(id && result.turn_id === id) && !ids.has(result.id)));
        }}
        onOpen={() => { liveGeneration.current = generation.current; seenLiveReports.current.clear(); setLiveOpen(true); goBottom(); }}
        onExit={orderId => {
          setLiveOpen(false);
          if (orderId) setOrderId(orderId);
        }}
        onDrain={(draining, recoverId) => {
          setLiveDraining(draining);
          if (!recoverId) return;
          const version = liveGeneration.current;
          void getConversation(recoverId).then(({data}) => {
            if (generation.current !== version || lock.current || (conversationRef.current && conversationRef.current !== data.id)) return;
            remember(data.id);
            setMessages(restoreMessages(data.turns)); setLiveCaptions([]); setLiveResults([]);
          }).catch(() => {});
        }} /> : null}
      </View>
    </View>
    <ChatHistoryDrawer visible={historyOpen} onClose={() => setHistoryOpen(false)} reduceMotion={reduceMotion}>
      <View style={ui.sheetHeader}><Text accessibilityRole="header" style={ui.sheetTitle}>{t('Lịch sử')}</Text><Tap accessibilityRole="button" accessibilityLabel={t('Đóng lịch sử trò chuyện')} onPress={() => setHistoryOpen(false)} style={ui.sheetClose}><SystemIcon name="close" color={IOS.label} size={20} /></Tap></View>
      <ScrollView contentContainerStyle={ui.sheetScroll} keyboardShouldPersistTaps="handled">
      <Tap accessibilityRole="button" accessibilityLabel={t('Cuộc trò chuyện mới')} onPress={newConversation} style={[ui.primaryButton, { marginBottom: 14 }]}><SystemIcon name="add" color={BRAND.onOrange} size={20} /><Text style={ui.primaryText}>{t('Cuộc trò chuyện mới')}</Text></Tap>
      {historyLoading ? <ActivityIndicator color={BRAND.orangeInk} style={{ marginVertical: 12 }} /> : null}
      {historyError ? <View style={ui.errorCard}><Text style={ui.error}>{tr(historyError)}</Text><Tap accessibilityRole="button" onPress={() => void loadHistory()} style={ui.secondaryButton}><Text style={ui.secondaryText}>{t('Thử lại')}</Text></Tap></View> : null}
      {!historyLoading && !historyError && !history.length ? <Text style={[ui.loadingText, { marginVertical: 30 }]}>{t('Chưa có cuộc trò chuyện')}</Text> : null}
      {history.map((item, index) => <View key={item.id}>
        {index === 0 || Boolean(item.is_pinned) !== Boolean(history[index - 1]?.is_pinned) ? <Text style={[ui.caption, { marginTop: 12, marginBottom: 7 }]}>{item.is_pinned ? t('Đã ghim') : t('Gần đây')}</Text> : null}
        <HistoryRow item={item} selected={item.id === conversationId} revealed={revealedHistoryId === item.id}
          disabled={restoring || historyBusy !== null} busy={historyBusy === item.id} onReveal={setRevealedHistoryId}
          onOpen={() => void loadConversation(item.id)} onPin={() => void togglePin(item)} onDelete={() => confirmDelete(item)} />
      </View>)}
    </ScrollView></ChatHistoryDrawer>
    <OrderEditor id={orderId} initialView="tracking" onClose={() => setOrderId(null)} onUpdated={updated => { onShopChanged?.(); onToast?.(t('Đã cập nhật đơn #{id}', { id: updated.id })); }} />
    {reviewingOrders ? <BatchOrders reduceMotion={reduceMotion} onClose={() => setReviewingOrders(false)} onChanged={() => onShopChanged?.()} /> : null}
  </View>;
});
