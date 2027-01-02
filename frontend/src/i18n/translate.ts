import { en } from './en';
import { hk } from './hk';
import { zh } from './zh';
import { localeOf, type AppLanguage } from './languages';

/** Vietnamese is the source text, so a new string fails typecheck until every catalog has it. */
export type Message = keyof typeof en;
const CATALOGS: Record<Exclude<AppLanguage, 'vi'>, Record<string, string>> = { en, zh, hk };
export type Values = Record<string, string | number>;
const SHOP_TIMEZONE = 'Asia/Ho_Chi_Minh';

function fill(template: string, values?: Values) {
  return values ? template.replace(/\{(\w+)\}/g, (match, name: string) => name in values ? String(values[name]) : match) : template;
}

/** Messages the server fills in before sending them, so only their shape is known here. */
const FILLED_MESSAGES = ([
  'API trả lỗi HTTP {status}', 'Mỗi sản phẩm cần từ 1 đến {max} ảnh.', 'Bản nháp đã có {current} ảnh. Mỗi sản phẩm tối đa {max} ảnh.',
  'Theo dõi đơn #{id}', 'Viết mô tả bán hàng cho SKU {sku}', 'SKU {sku} còn bao nhiêu?', 'Tối ưu mô tả cho SKU {sku}',
  'Viết kịch bản TikTok ngắn cho SKU {sku}', 'Đã thêm {count} ảnh sản phẩm', 'Đã gửi {count} ảnh sản phẩm',
  'Đã nhận **{count} ảnh**. Mình sẽ dùng ảnh cùng yêu cầu của bạn để soạn sản phẩm.', 'Tồn kho không quá {limit}', 'Trên {limit}', 'Còn 1–{limit}',
] satisfies Message[]).map(message => ({
  message, shape: new RegExp('^' + message.replace(/[.*?+()]/g, '\\$&').replace(/\{(\w+)\}/g, (_, name: string) => `(?<${name}>${name === 'sku' ? '\\S+' : '\\d+'})`) + '$'),
}));

/** Server and thrown messages arrive as Vietnamese text. Unknown ones stay readable as they are. */
export function translateText(language: AppLanguage, text: string, values?: Values): string {
  if (language === 'vi') return fill(text, values);
  const catalog = CATALOGS[language];
  if (!values && !Object.hasOwn(catalog, text)) {
    for (const { message, shape } of FILLED_MESSAGES) {
      const found = shape.exec(text)?.groups;
      if (found) return translateText(language, message, found);
    }
  }
  // English nouns take {s} next to a count: "1 order", "2 orders".
  const plural = language === 'en' && values && 'count' in values ? { s: String(values.count) === '1' ? '' : 's' } : undefined;
  return fill(Object.hasOwn(catalog, text) ? catalog[text]! : text, plural ? { ...values, ...plural } : values);
}

export function createFormatters(language: AppLanguage) {
  const locale = localeOf(language);
  // English names the month, since readers disagree on whether 03/04 is March or April.
  const month = language === 'en' ? 'short' : '2-digit';
  const whole = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const decimal = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const count = (value: number) => whole.format(value);
  const units: [number, string][] = language === 'zh' ? [[100_000_000, '亿'], [10_000, '万']]
    : language === 'hk' ? [[100_000_000, '億'], [10_000, '萬']]
    : language === 'en' ? [[1_000_000_000, 'B'], [1_000_000, 'M'], [1_000, 'K']]
    : [[1_000_000_000, ' tỷ'], [1_000_000, ' tr'], [1_000, ' k']];
  const parse = (value: string) => {
    const iso = value.replace(' ', 'T');
    // Shop timestamps without an offset are stored in UTC.
    return new Date(/(?:Z|[+-]\d{2}:\d{2})$/.test(iso) ? iso : iso + 'Z');
  };
  return {
    locale, count,
    money: (value: number) => count(value) + '₫',
    shortMoney(value: number) {
      const unit = units.find(([size]) => value >= size);
      return unit ? decimal.format(value / unit[0]) + unit[1] : String(value);
    },
    decimal: (value: number) => decimal.format(value),
    time: (value: string | Date) => (typeof value === 'string' ? parse(value) : value)
      .toLocaleTimeString(locale, { timeZone: SHOP_TIMEZONE, hour: '2-digit', minute: '2-digit', hour12: false }),
    dateTime(value: string) {
      const date = parse(value);
      return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString(locale, {
        timeZone: SHOP_TIMEZONE, day: '2-digit', month, year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
      });
    },
    today: () => new Date().toLocaleDateString(locale, { timeZone: SHOP_TIMEZONE, weekday: 'long', day: 'numeric', month: 'long' }),
    /** Calendar days such as 2026-12-28, without any timezone conversion. */
    day: (value: string) => new Date(value.slice(0, 10) + 'T12:00:00Z')
      .toLocaleDateString(locale, { timeZone: 'UTC', day: '2-digit', month, year: 'numeric' }),
    shortDay: (value: string) => new Date(value.slice(0, 10) + 'T12:00:00Z')
      .toLocaleDateString(locale, { timeZone: 'UTC', day: '2-digit', month }),
    month: (value: string) => language === 'vi' ? `Tháng ${Number(value.slice(5, 7))}, ${value.slice(0, 4)}`
      : new Date(value.slice(0, 10) + 'T12:00:00Z').toLocaleDateString(locale, { timeZone: 'UTC', month: 'long', year: 'numeric' }),
  };
}
