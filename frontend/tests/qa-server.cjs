// These UI tests must use chat_reliability_server.py, never the connected shop.
const { identity, enterApp } = require('./management-fixture.cjs');
const origin = process.env.QA_API_ORIGIN || 'http://127.0.0.1:8123';
function qaFetch(route) {
  const url = new URL(route.request().url());
  return route.fetch({ url: origin + url.pathname + url.search });
}
// 8123 skips authentication, so the app signs in with a made-up seller. 8124 checks the real login.
const realLogin = new URL(origin).port === '8124';
async function useQaServer(page) {
  const forward = async route => {
    const url = route.request().url();
    if (realLogin || !url.includes('/api/v1/auth/')) return route.fulfill({ response: await qaFetch(route) });
    return route.fulfill({ json: { data: url.endsWith('/login') ? { ...identity, token: 'synthetic-browser-fixture-session' } : identity } });
  };
  await page.route('**/api/v1/**', forward);
  await page.route('**/store-static/**', forward);
}
module.exports = { qaFetch, useQaServer, enterApp };
