// Раскладки слайдов: модель называет раскладку и место (slot), а где оно на экране — решает приложение.
// Общий модуль без зависимостей от страницы: им пользуются и shapes.js (размещение), и сервер (починка сценария).
// Сетка 4 колонки × 2 ряда; место = колонка, ряд, ширина в колонках, на оба ряда или нет.

const L = (col, row, span = 1, tall = false) => ({ col, row, span, tall });
const PROCESS = { 1: L(0, 0), 2: L(1, 0), 3: L(2, 0), 4: L(3, 0), d1: L(0, 1), d2: L(1, 1), d3: L(2, 1), d4: L(3, 1) };
const COMPARE = { a: L(0, 0, 2), b: L(2, 0, 2), a1: L(0, 1, 2), b1: L(2, 1, 2) };

export const LAYOUTS = {
  process: PROCESS,                                                    // шаги слева направо, детали под ними
  timeline: PROCESS,                                                   // вехи по времени
  chain: { 1: L(0, 0), 2: L(1, 1), 3: L(2, 0), 4: L(3, 1), d1: L(0, 1), d2: L(1, 0), d3: L(2, 1), d4: L(3, 0) },   // причины зигзагом
  cycle: { 1: L(1, 0, 2), 2: L(3, 1), 3: L(1, 1, 2), 4: L(0, 1), n1: L(0, 0), n2: L(3, 0) },                       // круговорот
  compare: COMPARE,                                                    // две колонки
  'before-after': { before: L(0, 0, 2), after: L(2, 0, 2), b1: L(0, 1, 2), a1: L(2, 1, 2) },
  hero: { h: L(1, 0, 2, true), c1: L(0, 0), c2: L(3, 0), c3: L(0, 1), c4: L(3, 1) },                               // предмет и выноски
  zoom: { whole: L(0, 0, 1, true), part: L(1, 0, 2, true), n1: L(3, 0), n2: L(3, 1) },                             // целое и деталь крупно
  focus: { main: L(0, 0, 2, true), 1: L(2, 0, 2), 2: L(2, 1, 2) },                                                 // главный объект и две карточки
  tree: { root: L(1, 0, 2), 1: L(0, 1), 2: L(1, 1), 3: L(2, 1), 4: L(3, 1), n1: L(0, 0), n2: L(3, 0) },           // иерархия
  big: { main: L(0, 0, 4), 1: L(0, 1), 2: L(1, 1), 3: L(2, 1), 4: L(3, 1) },                                       // главная цифра или вывод
};

export const LAYOUT_ALIASES = {
  // модель иногда называет раскладкой сам элемент — такие крупные элементы идут на всю ширину
  venn: 'big', pyramid: 'big', funnel: 'big', levels: 'big', pictogram: 'big', bars: 'big', chart: 'big', graph: 'big', stats: 'big',
  hub: 'hero', spokes: 'hero', steps: 'process', history: 'timeline', versus: 'compare', vs: 'compare', anatomy: 'hero', parts: 'hero',
  causes: 'chain', loop: 'cycle', hierarchy: 'tree', number: 'big', stat: 'big', beforeafter: 'before-after',
};

/** Имя раскладки → её ключ в LAYOUTS или null. */
export const layoutOf = name => { const n = String(name || '').toLowerCase().trim(); return LAYOUTS[n] ? n : LAYOUT_ALIASES[n] || null; };

// Модель путает имена мест разных раскладок: «main» в hero, «1» в compare, «c1» в process.
// Для каждого чужого имени — кандидаты в порядке близости по смыслу (главное место, детали, заметки).
const MAIN = ['main', 'h', 'whole', 'root', 'before', 'a', '1'];
const SECOND = ['part', 'after', 'b', '2'];
const NOTES = ['n1', 'n2', 'c1', 'c2', 'c3', 'c4', 'd1', 'd2', 'd3', 'd4', 'a1', 'b1', '1', '2', '3', '4'];
const SLOT_ALIASES = {
  main: MAIN, h: MAIN, whole: MAIN, root: MAIN, before: MAIN, a: MAIN,
  part: SECOND, after: SECOND, b: SECOND,
  1: ['1', 'c1', 'a', 'n1', 'd1', 'main'], 2: ['2', 'c2', 'b', 'n2', 'd2'], 3: ['3', 'c3', 'a1', 'd3'], 4: ['4', 'c4', 'b1', 'd4'],
  c1: ['c1', '1', 'n1', 'd1', 'a1'], c2: ['c2', '2', 'n2', 'd2', 'b1'], c3: ['c3', '3', 'd3', 'a1'], c4: ['c4', '4', 'd4', 'b1'],
  n1: ['n1', 'c1', '1', 'd1', 'a1'], n2: ['n2', 'c2', '2', 'd2', 'b1'],
  d1: ['d1', 'a1', 'c3', 'n1', '1'], d2: ['d2', 'b1', 'c4', 'n2', '2'], d3: ['d3', 'c3', '3'], d4: ['d4', 'c4', '4'],
  a1: ['a1', 'b1', 'd1', 'c3', 'n1'], b1: ['b1', 'a1', 'd2', 'c4', 'n2'],
};

/**
 * Место для элемента в раскладке: своё, если оно есть и свободно; иначе ближайшее по смыслу свободное;
 * иначе первое свободное в порядке раскладки. used — множество уже занятых мест слайда. Возвращает имя места или null.
 */
export function resolveSlot(layoutName, slot, used = new Set()) {
  const lay = LAYOUTS[layoutOf(layoutName)];
  if (!lay) return null;
  const s = String(slot ?? '').toLowerCase().trim();
  if (s && lay[s] && !used.has(s)) return s;
  for (const c of SLOT_ALIASES[s] || []) if (lay[c] && !used.has(c)) return c;
  const order = Object.keys(lay);
  // главное место — только тому, кто просил главное; заметки и детали заполняются по порядку
  const wantsMain = MAIN.includes(s);
  for (const c of order) if (!used.has(c) && (wantsMain || !MAIN.includes(c) || order.length <= 3)) return c;
  for (const c of order) if (!used.has(c)) return c;
  return null;
}

/** Какая раскладка лучше всего подходит под набор мест, если модель назвала несуществующую. */
export function guessLayout(slots) {
  const want = slots.map(s => String(s ?? '').toLowerCase().trim()).filter(Boolean);
  let best = null, bestScore = -1;
  for (const [name, lay] of Object.entries(LAYOUTS)) {
    const score = want.filter(s => lay[s]).length;
    if (score > bestScore) { best = name; bestScore = score; }
  }
  return bestScore > 0 ? best : 'focus';
}
