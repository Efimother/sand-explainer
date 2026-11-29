// Починка сценария до отправки в браузер. Модель пишет быстро и иногда ошибается в именах:
// значок, которого нет в наборе; место из чужой раскладки; «новый слайд» без единого объекта; взгляд камеры
// на объект, которого нет. Всё это исправляется здесь, а каждое исправление записывается (для замеров качества).

import { ICONS, ICON_ALIASES } from '../public/icons.js';
import { SOLIDS, SOLID_ALIASES } from '../public/solids.js';
import { RIG_NAMES, RIG_ALIASES } from '../public/rigs.js';
import { LAYOUTS, layoutOf, resolveSlot, guessLayout } from '../public/layouts.js';

const LINKS = new Set(['arrow', 'line', 'flow']);
// элементы, которые занимают место на слайде (как PLACED в shapes.js)
const PLACED = new Set(['levels', 'venn', 'pictogram', 'pic', 'icon', 'box', 'card', 'circle', 'text', 'solid', 'param', 'swarm', 'bars', 'chart', 'steps', 'scene', 'stack', 'net', 'scale', 'nest', 'table']);
const typeOf = e => String(e?.t ?? e?.type ?? '').toLowerCase();
const baseId = v => (typeof v === 'string' || typeof v === 'number' ? String(v).split('.')[0] : null);

export const cleanSay = s => String(s).replace(/[*_`#<>]/g, '').replace(/\s+/g, ' ').replace(/^[\s|]+|[\s|]+$/g, '').trim();
// «|» в реплике — смысловая пауза: в голосе — тишина, в субтитрах и истории её нет.
const PAUSE = /\s*\|\s*/g;
export const plainSay = s => s.replace(PAUSE, ' ').replace(/\s+/g, ' ').trim();
export const voiceSay = (s, pause = 0.5) => s.replace(PAUSE, ` <break time="${pause}s" /> `).trim();

export const knownIcon = n => !!(ICONS[n] || ICONS[ICON_ALIASES[n]]);
export const knownSolid = n => !!(SOLIDS[n] || SOLIDS[SOLID_ALIASES[n]] || RIG_NAMES.includes(n) || RIG_NAMES.includes(RIG_ALIASES[n]));
const word = n => String(n || '').toLowerCase().replace(/[-_]+/g, ' ').trim();

export class ScriptNormalizer {
  constructor() {
    this.layout = null;          // раскладка текущего слайда (ключ LAYOUTS) или null — ячейки
    this.slots = new Map();      // место → id объекта на текущем слайде
    this.ids = new Set();        // id объектов на текущем слайде
    this.n = 0;                  // сколько кадров уже прошло
    this.auto = 0;
    this.fixes = [];             // [{ i, msg }]
  }

  /**
   * Кадр от модели → кадр для показа ({ say, h, layout, add, del, clear, focus }) или null, если нет фразы.
   * partial — кадр пришёл не целиком (остальные элементы слайда допишутся): взгляд на ещё не пришедшее не выбрасываем.
   */
  beat(o, { partial = false } = {}) {
    const i = this.n;
    const fix = msg => this.fixes.push({ i, msg });
    const say = typeof o?.say === 'string' ? cleanSay(o.say) : '';
    if (!say) return null;
    this.n++;
    let add = (Array.isArray(o.add) ? o.add : []).filter(e => e && typeof e === 'object').map(e => ({ ...e }));
    const objects = add.filter(e => !LINKS.has(typeOf(e)));
    let layout = typeof o.layout === 'string' ? o.layout.trim().slice(0, 24) : undefined;
    let clear = !!o.clear;

    // «новый слайд» без единого объекта очищал экран и оставлял зрителя перед пустотой
    if ((layout !== undefined || clear) && !objects.length && i > 0) { fix('новый слайд без объектов — оставлен прежний'); layout = undefined; clear = false; }
    // раскладка, которой нет, — подбираем по местам, которые назвала модель
    if (layout && !layoutOf(layout)) {
      const g = guessLayout(objects.map(e => e.slot));
      fix(`раскладка «${layout}» → ${g}`);
      layout = g;
    }
    const lname = layout !== undefined ? layoutOf(layout) || null : undefined;
    const newSlide = i === 0 || clear || (lname !== undefined && lname !== this.layout);
    if (newSlide) {
      this.slots.clear(); this.ids.clear();
      if (lname !== undefined) this.layout = lname;
      else if (i === 0) this.layout = null;
    }
    for (const d of Array.isArray(o.del) ? o.del : []) {
      const id = String(d);
      this.ids.delete(id);
      for (const [s, owner] of this.slots) if (owner === id) this.slots.delete(s);
    }

    add = add.map(e => this.element(e, fix));
    // взгляд камеры — только на то, что есть на слайде (части рисунка «eng.piston» и шаги «s.2» — по объекту целиком)
    let focus = Array.isArray(o.focus) ? o.focus.map(String) : null;
    if (focus && !partial) {
      const bad = focus.filter(f => !this.ids.has(baseId(f)));
      if (bad.length) { fix(`взгляд на несуществующее: ${bad.join(', ')}`); focus = focus.filter(f => this.ids.has(baseId(f))); }
    }
    return {
      say, h: typeof o.h === 'string' ? o.h.trim().slice(0, 28) : '',
      layout: lname === undefined ? undefined : lname || layout,
      add, del: Array.isArray(o.del) ? o.del.map(String) : [], clear, focus,
    };
  }

  /** Элементы, дописанные к уже показанному кадру i (первый слайд приходит частями). */
  late(list, i) {
    const fix = msg => this.fixes.push({ i, msg });
    return (Array.isArray(list) ? list : []).filter(e => e && typeof e === 'object').map(e => this.element({ ...e }, fix));
  }

  /** Есть ли объект на текущем слайде (для стрелок: оба конца уже пришли). */
  has(id) { return this.ids.has(baseId(id)); }

  element(e, fix) {
    let t = typeOf(e);
    if (e.id == null || e.id === '') e.id = `_a${++this.auto}`;
    const id = String(e.id);
    // значок не из набора рисовался пустым кругом — берём силуэт по слову
    if (t === 'icon') {
      const n = word(e.name ?? e.icon);
      if (n && !knownIcon(n)) { fix(`значок «${n}» → силуэт`); e.t = 'pic'; e.q = n; delete e.name; delete e.icon; t = 'pic'; }
    } else if (t === 'solid') {
      const n = word(e.shape ?? e.name);
      if (n && !knownSolid(n)) { fix(`тело «${n}» → силуэт`); e.t = 'pic'; e.q = n; delete e.shape; t = 'pic'; }
    }
    // место на слайде: своё, если оно есть в раскладке и свободно; иначе ближайшее по смыслу.
    // Только если модель сама назвала место: без места страница считает ширину сама (цепочка шагов, столбики).
    const placed = PLACED.has(t) && !(e.orbit && typeof e.orbit === 'object') && e.cell == null && e.slot != null;
    if (placed && this.layout) {
      const own = [...this.slots].find(([, owner]) => owner === id)?.[0];
      if (own) this.slots.delete(own);
      const want = String(e.slot).toLowerCase().trim();
      const got = resolveSlot(this.layout, want, new Set(this.slots.keys()));
      if (got && got !== want) fix(`место «${e.slot}» → «${got}» (${this.layout})`);
      if (got) { e.slot = got; this.slots.set(got, id); }
    }
    this.ids.add(id);
    return e;
  }
}

export { LAYOUTS };
