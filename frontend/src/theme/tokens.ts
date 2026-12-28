// One warm accent carries actions and selection. Everything else is neutral.
export const BRAND = {
  orange: '#FF8F2E',
  onOrange: '#241204',
  orangeInk: '#AD4A08',
  orangeSoft: '#FFF0E1',
};
export const DARK_BRAND: typeof BRAND = {
  orange: '#FF9A3D',
  onOrange: '#241204',
  orangeInk: '#FFAE66',
  orangeSoft: '#33241A',
};

export const LIGHT_IOS = {
  bg: '#F3F3F6',
  card: '#FFFFFF',
  raised: '#F4F4F7',
  label: '#17181B',
  secondary: '#62656E',
  tertiary: '#A8ABB4',
  separator: '#E8E8ED',
  fill: '#E8E8ED',
  green: '#1C7A52',
  greenSoft: '#E5F4EC',
  amber: '#8F5E0E',
  amberSoft: '#FCF1DB',
  blue: '#2C66A8',
  blueSoft: '#E8F0FA',
  red: '#BE362E',
  redSoft: '#FCECEA',
  scrim: '#0C0D1055',
  bubble: '#E6E6EC',
  lifted: '#FFFFFF',
};

export const DARK_IOS: typeof LIGHT_IOS = {
  bg: '#0B0B0D',
  card: '#1B1B1F',
  raised: '#26262B',
  label: '#F6F6F8',
  secondary: '#A7A9B2',
  tertiary: '#6E707A',
  separator: '#2F2F35',
  fill: '#2C2C32',
  green: '#7BD9AC',
  greenSoft: '#183026',
  amber: '#ECC27B',
  amberSoft: '#352A17',
  blue: '#93C0EF',
  blueSoft: '#1A2A3C',
  red: '#FF9188',
  redSoft: '#3A2020',
  scrim: '#00000099',
  bubble: '#2C2C32',
  lifted: '#46464E',
};

// The conversation reads like paper by day: warm page, white sheets, soft ink. At night it is plain black and grey.
export const LIGHT_PAPER: typeof LIGHT_IOS = {
  ...LIGHT_IOS,
  bg: '#FAF9F5', card: '#FFFFFF', raised: '#F3F1EA', label: '#1F1E1A', secondary: '#6B6962', tertiary: '#A9A69C',
  separator: '#E6E3D9', fill: '#ECE9E0', bubble: '#F0EDE4',
};
export const DARK_PAPER: typeof LIGHT_IOS = {
  ...DARK_IOS,
  bg: '#111112', card: '#212122', raised: '#2C2C2E', label: '#F4F4F5', secondary: '#A8A8AC', tertiary: '#75757A',
  separator: '#323234', fill: '#38383A', bubble: '#28282A', lifted: '#4A4A4D',
};
