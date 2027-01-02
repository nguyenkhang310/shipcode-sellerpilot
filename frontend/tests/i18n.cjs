const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
const { en, zh, hk, translate, i18n } = require('./i18n-fixture.cjs');
const { translateText } = translate;

const placeholders = text => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();

test('English and Chinese translate the same messages and keep every value slot', () => {
  for (const catalog of [zh, hk]) assert.deepEqual(Object.keys(en).sort(), Object.keys(catalog).sort());
  for (const [language, catalog] of Object.entries({ en, zh, hk })) for (const [source, text] of Object.entries(catalog)) {
    assert(text.trim(), 'Empty translation: ' + source);
    // English plurals add {s}, which is filled from {count}.
    const used = placeholders(text).filter(name => !(language === 'en' && name === 's' && source.includes('{count}')));
    assert.deepEqual([...new Set(used)], [...new Set(placeholders(source))], source);
  }
});

test('no translation still contains Vietnamese letters except names and spoken phrases', () => {
  const letters = /[ăđơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i;
  for (const [language, catalog] of Object.entries({ en, zh, hk })) {
    const mixed = Object.entries(catalog).filter(([, text]) => letters.test(text.replace(/Tiếng Việt|Đ|₫/g, '')));
    assert.deepEqual(mixed, [], language);
  }
});

test('Hong Kong and Taiwan read traditional characters and their own words', () => {
  const simplifiedOnly = /[这们个为来时会说没过还对发开关见进远运单价买卖库店铺]/;
  const allowed = /店|普通话/g;
  for (const [source, text] of Object.entries(hk)) {
    assert(!simplifiedOnly.test(text.replace(allowed, '')), `${source}: ${text}`);
    assert(!/服務器|設置|加載|視頻|信息|賬|登錄|您|默認|用户|説|點擊|郵箱|“/.test(text), `${source}: ${text}`);
  }
  assert.equal(i18n('hk').t('Đăng nhập'), '登入');
});

test('server messages with values inside are translated and unknown text stays as it is', () => {
  const billing = 'Các project Gemini Live khả dụng đã hết tín dụng trả trước. Kiểm tra thanh toán trong AI Studio.';
  assert.equal(translateText('vi', billing), billing);
  assert.match(translateText('en', billing), /prepaid|credit/i);
  assert.match(translateText('en', 'SKU P001 còn bao nhiêu?'), /P001/);
  assert.match(translateText('zh', 'SKU P001 còn bao nhiêu?'), /P001.*[\u4e00-\u9fff]/);
  const photos = count => `Đã nhận **${count} ảnh**. Mình sẽ dùng ảnh cùng yêu cầu của bạn để soạn sản phẩm.`;
  assert.match(translateText('en', photos(3)), /^Got \*\*3 photos\*\*\./);
  assert.match(translateText('hk', photos(3)), /3 張圖片/);
  assert.equal(translateText('en', '{count} đơn chờ xác nhận', { count: 1 }).includes('orders'), false);
  assert.match(translateText('en', '{count} đơn chờ xác nhận', { count: 2 }), /^2 orders/);
  for (const language of ['en', 'zh', 'hk']) {
    assert.equal(translateText(language, 'constructor'), 'constructor');
    assert.equal(translateText(language, 'UTech Official'), 'UTech Official');
  }
});

test('every message shown by the app exists in the catalogs', () => {
  const missing = [];
  const visit = folder => fs.readdirSync(folder, { withFileTypes: true }).forEach(entry => {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === 'i18n' ? undefined : visit(file);
    if (!/\.tsx?$/.test(entry.name)) return;
    for (const [, , text] of fs.readFileSync(file, 'utf8').matchAll(/\bt\((['"])((?:(?!\1)[^\\\n])+)\1/g)) {
      if (!(text in en)) missing.push(entry.name + ': ' + text);
    }
  });
  visit(path.join(__dirname, '../src'));
  assert.deepEqual(missing, []);
});

test('money and dates follow the language while the currency stays Vietnamese dong', () => {
  assert.equal(i18n('vi').money(1250000), '1.250.000₫');
  assert.equal(i18n('en').money(1250000), '1,250,000₫');
  assert.equal(i18n('zh').shortMoney(12500000), '1,250万');
  assert.equal(i18n('hk').shortMoney(12500000), '1,250萬');
  assert.equal(i18n('vi').decimal(66.7), '66,7');
  // Shop time is UTC+7, whatever the phone is set to.
  for (const language of ['vi', 'en', 'zh', 'hk']) {
    assert.match(i18n(language).dateTime('2026-12-27 18:30:00'), /28.*01:30|01:30.*28/);
    assert.equal(i18n(language).dateTime('not a date'), '—');
  }
  assert.notEqual(i18n('vi').t('Đơn hàng'), i18n('en').t('Đơn hàng'));
  assert.notEqual(i18n('zh').t('Đơn hàng'), i18n('en').t('Đơn hàng'));
});
