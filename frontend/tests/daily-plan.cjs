// Run after npm run build. Intercept every request, including login and PATCH.
// No HTTP server, live shop, provider key or persisted browser profile is used.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { snapshot, mockApi, enterApp } = require('./management-fixture.cjs');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

async function check(page) {
  const base = path.resolve(__dirname, '../dist/web');
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    const file = path.resolve(base, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
    if (!file.startsWith(base + path.sep) || !fs.existsSync(file)) return route.abort();
    return route.fulfill({ path: file });
  });
  const orders = [1, 2, 3].map(id => ({ id, units: id, total_vnd: 500000 * id, version: String(id).repeat(64) }));
  const steps = [{ kind: 'orders', count: 3 }, { kind: 'inventory', count: 4 }, { kind: 'reviews', count: 2, critical: 1 }];
  await mockApi(page, (route, days, headers) => route.fulfill({ headers,
    json: { data: { ...snapshot(days), daily_plan: { orders, steps } } } }));
  const changes = [];
  await page.route('**/management/orders/*', route => {
    const request = route.request();
    if (request.method() !== 'PATCH') return route.fallback();
    changes.push({ id: new URL(request.url()).pathname.split('/').pop(), ...request.postDataJSON() });
    if (changes.length === 1) return route.abort();
    return route.fulfill({ json: { data: { status: 'paid' } }, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.goto('http://localhost:5173');
  await enterApp(page);
  await page.getByRole('button', { name: 'English' }).click();
  const panel = page.getByTestId('daily-plan');
  await panel.getByText(/Preview orders/).click();
  await panel.getByRole('checkbox').nth(2).click();
  for (const width of [320, 390, 1024]) {
    await page.setViewportSize({ width, height: 830 });
    await panel.scrollIntoViewIfNeeded();
    assert(await panel.evaluate(node => node.scrollWidth <= node.clientWidth + 1));
  }
  assert.equal(changes.length, 0);
  await panel.getByText('Confirm (2)', { exact: true }).click();
  await panel.getByText(/^Retry \(/).click();
  await panel.getByText('Confirmed 2/2').waitFor();
  assert.deepEqual(changes.map(item => item.id), ['1', '1', '2']);
  assert.deepEqual(changes[0], changes[1]);
  assert.notEqual(changes[0].request_id, changes[2].request_id);
  for (const item of changes) {
    assert.equal(item.expected_version, item.id.repeat(64));
    assert.equal(item.status, 'paid');
  }
  await page.getByRole('button', { name: 'Tiếng Việt' }).click();
  await panel.getByText('Đã xác nhận 2/2').waitFor();
  console.log('PASS daily plan, selection, retry identity, languages and viewport widths');
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_EXECUTABLE || undefined });
  try { await check(await browser.newPage({ serviceWorkers: 'block' })); }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
