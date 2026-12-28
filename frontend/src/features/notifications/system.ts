import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';
import { registerPushDevice, removePushDevice } from '../../api/sellerPilot';
import type { AppLanguage } from '../../i18n/languages';
import { isNotificationKind, type NotificationKind } from './content';

/** ready: can be switched on · blocked: refused by the seller · expo-go / setup: this build cannot receive pushes · none: no support */
export type SystemSupport = 'ready' | 'blocked' | 'expo-go' | 'setup' | 'none';

// Expo Go no longer contains the push module, so it must not even be loaded there.
const expoGo = Constants.executionEnvironment === ExecutionEnvironment.StoreClient;
const projectId: string | undefined = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
const available = !expoGo && Boolean(projectId);
const push = () => require('expo-notifications') as typeof import('expo-notifications');
let token = '';

export async function systemSupport(): Promise<SystemSupport> {
  if (expoGo) return 'expo-go';
  if (!projectId) return 'setup';
  const permission = await push().getPermissionsAsync();
  return permission.granted || permission.canAskAgain ? 'ready' : 'blocked';
}

/** Asks once when `ask` is set, then links this phone to the signed-in session. */
export async function enableSystem(language: AppLanguage, ask: boolean): Promise<boolean> {
  if (!available) return false;
  const module = push();
  // Android only shows the permission question once a channel exists.
  if (Platform.OS === 'android') await module.setNotificationChannelAsync('shop', { name: 'SellerPilot', importance: module.AndroidImportance.HIGH });
  let permission = await module.getPermissionsAsync();
  if (!permission.granted && ask) permission = await module.requestPermissionsAsync();
  if (!permission.granted) return false;
  token = (await module.getExpoPushTokenAsync({ projectId })).data;
  await registerPushDevice(token, language);
  return true;
}

export async function disableSystem() {
  if (!available) return;
  token ||= (await push().getExpoPushTokenAsync({ projectId })).data;
  await removePushDevice(token);
}

/** The server pushes to phones; only the web page has to raise its own. */
export function showSystem(_kind: NotificationKind, _title: string, _body: string) {}
export const watchesWhileHidden = false;

export function listenSystem(onOpen: (kind: NotificationKind) => void, onArrive: () => void): () => void {
  if (!available) return () => {};
  const module = push();
  const open = (response: import('expo-notifications').NotificationResponse | null) => {
    const kind = response?.notification.request.content.data?.kind;
    if (!isNotificationKind(kind)) return;
    module.clearLastNotificationResponse();
    onOpen(kind);
  };
  // While the app is open its own banner announces the news.
  module.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: false, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }) });
  const received = module.addNotificationReceivedListener(onArrive);
  const tapped = module.addNotificationResponseReceivedListener(open);
  // The tap that started the app happened before this listener existed.
  open(module.getLastNotificationResponse());
  return () => { received.remove(); tapped.remove(); };
}
