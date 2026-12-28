// Opens a simulated on-screen keyboard on every text field and checks that nothing covers the field.
// The keyboard shrinks window.visualViewport like Safari and Chrome do on phones, and can also pan the page.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { useQaServer, enterApp } = require('./qa-server.cjs');

const APP = process.env.QA_APP_URL || 'http://127.0.0.1:5174';
// Width, height, keyboard height, page pan. Smallest phones first: they leave the least room.
const PHONES = [[320, 568, 260, 0], [360, 640, 290, 60], [375, 667, 305, 0], [390, 844, 336, 0], [390, 844, 336, 180], [430, 932, 346, 0]];
function installKeyboard() {
  localStorage.setItem('sellerpilot.language', 'vi');
  window.setKeyboard = (height, pan) => {
    const viewport = window.visualViewport;
    if (height) {
      Object.defineProperty(viewport, 'height', { configurable: true, get: () => window.innerHeight - height });
      Object.defineProperty(viewport, 'offsetTop', { configurable: true, get: () => pan });
    } else {
      delete viewport.height;
      delete viewport.offsetTop;
    }
    viewport.dispatchEvent(new Event('resize'));
    viewport.dispatchEvent(new Event('scroll'));
  };
}

async function checkPhone(browser, [width, height, keyboard, pan]) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  page.setDefaultTimeout(9000);
  const errors = [], problems = [];
  let checked = 0;
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(installKeyboard);
  await useQaServer(page);
  await page.goto(APP, { waitUntil: 'commit' });
  await page.getByTestId('login-card').waitFor({ timeout: 60000 });
  await page.waitForFunction(() => !document.querySelector('[data-testid="auth-brand-intro"]'));

  const top = pan, bottom = height - keyboard + pan;
  const button = name => page.getByRole('button', { name, exact: true });
  const field = name => page.getByRole('textbox', { name, exact: true });
  const closeKeyboard = async () => {
    await page.evaluate(() => { document.activeElement?.blur(); window.setKeyboard(0, 0); });
    await page.waitForTimeout(250);
  };
  const check = async (label, input, action) => {
    await input.click();
    await page.evaluate(([size, offset]) => window.setKeyboard(size, offset), [keyboard, pan]);
    await page.waitForTimeout(620); // The keyboard animation and the scroll that follows it.
    checked += 1;
    const box = await input.boundingBox();
    if (!box) return problems.push(`${label}: field disappeared`);
    if (box.y + box.height > bottom + .5) problems.push(`${label}: ${Math.round(box.y + box.height - bottom)} px behind the keyboard`);
    if (box.y < top - .5) problems.push(`${label}: ${Math.round(top - box.y)} px above the screen`);
    // A header or footer drawn over the field covers it just as well as the keyboard does.
    const visible = await input.evaluate(element => {
      const { x, y, width: w, height: h } = element.getBoundingClientRect();
      return [y + 3, y + h / 2, y + h - 3].every(at => {
        const drawn = document.elementFromPoint(x + w / 2, at);
        return drawn === element || element.contains(drawn) || drawn?.contains(element) && getComputedStyle(drawn).position !== 'absolute';
      });
    });
    if (!visible) problems.push(`${label}: hidden behind another element`);
    if (action) {
      const target = await action.boundingBox();
      if (!target || target.y + target.height > bottom + .5) problems.push(`${label}: its button is behind the keyboard`);
    }
  };

  const user = field('Email hoặc tên đăng nhập'), password = page.getByLabel('Mật khẩu', { exact: true }), signIn = button('Đăng nhập');
  await check('login name', user, signIn);
  await check('password after the name', password, signIn);
  await closeKeyboard();
  await check('password first', password, signIn);
  await enterApp(page);
  await closeKeyboard();

  await page.getByRole('tab', { name: 'SellerPilot', exact: true }).click();
  const chat = page.getByRole('textbox', { name: 'Nhắn cho SellerPilot' });
  await check('chat', chat);
  await chat.fill(Array.from({ length: 14 }, (_, line) => `Dòng ${line}`).join('\n'));
  await check('long chat message', chat, button('Gửi tin nhắn'));
  await chat.fill('');
  await closeKeyboard();

  await page.getByRole('tab', { name: 'Sản phẩm', exact: true }).click();
  await check('product search', field('Tìm sản phẩm'));
  await closeKeyboard();
  await page.getByRole('button', { name: /^Chỉnh sửa thủ công / }).first().click();
  await page.getByTestId('product-editor-scroll').waitFor();
  await page.waitForTimeout(500);
  const variants = page.getByRole('radio');
  if (await variants.count() > 1) await variants.nth(1).click();
  await field('Mô tả sản phẩm').fill(Array.from({ length: 40 }, (_, line) => `Dòng mô tả ${line}`).join('\n'));
  for (const name of ['Tên sản phẩm', 'Mô tả sản phẩm', 'Giá bán (₫)', 'Tồn kho']) await check(name, field(name), button('Xem thay đổi sản phẩm'));
  await closeKeyboard();
  await check('stock first', field('Tồn kho'), button('Xem thay đổi sản phẩm'));
  await closeKeyboard();
  await button('Đóng sửa sản phẩm').click();
  await page.waitForTimeout(300);
  if (await button('Bỏ thay đổi').count()) await button('Bỏ thay đổi').click();
  await page.waitForTimeout(500);

  await page.getByRole('tab', { name: 'Đơn hàng', exact: true }).click();
  await check('order search', field('Tìm đơn hàng'));
  await closeKeyboard();
  await page.getByRole('button', { name: /^Chi tiết đơn #/ }).first().click();
  await page.getByRole('button', { name: /^Quản lý đơn #/ }).first().click();
  await page.getByRole('tab', { name: 'Thông tin & xử lý' }).click();
  await page.waitForTimeout(500);
  const fields = page.locator('[aria-modal="true"] input, [aria-modal="true"] textarea');
  const count = await fields.count();
  assert.ok(count >= 4, 'The order form has its fields');
  for (let index = 0; index < count; index += 1) {
    await check(`order ${await fields.nth(index).getAttribute('aria-label')}`, fields.nth(index), button('Xem thay đổi'));
  }
  await closeKeyboard();
  await check('last order field first', fields.nth(count - 1), button('Xem thay đổi'));
  await context.close();
  return { phone: `${width}x${height}, keyboard ${keyboard}${pan ? `, panned ${pan}` : ''}`, checked, problems, errors };
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE, headless: true });
  try {
    const results = [];
    // Three phones at a time keep the animations at full speed on a laptop.
    for (let start = 0; start < PHONES.length; start += 3) {
      results.push(...await Promise.all(PHONES.slice(start, start + 3).map(phone => checkPhone(browser, phone))));
    }
    console.log(JSON.stringify(results, null, 2));
    assert.deepEqual(results.flatMap(result => [...result.problems, ...result.errors].map(text => `${result.phone}: ${text}`)), []);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
