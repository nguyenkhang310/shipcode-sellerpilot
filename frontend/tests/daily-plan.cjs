// To-do card and batch confirmation. Every request is intercepted: no shop, account or AI is used.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const { snapshot, mockApi, enterApp } = require('./management-fixture.cjs');
const { i18n } = require('./i18n-fixture.cjs');

const APP = process.env.QA_APP_URL || 'http://127.0.0.1:5174';
const orders = [1, 2, 3].map(id => ({ id, units: id, lines: id, title: `Bàn phím mẫu ${id}`, total_vnd: 500000 * id,
  version: String(id).repeat(64), created_at: `2026-10-19T0${id}:00:00+07:00` }));
const steps = [
  { kind: 'inventory', count: 4, sample: [{ sku: 'QA-HET', stock: 0 }, { sku: 'QA-IT', stock: 2 }] },
  { kind: 'orders', count: 3 }, { kind: 'reviews', count: 2, critical: 1 }];
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET,PATCH,OPTIONS' };

async function open(browser, { language = 'vi', theme = 'light', width = 390, height = 844, answer, plan = { orders, steps } } = {}) {
  const page = await browser.newPage({ viewport: { width, height }, serviceWorkers: 'block' });
  const errors = [], changes = [];
  page.on('pageerror', error => errors.push(error.message));
  await mockApi(page, (route, days, headers) => route.fulfill({ headers, json: { data: { ...snapshot(days), ...(plan && { daily_plan: plan }) } } }));
  await page.route('**/management/orders/*', route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    changes.push({ id: Number(new URL(route.request().url()).pathname.split('/').pop()), ...route.request().postDataJSON() });
    return answer(route, changes);
  });
  await page.goto(APP);
  await enterApp(page);
  if (language !== 'vi' || theme !== 'light') {
    await page.evaluate(([l, t]) => { localStorage.setItem('sellerpilot.language', l); localStorage.setItem('sellerpilot.theme', t); }, [language, theme]);
    await page.reload();
    // The session lives in memory only, so the seller signs in again after a reload.
    const { t } = i18n(language);
    await page.getByRole('textbox', { name: t('Email hoặc tên đăng nhập') }).fill('qa-seller');
    await page.getByLabel(t('Mật khẩu'), { exact: true }).fill('Synthetic-QA-only');
    await page.getByRole('button', { name: t('Đăng nhập'), exact: true }).click();
    await page.getByTestId('auth-login-scene').waitFor({ state: 'detached' });
  }
  const card = page.getByTestId('action-queue');
  await card.waitFor();
  return { page, card, errors, changes };
}
const paid = (route, extra = {}) => route.fulfill({ headers: cors, json: { data: { status: 'paid', ...extra } } });

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE || undefined });
  try {
    // The server's order wins, and nothing is written before the seller confirms.
    const { page, card, errors, changes } = await open(browser, { answer: (route, sent) => {
      if (sent.length === 1) return route.abort();
      const { id } = sent.at(-1);
      return id === 2 ? route.fulfill({ status: 409, headers: cors, json: { error: { code: 'ORDER_CHANGED', message: 'Đơn vừa thay đổi.' } } })
        : paid(route, { replayed: id === 1 });
    } });
    const queues = await card.getByRole('button').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label') || node.textContent));
    assert.deepEqual(queues, ['Sắp hết hàng: 4', 'Chờ xác nhận: 3', 'Chờ lấy hàng: 2', 'Đánh giá: 2', 'Duyệt nhanh 3 đơn']);
    await card.getByText('QA-HET đã hết · QA-IT còn 2').waitFor();
    await card.getByRole('button', { name: 'Duyệt nhanh 3 đơn' }).click();
    const boxes = page.getByRole('checkbox');
    await boxes.nth(2).waitFor();
    assert.equal(await boxes.count(), 3);
    await page.getByText('3.000.000 ₫').or(page.getByText('3.000.000₫')).first().waitFor();
    await boxes.nth(2).click();
    assert.equal(await boxes.nth(2).getAttribute('aria-checked'), 'false');
    await page.getByText('Đã chọn 2 đơn').waitFor();
    assert.equal(changes.length, 0);

    // The first answer is lost: the loop stops, and the retry repeats the same request.
    await page.getByRole('button', { name: 'Xác nhận 2 đơn' }).click();
    await page.getByText('Chưa xác nhận được').waitFor();
    assert.equal(changes.length, 1);
    await page.getByRole('button', { name: 'Thử lại 2 đơn' }).click();
    await page.getByText('Đơn vừa thay đổi. Mở mục Đơn hàng để xem lại.').waitFor();
    await page.getByText('Đã xác nhận 1/2 đơn').waitFor();
    assert.deepEqual(changes.map(item => item.id), [1, 1, 2]);
    assert.deepEqual(changes[0], changes[1]);
    assert.notEqual(changes[0].request_id, changes[2].request_id);
    for (const item of changes) assert.deepEqual([item.status, item.expected_version], ['paid', String(item.id).repeat(64)]);
    await page.getByRole('button', { name: 'Xong', exact: true }).click();
    await boxes.first().waitFor({ state: 'detached' });
    assert.deepEqual(errors, []);
    await page.close();

    // The chat opens with four suggestions. The waiting orders are named, and the cards step aside while typing.
    const chat = await open(browser, { answer: paid });
    const asked = [];
    await chat.page.route('**/api/v1/chat', route => { if (route.request().method() === 'POST') asked.push(route.request().postDataJSON().message); return route.abort(); });
    await chat.page.getByRole('tab', { name: 'SellerPilot' }).click();
    const cards = chat.page.getByTestId('chat-suggestions');
    await cards.waitFor();
    assert.deepEqual(await cards.getByRole('button').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label'))),
      ['Tình hình hôm nay', '3 đơn chờ xác nhận', 'Đăng bán từ ảnh', 'Kế hoạch 7 ngày tới']);
    const box = chat.page.getByLabel('Nhắn cho SellerPilot');
    await box.click();
    await cards.waitFor({ state: 'detached' });
    await box.blur();
    await cards.waitFor();
    const picker = chat.page.waitForEvent('filechooser');
    await cards.getByRole('button', { name: 'Đăng bán từ ảnh' }).click();
    await (await picker).setFiles(require('node:path').join(__dirname, '../assets/shipcode-logo-app.png'));
    await cards.waitFor({ state: 'detached' });
    await chat.page.getByText('1/6').waitFor();
    await chat.page.getByRole('button', { name: 'Tạo cuộc trò chuyện mới' }).click();
    await cards.getByRole('button', { name: '3 đơn chờ xác nhận' }).click();
    await cards.waitFor({ state: 'detached' });
    assert.deepEqual(asked, ['Hôm nay mình cần làm gì?']);
    assert.deepEqual(chat.errors, []);
    await chat.page.close();

    // Two quick taps confirm each order once.
    const twice = await open(browser, { answer: async route => { await new Promise(done => setTimeout(done, 120)); return paid(route); } });
    await twice.card.getByRole('button', { name: 'Duyệt nhanh 3 đơn' }).click();
    await twice.page.getByRole('button', { name: 'Xác nhận 3 đơn' }).dblclick();
    await twice.page.getByText('Đã xác nhận 3/3 đơn').waitFor();
    assert.deepEqual(twice.changes.map(item => item.id), [1, 2, 3]);
    await twice.page.close();

    // An older server without a plan still gets a working card.
    const old = await open(browser, { plan: null, answer: paid });
    await old.card.getByRole('button', { name: 'Xử lý ngay' }).waitFor();
    assert.equal(await old.card.getByText(/Duyệt nhanh/).count(), 0);
    await old.page.close();

    // Every language at several widths, light and dark.
    await Promise.all([['vi', 'dark', 320], ['en', 'light', 320], ['zh', 'dark', 390], ['hk', 'dark', 320], ['en', 'dark', 1024], ['zh', 'light', 1280], ['hk', 'light', 390]].map(async ([language, theme, width]) => {
      const { t } = i18n(language);
      const view = await open(browser, { language, theme, width, height: 760, answer: paid });
      await view.card.getByRole('button', { name: t('Duyệt nhanh {count} đơn', { count: 3 }) }).click();
      const confirm = view.page.getByRole('button', { name: t('Xác nhận {count} đơn', { count: 3 }), exact: true });
      await confirm.waitFor();
      await view.page.waitForTimeout(500);
      const box = await confirm.boundingBox();
      assert(box.x >= 0 && box.x + box.width <= width && box.y + box.height <= 760, `${language} ${width}: confirm button outside the screen`);
      assert(await view.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${language} ${width}: page scrolls sideways`);
      if (process.env.QA_SHOTS) await view.page.screenshot({ path: `${process.env.QA_SHOTS}/batch-${language}-${width}-${theme}.png` });
      assert.equal(view.changes.length, 0);
      assert.deepEqual(view.errors, []);
      await view.page.close();
    }));
    console.log('PASS to-do order, chat suggestions, selection, lost reply, changed order, double tap, older server, languages and widths');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
