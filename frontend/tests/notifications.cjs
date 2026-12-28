// Shop news on every tab, the bell list and browser notifications. Every request is intercepted.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const { snapshot, mockApi, enterApp } = require('./management-fixture.cjs');
const { i18n } = require('./i18n-fixture.cjs');

const APP = process.env.QA_APP_URL || 'http://127.0.0.1:5174';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' };
const at = '2026-10-19T03:00:00Z';
const old = [
  { id: 2, kind: 'reviews', count: 1, items: [{ name: 'Bàn phím mẫu', rating: 1 }], created_at: at, read: false },
  { id: 1, kind: 'inventory', count: 2, items: [{ sku: 'QA-HET', name: 'A', stock: 0 }, { sku: 'QA-IT', name: 'B', stock: 2 }], created_at: at, read: true }];
const fresh = { id: 3, kind: 'orders', count: 5, ids: [41, 42, 43, 44, 45], total_vnd: 1250000, created_at: at, read: false };

async function open(browser, { language = 'vi', theme = 'light', width = 390, height = 844, status = 200, permission = 'default' } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: 'block' });
  const errors = [], reads = [], state = { feed: { items: old, unread: 1, tasks: { ...snapshot(1).tasks, pending_orders: 9 } }, asked: 0, status };
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(([l, t, allowed]) => {
    localStorage.setItem('sellerpilot.language', l); localStorage.setItem('sellerpilot.theme', t);
    window.shown = []; window.asked = 0;
    window.Notification = class { static permission = allowed;
      static async requestPermission() { window.asked++; return (window.Notification.permission = 'granted'); }
      constructor(title, options) { window.shown.push({ title, body: options.body, tag: options.tag }); window.last = this; } close() {} };
  }, [language, theme, permission]);
  await mockApi(page, (route, days, headers) => route.fulfill({ headers, json: { data: snapshot(days) } }));
  await page.route('**/api/v1/notifications**', route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (request.method() === 'POST') { reads.push(request.postDataJSON()); state.feed = { ...state.feed, unread: 0, items: state.feed.items.map(item => ({ ...item, read: true })) }; }
    else state.asked++;
    return state.status === 200 ? route.fulfill({ headers: cors, json: { data: state.feed } }) : route.fulfill({ status: state.status, headers: cors, json: { detail: 'Not Found' } });
  });
  await page.goto(APP);
  const { t } = i18n(language);
  if (language === 'vi') await enterApp(page);
  else {
    await page.getByRole('textbox', { name: t('Email hoặc tên đăng nhập') }).fill('qa-seller');
    await page.getByLabel(t('Mật khẩu'), { exact: true }).fill('Synthetic-QA-only');
    await page.getByRole('button', { name: t('Đăng nhập'), exact: true }).click();
    await page.getByTestId('auth-login-scene').waitFor({ state: 'detached' });
  }
  const check = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const arrive = () => { state.feed = { ...state.feed, items: [fresh, ...state.feed.items], unread: state.feed.unread + 1 }; return check(); };
  return { page, t, errors, reads, state, check, arrive };
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE || undefined });
  try {
    const { page, errors, reads, state, arrive, check } = await open(browser);
    // What happened while the app was closed is counted on the bell, not announced one by one.
    const bell = page.getByRole('button', { name: 'Việc cần xử lý, 1 thông báo mới' });
    await bell.waitFor();
    assert.equal(await page.getByTestId('notification-banner').count(), 0);

    // News reaches the seller on another tab and opens the right list.
    await page.getByRole('tab', { name: 'Sản phẩm', exact: true }).click();
    await arrive();
    const banner = page.getByTestId('notification-banner');
    await banner.getByText('5 đơn mới chờ xác nhận').waitFor();
    await banner.getByText('#41, #42, #43 +2 · 1.250.000').waitFor();
    if (process.env.QA_SHOTS) { await page.waitForTimeout(400); await page.screenshot({ path: process.env.QA_SHOTS + '/banner.png' }); }
    await check();
    await banner.getByRole('button', { name: /5 đơn mới/ }).click();
    await page.getByRole('header', { name: 'Đơn hàng' }).or(page.getByRole('heading', { name: 'Đơn hàng' })).last().waitFor();
    await banner.waitFor({ state: 'detached' });
    assert.deepEqual(reads, [{ up_to: 3 }]);
    await page.getByRole('button', { name: 'Đóng', exact: true }).last().click();

    // The bell shows the list with current counters even though the dashboard is not on screen.
    await page.getByRole('button', { name: 'Việc cần xử lý', exact: true }).click();
    const list = page.getByTestId('notification-list');
    await list.getByText('5 đơn mới chờ xác nhận').waitFor();
    await list.getByText('QA-HET đã hết · QA-IT còn 2').waitFor();
    assert.equal(await list.getByRole('button').count(), 3);
    await page.getByText('9', { exact: true }).waitFor();
    if (process.env.QA_SHOTS) { await page.waitForTimeout(500); await page.screenshot({ path: process.env.QA_SHOTS + '/list.png' }); }
    await list.getByRole('button', { name: /sắp hết/ }).click();
    await page.getByText('Hàng sắp hết', { exact: true }).last().waitFor();
    assert.deepEqual(errors, []);
    await page.close();

    // Browser notifications: off until asked for, only while another tab is in front.
    const desk = await open(browser, { width: 1280, height: 860 });
    await desk.arrive();
    await desk.page.getByTestId('notification-banner').waitFor();
    assert((await desk.page.getByTestId('notification-banner').boundingBox()).x > 800, 'On a desktop the banner stays clear of the navigation');
    assert.deepEqual(await desk.page.evaluate(() => [window.asked, window.shown.length]), [0, 0]);
    if (process.env.QA_SHOTS) { await desk.page.waitForTimeout(400); await desk.page.screenshot({ path: process.env.QA_SHOTS + '/banner-wide.png' }); }
    await desk.page.getByRole('button', { name: 'Đóng thông báo' }).click();
    await desk.page.getByRole('tab', { name: 'Shop', exact: true }).click();
    const toggle = desk.page.getByTestId('notification-settings').getByRole('switch');
    await toggle.click();
    await desk.page.waitForFunction(() => window.asked === 1 && localStorage.getItem('sellerpilot.notifications') === 'on');
    assert(await toggle.isChecked());
    await desk.page.evaluate(() => Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }));
    desk.state.feed = { ...desk.state.feed, items: [{ ...fresh, id: 9, count: 1, ids: [50], total_vnd: 90000 }, ...desk.state.feed.items], unread: 1 };
    await desk.page.waitForFunction(() => window.shown.length === 1, null, { timeout: 20000 });
    assert.deepEqual(await desk.page.evaluate(() => window.shown.map(item => [item.title, item.tag])), [['1 đơn mới chờ xác nhận', 'sellerpilot-orders']]);
    await desk.page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); window.last.onclick(); });
    await desk.page.getByRole('button', { name: 'Đóng', exact: true }).last().waitFor();
    assert.deepEqual(desk.errors, []);
    await desk.page.close();

    // A refused permission explains itself; an older server is asked once and then left alone.
    const blocked = await open(browser, { permission: 'denied', status: 404 });
    await blocked.page.getByRole('tab', { name: 'Shop', exact: true }).click();
    await blocked.page.getByText('Thông báo đang bị chặn. Bật lại trong cài đặt của thiết bị hoặc trình duyệt.').waitFor();
    assert(await blocked.page.getByTestId('notification-settings').getByRole('switch').isDisabled());
    const asked = blocked.state.asked;
    await blocked.check(); await blocked.check(); await blocked.page.waitForTimeout(300);
    assert.equal(blocked.state.asked, asked);
    await blocked.page.getByRole('button', { name: 'Việc cần xử lý', exact: true }).click();
    await blocked.page.getByText(/^Chưa có thông báo\./).waitFor();
    assert.deepEqual(blocked.errors, []);
    await blocked.page.close();

    await Promise.all([['en', 'light', 320], ['zh', 'dark', 390], ['hk', 'light', 390], ['en', 'dark', 1024]].map(async ([language, theme, width]) => {
      const view = await open(browser, { language, theme, width, height: 760 });
      await view.arrive();
      const box = await view.page.getByTestId('notification-banner').boundingBox();
      assert(box.x >= 0 && box.x + box.width <= width, `${language} ${width}: banner outside the screen`);
      if (process.env.QA_SHOTS) { await view.page.waitForTimeout(400); await view.page.screenshot({ path: `${process.env.QA_SHOTS}/banner-${language}-${width}-${theme}.png` }); }
      await view.page.getByRole('button', { name: view.t('Đóng thông báo') }).click();
      await view.page.getByRole('button', { name: view.t('Việc cần xử lý, {count} thông báo mới', { count: 2 }) }).click();
      await view.page.getByTestId('notification-list').waitFor();
      await view.page.waitForTimeout(450);
      assert(await view.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${language} ${width}: page scrolls sideways`);
      if (process.env.QA_SHOTS) await view.page.screenshot({ path: `${process.env.QA_SHOTS}/list-${language}-${width}-${theme}.png` });
      assert.deepEqual(view.errors, []);
      await view.page.close();
    }));
    console.log('PASS bell count, news on every tab, list, browser notifications, refused permission, older server, languages and widths');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
