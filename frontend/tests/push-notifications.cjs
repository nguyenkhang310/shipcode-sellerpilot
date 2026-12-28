// Phone push notifications, with stand-ins for the Expo modules and the API.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { ModuleKind, transpileModule } = require('typescript');

const source = name => transpileModule(readFileSync(join(__dirname, '../src/features/notifications', name), 'utf8'),
  { compilerOptions: { module: ModuleKind.CommonJS } }).outputText;

function phone({ expoGo = false, projectId = 'project', os = 'ios', permission = { granted: false, canAskAgain: true }, answer = true, lastTap = null } = {}) {
  const calls = [], listeners = {};
  const push = {
    AndroidImportance: { HIGH: 4 },
    getPermissionsAsync: async () => permission,
    requestPermissionsAsync: async () => { calls.push('ask'); return permission = { granted: answer, canAskAgain: false }; },
    setNotificationChannelAsync: async (id, { importance }) => { calls.push(['channel', id, importance]); },
    getExpoPushTokenAsync: async options => { calls.push(['token', options.projectId]); return { data: 'ExponentPushToken[qa]' }; },
    setNotificationHandler: handler => { listeners.handler = handler; },
    addNotificationReceivedListener: listener => { listeners.arrive = listener; return { remove: () => calls.push('arrive removed') }; },
    addNotificationResponseReceivedListener: listener => { listeners.tap = listener; return { remove: () => calls.push('tap removed') }; },
    getLastNotificationResponse: () => lastTap,
    clearLastNotificationResponse: () => { calls.push('cleared'); },
  };
  const modules = {
    'expo-constants': { __esModule: true, ExecutionEnvironment: { StoreClient: 'storeClient' },
      default: { executionEnvironment: expoGo ? 'storeClient' : 'standalone', expoConfig: { extra: projectId ? { eas: { projectId } } : {} } } },
    'react-native': { Platform: { OS: os } },
    '../../api/sellerPilot': {
      registerPushDevice: async (...args) => { calls.push(['register', ...args]); },
      removePushDevice: async (...args) => { calls.push(['remove', ...args]); },
    },
    './content': { isNotificationKind: kind => ['orders', 'inventory', 'reviews'].includes(kind) },
    get 'expo-notifications'() {
      assert(!expoGo, 'Expo Go must not load the push module');
      return push;
    },
  };
  const system = {};
  new Function('exports', 'require', source('system.ts'))(system, name => {
    assert(name in modules, 'Unexpected import ' + name);
    return modules[name];
  });
  return { system, calls, listeners };
}
const tap = kind => ({ notification: { request: { content: { data: { kind } } } } });

test('Expo Go and builds without an Expo project say why and never touch the push module', async () => {
  for (const [options, support] of [[{ expoGo: true }, 'expo-go'], [{ projectId: null }, 'setup']]) {
    const { system, calls } = phone(options);
    assert.equal(await system.systemSupport(), support);
    assert.equal(await system.enableSystem('vi', true), false);
    await system.disableSystem();
    system.listenSystem(() => assert.fail(), () => assert.fail())();
    assert.deepEqual(calls, []);
  }
});

test('switching on asks once, then links this phone with the chosen language', async () => {
  const { system, calls } = phone();
  assert.equal(await system.systemSupport(), 'ready');
  assert.equal(await system.enableSystem('zh', false), false, 'Opening the app must not raise the question');
  assert.deepEqual(calls, []);
  assert.equal(await system.enableSystem('zh', true), true);
  assert.deepEqual(calls, ['ask', ['token', 'project'], ['register', 'ExponentPushToken[qa]', 'zh']]);
  calls.length = 0;
  await system.disableSystem();
  assert.deepEqual(calls, [['remove', 'ExponentPushToken[qa]']]);
});

test('Android creates its channel before asking', async () => {
  const { system, calls } = phone({ os: 'android' });
  await system.enableSystem('vi', true);
  assert.deepEqual(calls.slice(0, 2), [['channel', 'shop', 4], 'ask']);
});

test('a refusal registers nothing and is shown as blocked', async () => {
  const { system, calls } = phone({ answer: false });
  assert.equal(await system.enableSystem('en', true), false);
  assert.deepEqual(calls, ['ask']);
  assert.equal(await system.systemSupport(), 'blocked');
});

test('a tapped alert opens the matching page, also when the tap started the app', async () => {
  const { system, calls, listeners } = phone({ lastTap: tap('orders') }), opened = [];
  let arrived = 0;
  const stop = system.listenSystem(kind => opened.push(kind), () => { arrived++; });
  assert.deepEqual(opened, ['orders']);
  listeners.tap(tap('inventory'));
  listeners.tap(tap('something else'));
  listeners.arrive();
  assert.deepEqual(opened, ['orders', 'inventory']);
  assert.equal(arrived, 1);
  // The app shows its own banner while it is open.
  assert.equal((await listeners.handler.handleNotification()).shouldShowBanner, false);
  stop();
  assert.deepEqual(calls, ['cleared', 'cleared', 'arrive removed', 'tap removed']);
});
