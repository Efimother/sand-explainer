// Схематичные значки: контуры в сетке 24×24 (SVG-пути). Точки расставляются вдоль линий.

const r2 = n => Math.round(n * 100) / 100;

function gear() {
  const teeth = 8, ro = 9.8, ri = 7.3, w = Math.PI * 2 / teeth;
  let d = '';
  for (let i = 0; i < teeth; i++) {
    const a = i * w - w * 0.27;
    [[ri, a], [ro, a + w * 0.13], [ro, a + w * 0.41], [ri, a + w * 0.54]].forEach(([r, t], k) => {
      d += (i === 0 && k === 0 ? 'M' : 'L') + r2(12 + r * Math.cos(t)) + ' ' + r2(12 + r * Math.sin(t));
    });
  }
  return d + 'Z M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7z';
}

function sun() {
  let d = 'M12 7.3a4.7 4.7 0 1 0 0 9.4a4.7 4.7 0 1 0 0-9.4z';
  for (let i = 0; i < 8; i++) {
    const a = i * Math.PI / 4;
    d += `M${r2(12 + 7.4 * Math.cos(a))} ${r2(12 + 7.4 * Math.sin(a))}L${r2(12 + 10.6 * Math.cos(a))} ${r2(12 + 10.6 * Math.sin(a))}`;
  }
  return d;
}

function star() {
  let d = '';
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 4.4 : 10.3, a = -Math.PI / 2 + i * Math.PI / 5;
    d += (i ? 'L' : 'M') + r2(12 + r * Math.cos(a)) + ' ' + r2(12.7 + r * Math.sin(a));
  }
  return d + 'Z';
}

function atom() {
  let d = 'M12 10.5a1.5 1.5 0 1 0 0 3a1.5 1.5 0 1 0 0-3z';
  for (const deg of [0, 60, 120]) {
    const a = deg * Math.PI / 180, x = 10.3 * Math.cos(a), y = 10.3 * Math.sin(a);
    d += `M${r2(12 - x)} ${r2(12 - y)}a10.3 4 ${deg} 1 0 ${r2(2 * x)} ${r2(2 * y)}a10.3 4 ${deg} 1 0 ${r2(-2 * x)} ${r2(-2 * y)}`;
  }
  return d;
}

export const ICONS = {
  user: 'M12 3a4 4 0 1 0 0 8a4 4 0 1 0 0-8z M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1',
  users: 'M9 4a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7z M2 20v-1a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v1 M16 4.2a3.5 3.5 0 0 1 0 6.6 M18 14.2a5 5 0 0 1 4 4.8v1',
  server: 'M4 3h16a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M4 13h16a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z M6.3 7h1.6 M6.3 17h1.6 M11 7h6.5 M11 17h6.5',
  database: 'M4 6a8 3 0 1 0 16 0a8 3 0 1 0-16 0 M4 6v12a8 3 0 0 0 16 0V6 M4 12a8 3 0 0 0 16 0',
  cloud: 'M7 19a4.6 4.6 0 0 1-.7-9.15A6.3 6.3 0 0 1 18.4 9.7A4.7 4.7 0 0 1 17.6 19z',
  browser: 'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M3 9h18 M5.8 6.5h1.2 M8.8 6.5h1.2 M11.8 6.5h1.2',
  phone: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z M10.5 18.5h3 M10.5 4.6h3',
  laptop: 'M5 4h14a1 1 0 0 1 1 1v10H4V5a1 1 0 0 1 1-1z M4 15l-2.2 4.2h20.4L20 15',
  file: 'M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7z M14 2v5h5 M9 12.5h6 M9 16.5h6',
  folder: 'M3 6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  gear: gear(),
  lock: 'M6 11h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1z M8 11V7.5a4 4 0 0 1 8 0V11 M12 15v2.4',
  key: 'M7.5 12a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9z M10.7 13.3L21 3 M17.6 6.4l3 3 M14.6 9.4l2.4 2.4',
  globe: 'M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20z M2 12h20 M12 2a15 15 0 0 1 0 20 M12 2a15 15 0 0 0 0 20',
  mail: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z M3.3 6.3L12 13l8.7-6.7',
  clock: 'M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20z M12 6.5V12l4 2.5',
  bulb: 'M12 3a6 6 0 0 0-3.9 10.6c.9.8 1.4 1.7 1.4 2.9h5c0-1.2.5-2.1 1.4-2.9A6 6 0 0 0 12 3z M9.5 19h5 M10.5 21.5h3',
  bolt: 'M13 2L4 14h7l-1 8l9-12h-7z',
  chip: 'M7 7h10v10H7z M10 10h4v4h-4z M9.5 3v4 M14.5 3v4 M9.5 17v4 M14.5 17v4 M3 9.5h4 M3 14.5h4 M17 9.5h4 M17 14.5h4',
  brain: 'M12 5.2a3 3 0 0 0-5.6-1.3A3.4 3.4 0 0 0 4 9a3.6 3.6 0 0 0 .4 5.6A3.4 3.4 0 0 0 8 19.6a3 3 0 0 0 4-1.6z M12 5.2a3 3 0 0 1 5.6-1.3A3.4 3.4 0 0 1 20 9a3.6 3.6 0 0 1-.4 5.6a3.4 3.4 0 0 1-3.6 5a3 3 0 0 1-4-1.6 M8 9.5c1.3 0 2.4.8 2.4 2.2 M16 9.5c-1.3 0-2.4.8-2.4 2.2 M8.2 14.8c.9-.5 1.7-.4 2.3.1 M15.8 14.8c-.9-.5-1.7-.4-2.3.1',
  eye: 'M2 12s3.6-7 10-7s10 7 10 7s-3.6 7-10 7S2 12 2 12z M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z',
  search: 'M10.5 3a7.5 7.5 0 1 0 0 15a7.5 7.5 0 1 0 0-15z M21 21l-5.2-5.2',
  cart: 'M2 3h3l2.6 12h11l2.4-8.5H6 M9.3 18.6a1.7 1.7 0 1 0 0 3.4a1.7 1.7 0 1 0 0-3.4z M17.5 18.6a1.7 1.7 0 1 0 0 3.4a1.7 1.7 0 1 0 0-3.4z',
  coin: 'M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20z M15 9c-.6-1.1-1.7-1.6-3-1.6c-1.9 0-3 .9-3 2.3s1.2 2 3 2.3s3 .9 3 2.3s-1.1 2.3-3 2.3c-1.3 0-2.4-.5-3-1.6 M12 5.4v2 M12 16.6v2',
  chart: 'M3 21h18 M5.5 21v-7h3v7 M10.5 21V9h3v12 M15.5 21V4h3v17',
  book: 'M12 6c-2-1.5-5-2-9-2v14c4 0 7 .5 9 2c2-1.5 5-2 9-2V4c-4 0-7 .5-9 2z M12 6v14',
  code: 'M8 6l-6 6l6 6 M16 6l6 6l-6 6 M14 4l-4 16',
  check: 'M4 12.5l5.5 5.5L20 6.5',
  cross: 'M5 5l14 14 M19 5L5 19',
  question: 'M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20z M9 9.3a3 3 0 1 1 4.6 2.5c-.9.6-1.6 1.2-1.6 2.4 M12 16.6v1.2',
  warning: 'M12 3L2 20h20z M12 9.5v5 M12 16.6v1.2',
  home: 'M3 11l9-8l9 8 M5 9.3V21h14V9.3 M10 21v-6h4v6',
  sun: sun(),
  atom: atom(),
  drop: 'M12 2.5c-3.5 4.5-6.5 8-6.5 11.5a6.5 6.5 0 0 0 13 0c0-3.5-3-7-6.5-11.5z',
  flame: 'M12 2c1 3.5 5.5 6 5.5 11.5a5.5 5.5 0 0 1-11 0c0-2.2 1-4 2.3-5.2c.3 1.6 1 2.6 2 3.2c-.4-3.2.2-6.5 1.2-9.5z',
  battery: 'M3 8h15a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z M22 10.5v3 M5.5 10.5v3 M8.5 10.5v3 M11.5 10.5v3',
  wifi: 'M2 9a15 15 0 0 1 20 0 M5.5 12.6a10 10 0 0 1 13 0 M9 16.2a5 5 0 0 1 6 0 M11.3 19.6h1.4',
  robot: 'M6 8h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z M12 8V4.4 M10.6 3.6h2.8 M8.5 12.2v2.2 M15.5 12.2v2.2 M9 17.3h6 M2 12.5v3 M22 12.5v3',
  rocket: 'M12 2c3.5 2.5 5 6.5 5 10.5V17H7v-4.5C7 8.5 8.5 4.5 12 2z M7 13l-3.5 3.5V20L7 17 M17 13l3.5 3.5V20L17 17 M10 19.5l2 3l2-3 M12 8a1.6 1.6 0 1 0 0 3.2a1.6 1.6 0 1 0 0-3.2z',
  heart: 'M12 21C5 15.5 2.5 12 2.5 8.5A5 5 0 0 1 12 6a5 5 0 0 1 9.5 2.5C21.5 12 19 15.5 12 21z',
  star: star(),
  leaf: 'M4.5 19.5C4.5 10 10 4 20 4c0 10-5.5 15.5-15.5 15.5z M4.5 19.5L14 10',
  building: 'M5 21V4h10v17 M15 9h4v12 M3 21h18 M8 8h1.6 M11 8h1.6 M8 12h1.6 M11 12h1.6 M8 16h1.6 M11 16h1.6',
  shield: 'M12 2.5l8 3v6c0 5-3.5 8.5-8 10c-4.5-1.5-8-5-8-10v-6z M8.5 12l2.5 2.5l4.5-5',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  message: 'M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-9l-5 4v-4H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M7.5 9h9 M7.5 12.5h6',
  truck: 'M2 6h11v10H2z M13 9h4.5l3.5 3.5V16h-8 M6 16.5a2 2 0 1 0 0 4a2 2 0 1 0 0-4z M17 16.5a2 2 0 1 0 0 4a2 2 0 1 0 0-4z',
  box: 'M12 2.5l9 4.5v10l-9 4.5l-9-4.5V7z M3 7l9 4.5l9-4.5 M12 11.5v10',
  magnet: 'M5 4v8a7 7 0 0 0 14 0V4h-4v8a3 3 0 0 1-6 0V4z M5 8h4 M15 8h4',
  plug: 'M9 2v5 M15 2v5 M6 7h12v4a6 6 0 0 1-12 0z M12 17v5',
};

// Модель иногда называет значок по-своему — приводим к тому, что есть.
export const ICON_ALIASES = {
  person: 'user', human: 'user', client: 'user', people: 'users', group: 'users', team: 'users',
  computer: 'laptop', pc: 'laptop', desktop: 'laptop', monitor: 'laptop', screen: 'laptop',
  smartphone: 'phone', mobile: 'phone', app: 'phone',
  db: 'database', storage: 'database', data: 'database',
  internet: 'globe', web: 'globe', world: 'globe', earth: 'globe', network: 'globe', site: 'browser', website: 'browser', window: 'browser', page: 'browser',
  document: 'file', doc: 'file', text: 'file', paper: 'file',
  settings: 'gear', cog: 'gear', process: 'gear', engine: 'gear',
  email: 'mail', letter: 'mail', envelope: 'mail',
  time: 'clock', timer: 'clock', watch: 'clock',
  idea: 'bulb', lamp: 'bulb', light: 'bulb', lightbulb: 'bulb',
  lightning: 'bolt', energy: 'bolt', electricity: 'bolt', power: 'bolt', zap: 'bolt',
  cpu: 'chip', processor: 'chip', gpu: 'chip', memory: 'chip',
  ai: 'brain', mind: 'brain', model: 'brain',
  view: 'eye', see: 'eye', magnifier: 'search', find: 'search', zoom: 'search',
  shop: 'cart', store: 'cart', basket: 'cart', buy: 'cart',
  money: 'coin', dollar: 'coin', cash: 'coin', price: 'coin', bank: 'building', wallet: 'coin',
  graph: 'chart', bars: 'chart', stats: 'chart', analytics: 'chart',
  ok: 'check', done: 'check', yes: 'check', success: 'check',
  x: 'cross', no: 'cross', error: 'cross', close: 'cross', fail: 'cross',
  help: 'question', unknown: 'question', alert: 'warning', danger: 'warning', attention: 'warning',
  house: 'home', water: 'drop', liquid: 'drop', fire: 'flame', heat: 'flame',
  robot2: 'robot', bot: 'robot', agent: 'robot', launch: 'rocket', ship: 'rocket',
  love: 'heart', health: 'heart', favorite: 'star', plant: 'leaf', tree: 'leaf', nature: 'leaf', eco: 'leaf',
  company: 'building', factory: 'building', office: 'building', city: 'building',
  security: 'shield', protect: 'shield', safe: 'shield', chain: 'link', url: 'link', connection: 'link',
  chat: 'message', comment: 'message', speech: 'message', sms: 'message',
  delivery: 'truck', car: 'truck', transport: 'truck', package: 'box', cube: 'box', container: 'box', block: 'box',
  socket: 'plug', api: 'plug', connect: 'plug', signal: 'wifi', wireless: 'wifi', radio: 'wifi',
  moon: 'sun', day: 'sun', molecule: 'atom', physics: 'atom', science: 'atom', password: 'key', secret: 'key', private: 'lock',
  program: 'code', script: 'code', dev: 'code', library: 'book', docs: 'book', learn: 'book', charge: 'battery',
};
