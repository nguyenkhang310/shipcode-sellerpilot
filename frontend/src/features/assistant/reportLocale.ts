import type { I18n } from '../../i18n/LanguageProvider';
import type { ReportUnit } from '../../api/types';

/** Reports are saved with Vietnamese labels. Dates are written for the chosen
 * language, labels come from the catalogs, SKUs and product names stay as they are. */
export function reportText(value: string, { tr, t, day }: I18n): string {
  const single = /^Ngày (\d{4}-\d{2}-\d{2})$/.exec(value);
  if (single) return t('Ngày {date}', { date: day(single[1]!) });
  const range = /^(\d{4}-\d{2}-\d{2}) → (\d{4}-\d{2}-\d{2})$/.exec(value);
  if (range) return day(range[1]!) + ' – ' + day(range[2]!);
  return tr(value);
}

export function reportValue(value: number | null, unit: ReportUnit, { count, decimal }: I18n): string {
  if (value === null || !Number.isFinite(value)) return '—';
  return unit === 'vnd' ? count(value) + '\u202F₫' : unit === 'percent' ? decimal(value) + '%' : count(value);
}

export function reportLabel(label: string, { shortDay }: I18n): string {
  if (!/^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2})?$/.test(label)) return label;
  const date = shortDay(label);
  return label.includes('T') ? label.slice(11, 16) + ' · ' + date : date;
}
