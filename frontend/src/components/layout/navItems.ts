export const NAV_ITEMS = [
  { key: 'home', label: 'Quản lý', icon: 'overview' },
  { key: 'products', label: 'Sản phẩm', icon: 'products' },
  { key: 'assistant', label: 'Trợ lý', icon: 'assistant' },
  { key: 'orders', label: 'Đơn hàng', icon: 'orders' },
  { key: 'shop', label: 'Shop', icon: 'shop' },
] as const;
export type MainTab = typeof NAV_ITEMS[number]['key'];
export const ASSISTANT_LOGO = require('../../../assets/sellerpilot-tab-logo.png');
