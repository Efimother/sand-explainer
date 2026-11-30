// Элемент сценария → песчинки (фигуры, стрелки, заливки, объёмные тела) + обычные текстовые надписи поверх.
// Координаты холста: 100×56, (0,0) — левый верхний угол. Одна единица холста = 1% ширины экрана.
// Точка (8 чисел): x, y, плотность, задержка появления, вид (0 место · 1 поток · 2 рой), u, размер, z.
import { ICONS, ICON_ALIASES } from './icons.js';
import { SOLIDS, SOLID_ALIASES, compileExpr } from './solids.js';
import { field } from './engine.js';
import { makeRig } from './rigs.js';
import { readyForm, rasterForm } from './forms.js';
import { readyIcon, loadIconByWord } from './packs.js';
import { prepareSvg, toPart } from './svgscene.js';
import { LAYOUTS, layoutOf } from './layouts.js';
export { LAYOUTS, layoutOf };

const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const num = (v, d) => (Number.isFinite(+v) && v !== null && v !== '' ? +v : d);
const str = v => (v == null ? '' : String(v).trim());
const pick = arr => arr[Math.random() * arr.length | 0];
const DEG = Math.PI / 180;

// Кегль надписей в единицах холста (он же — в CSS через переменную --fs).
export const FS = {
  name: 1.62, sub: 1.26, arrow: 1.32, title: 1.4, row: 1.24, zone: 1.06, num: 1.3, val: 1.28,
  't-s': 1.5, 't-m': 2.15, 't-l': 3.1, 't-xl': 4.3,
};
const UI_FONT = '"Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,"Helvetica Neue",Arial,sans-serif';
const MONO_FONT = '"Cascadia Code","Cascadia Mono",Consolas,ui-monospace,monospace';
const WEIGHT = { name: 600, sub: 400, arrow: 500, title: 600, row: 400, zone: 600, num: 600, val: 600, 't-s': 500, 't-m': 600, 't-l': 650, 't-xl': 700 };

const mcv = document.createElement('canvas').getContext('2d');
/** Ширина надписи в единицах холста */
function measure(text, kind, mono = false) {
  mcv.font = `${WEIGHT[kind] || 500} 100px ${mono ? MONO_FONT : UI_FONT}`;
  const lines = String(text).split('\n');
  return Math.max(...lines.map(l => mcv.measureText(l).width)) / 100 * FS[kind];
}

class Geo {
  constructor() { this.a = []; this.flow = null; this.swarm = null; this.emit = null; this.xf = null; this.live = null; this.labels = []; }
  dot(x, y, b = 1, d = 0, size = 1, kind = 0, u = 0, z = 0) { this.a.push(x, y, b, d, kind, u, size, z); }
  /** Надпись: kind — стиль (см. FS), anchor — c | l | r, d — задержка появления */
  label(x, y, text, kind, { anchor = 'c', d = 0.3, mono = false, cls = '', n = null, fit = 0 } = {}) {
    text = str(text);
    if (!text && n == null) return 0;
    let scale = 1;
    const w = measure(text, kind, mono);
    if (fit && w > fit) scale = Math.max(0.72, fit / w);
    this.labels.push({ x, y, text, kind, anchor, d, mono, cls, n, scale });
    return w * scale;
  }
  get n() { return this.a.length / 8; }
  finish() { return { pts: new Float32Array(this.a), n: this.n, flow: this.flow, swarm: this.swarm, emit: this.emit, xf: this.xf, live: this.live }; }
}

// ───────── линии и заливки ─────────

/** Точки вдоль ломаной через равные промежутки. Возвращает { pts: [x,y,…], len } */
function resample(poly, step) {
  const out = [];
  let acc = 0, next = 0;
  for (let i = 1; i < poly.length; i++) {
    const [x0, y0] = poly[i - 1], [x1, y1] = poly[i];
    const seg = Math.hypot(x1 - x0, y1 - y0);
    if (seg <= 1e-9) continue;
    while (next <= acc + seg) {
      const t = (next - acc) / seg;
      out.push(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
      next += step;
    }
    acc += seg;
  }
  return { pts: out, len: acc };
}

/** Линия из песка: валик вдоль ломаной. dash — [штрих, пробел]. */
function stroke(geo, poly, { step = 0.2, rows = 3, jitter = 0.13, b = 1, d0 = 0, dSpread = 0.35, dAlong = 0, size = 1, dash = null } = {}) {
  const { pts } = resample(poly, step);
  const n = pts.length / 2;
  const period = dash ? dash[0] + dash[1] : 0;
  for (let i = 0; i < n; i++) {
    if (dash && ((i * step) % period) > dash[0]) continue;
    for (let r = 0; r < rows; r++) {
      const a = Math.random() * 6.2832, q = Math.sqrt(Math.random()) * jitter;
      geo.dot(pts[i * 2] + Math.cos(a) * q, pts[i * 2 + 1] + Math.sin(a) * q,
        b * (0.8 + Math.random() * 0.2), d0 + Math.random() * dSpread + (n > 1 ? i / (n - 1) : 0) * dAlong, size * (0.85 + Math.random() * 0.3));
    }
  }
}

function roundRect(x, y, w, h, r) {
  const p = [];
  const arc = (cx, cy, a0) => { for (let i = 0; i <= 8; i++) { const a = a0 + (i / 8) * Math.PI / 2; p.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } };
  arc(x + w - r, y + r, -Math.PI / 2);
  arc(x + w - r, y + h - r, 0);
  arc(x + r, y + h - r, Math.PI / 2);
  arc(x + r, y + r, Math.PI);
  p.push(p[0]);
  return p;
}

function circlePoly(cx, cy, r) {
  const p = [], n = Math.max(32, Math.round(r * 10));
  for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI * 2 - Math.PI / 2; p.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return p;
}

function bezier(p0, c, p1, n = 48) {
  const p = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, m = 1 - t;
    p.push([m * m * p0.x + 2 * m * t * c.x + t * t * p1.x, m * m * p0.y + 2 * m * t * c.y + t * t * p1.y]);
  }
  return p;
}

/** Заливка песком. inside(x, y) → попадает ли точка в фигуру; delayAt(x, y) → задержка появления. */
function fill(geo, x0, y0, x1, y1, { step = 0.5, b = 0.5, inside = null, delayAt = null, size = 0.9 } = {}) {
  for (let y = y0 + step / 2; y < y1; y += step) {
    for (let x = x0 + step / 2; x < x1; x += step) {
      const px = x + (Math.random() - 0.5) * step * 0.8, py = y + (Math.random() - 0.5) * step * 0.8;
      if (inside && !inside(px, py)) continue;
      geo.dot(px, py, b * (0.6 + Math.random() * 0.4), delayAt ? delayAt(px, py) : Math.random() * 0.5, size * (0.8 + Math.random() * 0.4));
    }
  }
}

function arrowHead(geo, tip, ux, uy, d0 = 0.5, len = 2.3) {
  for (const sg of [-1, 1]) {
    const ca = Math.cos(0.47 * sg), sa = Math.sin(0.47 * sg);
    const bx = -(ux * ca - uy * sa), by = -(ux * sa + uy * ca);
    stroke(geo, [[tip.x, tip.y], [tip.x + bx * len, tip.y + by * len]], { step: 0.15, rows: 3, jitter: 0.09, d0, dSpread: 0.2 });
  }
}

// ───────── SVG-пути (значки и произвольные кривые) ─────────

let svgPath = null;
function samplePath(d, step) {
  if (!svgPath) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', '0'); svg.setAttribute('height', '0');
    svg.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden';
    svgPath = document.createElementNS(NS, 'path');
    svg.appendChild(svgPath);
    document.body.appendChild(svg);
  }
  svgPath.setAttribute('d', d);
  let len = 0;
  try { len = svgPath.getTotalLength(); } catch { return []; }
  if (!Number.isFinite(len) || len <= 0) return [];
  const n = Math.min(6000, Math.max(1, Math.round(len / step)));
  const out = [];
  for (let i = 0; i <= n; i++) { const q = svgPath.getPointAtLength(len * i / n); out.push(q.x, q.y); }
  return out;
}

const iconCache = new Map();
function iconPoints(name) {
  const key = ICONS[name] ? name : ICON_ALIASES[name];
  if (!key || !ICONS[key]) return null;
  if (!iconCache.has(key)) iconCache.set(key, samplePath(ICONS[key], 0.36));
  return iconCache.get(key);
}

// ───────── привязка стрелок ─────────
// Границы элемента: центр и отступы до краёв { cx, cy, l, r, t, b } либо круг { cx, cy, rad }.

const rectB = (cx, cy, hw, hh, extraBottom = 0) => ({ cx, cy, l: hw, r: hw, t: hh, b: hh + extraBottom });

function endpoint(ref, resolve) {
  if (Array.isArray(ref) && ref.length >= 2 && Number.isFinite(+ref[0]) && Number.isFinite(+ref[1])) return { cx: +ref[0], cy: +ref[1], rad: 0, isEl: false };
  if (ref && typeof ref === 'object' && Number.isFinite(+ref.x) && Number.isFinite(+ref.y)) return { cx: +ref.x, cy: +ref.y, rad: 0, isEl: false };
  if (typeof ref === 'string' || typeof ref === 'number') { const b = resolve(String(ref)); if (b) return { ...b, isEl: true }; }
  return null;
}

/** Точка на границе элемента в сторону цели */
function anchor(B, toward) {
  const dx = toward.x - B.cx, dy = toward.y - B.cy, len = Math.hypot(dx, dy);
  if (len < 1e-6) return { x: B.cx, y: B.cy };
  let t;
  if (B.rad != null) t = B.rad / len;
  else t = Math.min((dx > 0 ? B.r : B.l) / Math.max(Math.abs(dx), 1e-6), (dy > 0 ? B.b : B.t) / Math.max(Math.abs(dy), 1e-6));
  t = Math.min(t, 0.9);                              // не дальше, чем почти до цели — если элементы стоят вплотную
  return { x: B.cx + dx * t, y: B.cy + dy * t };
}

// ───────── расстановка без наложений ─────────

const AREA = { x0: 2.5, y0: 5, x1: 97.5, y1: 48.5 };
const MOVABLE = ['icon', 'box', 'card', 'circle', 'text', 'solid'];
// Куда пробовать сдвинуть элемент, от ближнего к дальнему.
const OFFSETS = (() => {
  const o = [];
  for (let dy = -38; dy <= 38; dy += 2) for (let dx = -66; dx <= 66; dx += 3) if (dx || dy) o.push([dx, dy, Math.hypot(dx, dy * 1.3)]);
  return o.sort((a, b) => a[2] - b[2]);
})();
const toRect = (b, pad = 0) => (b.rad != null
  ? { x0: b.cx - b.rad - pad, y0: b.cy - b.rad - pad, x1: b.cx + b.rad + pad, y1: b.cy + b.rad + pad }
  : { x0: b.cx - b.l - pad, y0: b.cy - b.t - pad, x1: b.cx + b.r + pad, y1: b.cy + b.b + pad });
const hit = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0;
const shifted = (r, dx, dy) => ({ x0: r.x0 + dx, y0: r.y0 + dy, x1: r.x1 + dx, y1: r.y1 + dy });
const within = (r, a) => r.x0 >= a.x0 && r.x1 <= a.x1 && r.y0 >= a.y0 && r.y1 <= a.y1;

// ───────── элементы ─────────

/** Возвращает { geo, labels, bounds, rects, … } или null, если нарисовать нельзя.
 *  resolve(id) → границы уже стоящего элемента; free(rect) → свободно ли это место на экране. */
let fillCtx = null;
/** Точки внутри замкнутого SVG-пути (координаты пути), с шагом step. */
function fillPath(d, x0, y0, x1, y1, step) {
  fillCtx ||= document.createElement('canvas').getContext('2d');
  let path; try { path = new Path2D(d); } catch { return []; }
  const out = [];
  for (let y = y0 + step / 2; y < y1; y += step) for (let x = x0 + step / 2; x < x1; x += step) {
    if (fillCtx.isPointInPath(path, x, y, 'evenodd')) out.push(x + (Math.random() - 0.5) * step * 0.7, y + (Math.random() - 0.5) * step * 0.7);
  }
  return out;
}

export function buildElement(el, resolve, free = () => true, pathClear = () => true) {
  const geo = new Geo();
  const rects = [];           // дополнительные занятые места (подписи)
  const t = str(el.t || el.type).toLowerCase();
  const x = clamp(num(el.x, 50), 2, 98), y = clamp(num(el.y, 26), 2, 54);
  const label = str(el.label), sub = str(el.sub);
  let bounds, moving = false, extent = 6;
  // Элемент стоит в своей ячейке экрана (_w × _h) и за её края не выходит.
  const BW = num(el._w, 0), BH = num(el._h, 0);
  const capW = BW ? BW - 2 : 26;                                   // ширина подписей
  const lim = (v, max) => (BW ? Math.max(3, Math.min(v, max)) : v);

  // Подписи под объектом: название и пояснение. Если под ним занято — ставим над ним (above — верх объекта).
  const captions = (cx, top, fitName = capW, fitSub = capW, above = null) => {
    const lwN = label ? Math.min(measure(label, 'name'), fitName) : 0, lwS = sub ? Math.min(measure(sub, 'sub'), fitSub) : 0;
    const lw = Math.max(lwN, lwS), h = (label ? 2.05 : 0) + (sub ? 1.7 : 0);
    if (!lw) return top;
    let y0 = top;
    const rectAt = t0 => ({ x0: cx - lw / 2 - 0.3, y0: t0 - 1.1, x1: cx + lw / 2 + 0.3, y1: t0 + h - 0.5 });
    if (above != null && !free(rectAt(top)) && free(rectAt(above - h - 0.4))) y0 = above - h - 0.4;
    let by = y0;
    if (label) { geo.label(cx, by, label, 'name', { fit: fitName }); by += 2.05; }
    if (sub) { geo.label(cx, by - (label ? 0 : 0.2), sub, 'sub', { d: 0.45, fit: fitSub }); by += 1.7; }
    rects.push(rectAt(y0));
    return y0 === top ? by : top;
  };

  if (t === 'icon') {
    const s = lim(clamp(num(el.s ?? el.size, 10), 5, 22), Math.min(BH - 9, BW - 6)), k = s / 24;
    const pts = iconPoints(str(el.name).toLowerCase());
    if (pts) {
      for (let i = 0; i < pts.length; i += 2) for (let r = 0; r < 3; r++) {
        const a = Math.random() * 6.2832, q = Math.sqrt(Math.random()) * 0.13;
        geo.dot(x + (pts[i] - 12) * k + Math.cos(a) * q, y + (pts[i + 1] - 12) * k + Math.sin(a) * q, 0.8 + Math.random() * 0.2, Math.random() * 0.4, 0.85 + Math.random() * 0.3);
      }
    } else {
      stroke(geo, circlePoly(x, y, s * 0.42));
    }
    const by = captions(x, y + s / 2 + 1.9);
    bounds = rectB(x, y, s / 2 + 0.9, s / 2 + 0.9, by - (y + s / 2 + 0.9) - 0.6);
    extent = s / 2;

  } else if (t === 'box' || t === 'zone') {
    const zone = t === 'zone';
    const w = zone ? clamp(num(el.w, 34), 8, 96) : lim(clamp(num(el.w, BW ? BW - 4 : 22), 8, 96), BW - 3);
    const h = zone ? clamp(num(el.h, 26), 5, 50) : lim(clamp(num(el.h, 10), 5, 50), BH - 4);
    const poly = roundRect(x - w / 2, y - h / 2, w, h, Math.min(zone ? 2.4 : 1.8, h / 4, w / 4));
    if (zone) {
      // Зона — «где это происходит»: редкий светлый контур, название в углу.
      stroke(geo, poly, { step: 0.42, rows: 1, jitter: 0.07, b: 0.6, dSpread: 0.6, size: 0.9 });
      if (label) geo.label(x - w / 2 + 1.5, y - h / 2 + 1.7, label, 'zone', { anchor: 'l', d: 0.2 });
    } else {
      stroke(geo, poly);
      if (el.fill) fill(geo, x - w / 2 + 0.5, y - h / 2 + 0.5, x + w / 2 - 0.5, y + h / 2 - 0.5, { b: 0.42 });
      if (label) geo.label(x, y - (sub ? 0.95 : 0), label, 'name', { fit: w - 2.4 });
      if (sub) geo.label(x, y + (label ? 1.25 : 0), sub, 'sub', { d: 0.45, fit: w - 2.4 });
    }
    bounds = rectB(x, y, w / 2 + 0.8, h / 2 + 0.8);
    extent = Math.max(w, h) / 2;

  } else if (t === 'card') {
    // Карточка: заголовок и строки с конкретными данными.
    const rows = (Array.isArray(el.rows) ? el.rows : []).map(str).filter(Boolean).slice(0, 5);
    const title = str(el.title) || label;
    const w = lim(clamp(num(el.w, BW ? BW - 3 : 24), 12, 90), BW - 3);
    const headH = title ? 3.3 : 0.9, rowH = 2.3;
    const h = headH + rows.length * rowH + (rows.length ? 1.1 : 0.4);
    const top = y - h / 2, left = x - w / 2;
    stroke(geo, roundRect(left, top, w, h, Math.min(1.5, h / 4)));
    if (title) geo.label(x, top + 1.75, title, 'title', { fit: w - 2.4 });
    if (title && rows.length) stroke(geo, [[left + 1, top + headH], [left + w - 1, top + headH]], { step: 0.36, rows: 1, jitter: 0.05, b: 0.6, d0: 0.25 });
    rows.forEach((r, i) => geo.label(left + 1.6, top + headH + 1.35 + i * rowH, r, 'row', { anchor: 'l', mono: !!el.mono, d: 0.4 + i * 0.12, fit: w - 3 }));
    bounds = rectB(x, y, w / 2 + 0.8, h / 2 + 0.8);

  } else if (t === 'circle' || t === 'node') {
    const node = t === 'node';
    const r = node ? 2.3 : lim(clamp(num(el.r, 6), 1.6, 25), Math.min((BH - 9) / 2, (BW - 4) / 2));
    const sideFit = num(el._fit, 30);
    stroke(geo, circlePoly(x, y, r), node ? { step: 0.18 } : {});
    if (el.fill) fill(geo, x - r, y - r, x + r, y + r, { b: 0.5, inside: (px, py) => (px - x) ** 2 + (py - y) ** 2 < (r - 0.3) ** 2 });
    let extra = 0;
    if (node) {
      if (el.broken) {                                              // сломанный шаг — крест поверх узла
        const q = r * 0.95;
        stroke(geo, [[x - q, y - q], [x + q, y + q]], { step: 0.16, rows: 3, jitter: 0.08, d0: 0.6, dAlong: 0.25 });
        stroke(geo, [[x + q, y - q], [x - q, y + q]], { step: 0.16, rows: 3, jitter: 0.08, d0: 0.85, dAlong: 0.25 });
      }
      geo.label(x, y, el.broken ? '' : String(el.num ?? ''), 'num', { d: 0.2 });
      if (el.side === 'r') {         // подписи справа — для вертикальной цепочки
        let lw = 0;
        if (label) lw = geo.label(x + r + 1.4, y - (sub ? 0.85 : 0), label, 'name', { anchor: 'l', fit: sideFit });
        if (sub) lw = Math.max(lw, geo.label(x + r + 1.4, y + (label ? 1.1 : 0), sub, 'sub', { anchor: 'l', d: 0.45, fit: sideFit }));
        if (lw) rects.push({ x0: x + r + 1, y0: y - 2.1, x1: x + r + 1.8 + lw, y1: y + 2.1 });
      } else {
        extra = captions(x, y + r + 1.8, num(el._fit, 22), num(el._fit, 24)) - (y + r + 0.8) - 0.5;
      }
    } else if (r >= 5.5) {
      if (label) geo.label(x, y - (sub ? 0.95 : 0), label, 'name', { fit: r * 1.75 });
      if (sub) geo.label(x, y + (label ? 1.25 : 0), sub, 'sub', { d: 0.45, fit: r * 1.75 });
    } else {
      extra = captions(x, y + r + 1.9) - (y + r + 0.8) - 0.6;
    }
    bounds = extra > 0 ? rectB(x, y, r + 0.8, r + 0.8, extra) : { cx: x, cy: y, rad: r + 0.8 };
    extent = r;

  } else if (t === 'solid') {
    // Объёмное тело из песка: вращается, его дальняя сторона прозрачнее ближней.
    const shape = str(el.shape || el.name).toLowerCase();
    const key = SOLIDS[shape] ? shape : SOLIDS[SOLID_ALIASES[shape]] ? SOLID_ALIASES[shape] : 'sphere';
    // без явного размера тело занимает своё место целиком: в большой ячейке оно крупнее
    const s = lim(clamp(num(el.s ?? el.size, BW ? Math.min(BH - 10, BW - 6, 26) : 13), 4, el._free ? 60 : 36), Math.min(BH - 9, BW - 5)), R = s / 2;
    // Фигура на костях (человек, птица, машина): песчинки каждый кадр идут за своими костями.
    const rig = makeRig(shape, el.action ?? el.motion, clamp(R / 7, 0.6, 1.7));
    const S = rig ? {} : SOLIDS[key](clamp(R / 6.5, 0.6, 1.7));
    if (rig) {
      const q = new Float32Array(3);
      rig.frame(0);
      for (let p = 0; p < rig.n; p++) { rig.eval(p, q); geo.dot(x + q[0] * R, y - q[1] * R, rig.dens[p], Math.random() * 0.6, 0.85 + Math.random() * 0.3, 0, 0, q[2] * R); }
      geo.xf = { cx: x, cy: y - (rig.lift || 0) * R, spin: num(el.spin, 0), yaw: rig.yaw || 0, turn: 0, pulse: 0, tiltX: rig.tiltX || 0, tiltZ: 0, R: R * 0.6, shade: true };
      geo.live = { frame: t => rig.frame(t), eval: (p, t, out) => { rig.eval(p, out); out[0] *= R; out[1] *= R; out[2] *= R; } };
    } else {
      for (const p of S.pts) geo.dot(x + p[0] * R, y - p[1] * R, p[3], Math.random() * 0.5, 0.85 + Math.random() * 0.3, 0, 0, p[2] * R);
      geo.xf = {
        cx: x, cy: y, spin: num(el.spin, S.spin || 0), turn: 0, pulse: el.pulse ? 0.13 : (S.pulse || 0),
        tiltX: el.tilt != null ? num(el.tilt, 0) * DEG : (S.tiltX || 0), tiltZ: S.tiltZ || 0, R, shade: true, lit: S.lit || 0,
      };
    }
    if (S.flows) {               // по замкнутым дорожкам бегут сгустки — электроны по орбитам
      const tab = [], np = S.flows[0].path.length;
      S.flows.forEach((f, j) => {
        for (const q of f.path) tab.push(x + q[0] * R, y - q[1] * R, q[2] * R);
        for (let i = 0; i < f.count; i++) geo.dot(x, y, 1, Math.random() * 0.4, 1.25, 1, j + ((f.phase + Math.random() * 0.012) % 1));
      });
      geo.flow = { tab: new Float32Array(tab), np, segs: S.flows.length, rate: 0.42, waves: 1, steady: true };
    }
    const by = captions(x, y + R + 2.1);
    bounds = rectB(x, y, R + 0.8, R + 0.8, by - (y + R + 0.8) - 0.6);
    extent = R;

  } else if (t === 'param') {
    // Форма по формулам: кривая x(u), y(u), z(u) или поверхность по u и v; t — время в секундах.
    const fx = compileExpr(el.fx), fy = compileExpr(el.fy), fz = compileExpr(el.fz ?? '0');
    if (!fx || !fy || !fz) return null;
    const s = lim(clamp(num(el.s ?? el.size, BW ? BW - 4 : 16), el._free ? 2 : 4, el._free ? 120 : 60), Math.min(BW - 3, (BH - 7) * 2)), R = s / 2;
    const range =(v, d) => (Array.isArray(v) && v.length >= 2 && Number.isFinite(+v[0]) && Number.isFinite(+v[1]) ? [+v[0], +v[1]] : d);
    const [u0, u1] = range(el.u, [0, Math.PI * 2]), surface = Array.isArray(el.v), [v0, v1] = range(el.v, [0, 0]);
    const n = Math.round(clamp(num(el.n, surface ? 1400 : 520), 60, 2600));
    const live = fx.usesT || fy.usesT || fz.usesT, US = [], VS = [];
    for (let i = 0; i < n; i++) {
      const U = surface ? u0 + Math.random() * (u1 - u0) : u0 + (u1 - u0) * i / (n - 1), V = surface ? v0 + Math.random() * (v1 - v0) : 0;
      geo.dot(x + fx(U, V, 0) * R, y - fy(U, V, 0) * R, 0.9, surface ? Math.random() * 0.5 : i / n * 0.6, 0.85 + Math.random() * 0.3, 0, U, live ? V : fz(U, V, 0) * R);
      US.push(U); VS.push(V);
    }
    geo.xf = { cx: x, cy: y, spin: num(el.spin, 0), turn: 0, pulse: 0, tiltX: num(el.tilt, 0) * DEG, tiltZ: 0, R: R * 1.2, shade: surface };
    if (live) geo.live = { eval: (p, t, out) => { const U = US[p], V = VS[p]; out[0] = fx(U, V, t) * R; out[1] = fy(U, V, t) * R; out[2] = fz(U, V, t) * R; } };
    const by = captions(x, y + R + 2.1);
    bounds = rectB(x, y, R + 0.8, R + 0.8, by - (y + R + 0.8) - 0.6);
    extent = R;

  } else if (t === 'orbitring') {
    // Дорожка орбиты (в той же наклонной плоскости, по которой движок ведёт тело).
    const r = num(el.r, 16), n = Math.round(r * 16);
    for (let i = 0; i < n; i++) { const a = (i / n) * 6.2832; geo.dot(x + Math.cos(a) * r, y - Math.sin(a) * r * 0.3, 0.55, i / n * 0.6, 0.8, 0, 0, Math.sin(a) * r * 0.92); }
    rects.push({ x0: x - r - 3, y0: y - r * 0.3 - 4, x1: x + r + 3, y1: y + r * 0.3 + 5 });   // полосу орбиты другими элементами не занимаем
    bounds = { cx: x, cy: y, rad: 0.5 };

  } else if (t === 'text') {
    const size = ['s', 'm', 'l', 'xl'].includes(el.size) ? el.size : 'm';
    const kind = 't-' + size;
    const text = str(el.text ?? el.label).replace(/\\n/g, '\n');
    const maxW = BW ? BW - 2 : Math.max(20, Math.min(90, 2 * Math.min(x - 4, 96 - x)));
    const w = geo.label(x, y, text, kind, { d: 0.1, mono: !!el.mono, cls: el.color === 'accent' ? 'acc' : el.color === 'dim' ? 'soft' : '', fit: maxW });
    if (!w) return null;
    const lines = text.split('\n').length, hh = FS[kind] * 0.68 * lines;
    // Надпись подчёркнута валиком песка — она тоже «собирается».
    stroke(geo, [[x - w / 2, y + hh + 0.9], [x + w / 2, y + hh + 0.9]], { step: 0.3, rows: 2, jitter: 0.08, b: 0.8, dAlong: 0.5, dSpread: 0.1 });
    bounds = rectB(x, y, w / 2 + 1, hh + 0.9);

  } else if (t === 'pic') {
    // Предмет по форме из библиотеки: эмодзи — только источник контура, рисуется песком в стиле схемы.
    const emoji = el.emoji ?? el.name ?? el.icon;
    const form = el._form || readyIcon(el.q ?? el.query) || readyForm(emoji) || rasterForm(emoji);
    if (!form) return null;
    const s = lim(clamp(num(el.s ?? el.size, BW ? Math.min(BH - 9.5, BW - 5, 30) : 14), el._free ? 2 : 5, el._free ? 60 : 36), Math.min(BH - 9, BW - 4));
    const L = form.line, F = form.fill;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < L.length; i += 2) { if (L[i] < x0) x0 = L[i]; if (L[i] > x1) x1 = L[i]; if (L[i + 1] < y0) y0 = L[i + 1]; if (L[i + 1] > y1) y1 = L[i + 1]; }
    const k = s / Math.max(x1 - x0, y1 - y0, 1), mx = (x0 + x1) / 2, my = (y0 + y1) / 2, flip = el.flip ? -1 : 1;
    const rmax = Math.hypot(x1 - x0, y1 - y0) / 2 || 1, depth = s * 0.14;
    // середина чуть выпуклая — при покачивании фигура ощущается объёмной
    const relief = (px, py) => depth * Math.max(0, 1 - ((px - mx) ** 2 + (py - my) ** 2) / (rmax * rmax));
    for (let i = 0; i < L.length; i += 2) for (let r = 0; r < 2; r++) {
      const a = Math.random() * 6.2832, q = Math.sqrt(Math.random()) * 0.13;
      geo.dot(x + flip * (L[i] - mx) * k + Math.cos(a) * q, y + (L[i + 1] - my) * k + Math.sin(a) * q, 0.8 + Math.random() * 0.2, Math.random() * 0.45, 0.85 + Math.random() * 0.3, 0, 0, relief(L[i], L[i + 1]));
    }
    for (let i = 0; i < F.length; i += 2) geo.dot(x + flip * (F[i] - mx) * k, y + (F[i + 1] - my) * k, 0.75, 0.3 + Math.random() * 0.3, 0.9, 0, 0, relief(F[i], F[i + 1]));
    const hw = (x1 - x0) * k / 2, hh = (y1 - y0) * k / 2;
    const motion = str(el.motion ?? el.action).toLowerCase();
    geo.xf = {
      cx: x, cy: y, spin: motion === 'spin' ? 0.9 : 0, turn: motion === 'turn' ? 0.8 : 0, pulse: motion === 'pulse' || el.pulse ? 0.12 : 0,
      tiltX: 0, tiltZ: 0, R: s / 2, shade: false,
      sway: ['still', 'spin', 'turn'].includes(motion) ? 0 : motion === 'sway' ? 0.38 : 0.2,
      bob: ['bob', 'walk', 'hop'].includes(motion) ? s * 0.035 : 0, rock: motion === 'rock' ? 0.14 : 0,
    };
    const by = captions(x, y + hh + 1.9);
    bounds = rectB(x, y, hw + 0.9, hh + 0.9, by - (y + hh + 0.9) - 0.6);
    extent = Math.max(hw, hh);

  } else if (t === 'arrow' || t === 'line' || t === 'flow') {
    const A = endpoint(el.from, resolve), B = endpoint(el.to, resolve);
    if (!A || !B) return null;
    const dx = B.cx - A.cx, dy = B.cy - A.cy, L0 = Math.hypot(dx, dy);
    if (L0 < 1) return null;
    // Стрелка между двумя элементами слегка выгнута «влево по ходу»: встречные стрелки сами расходятся.
    const b0 = el.bend != null ? clamp(num(el.bend, 0), -0.6, 0.6) : (t !== 'line' && A.isEl && B.isEl ? 0.11 : 0);
    // Поток: stream — лента бегущего песка, pour — льётся сверху вниз, pipe — по трубе, drip — порциями.
    const fstyle = t === 'flow' ? (['pour', 'pipe', 'drip', 'stream'].includes(str(el.style).toLowerCase()) ? str(el.style).toLowerCase() : 'stream') : '';
    const FW = t === 'flow' ? clamp(num(el.w, fstyle === 'pipe' ? 1.5 : fstyle === 'pour' ? 0.7 : 1.1), 0.3, 4) : 0;
    let pour = null;
    if (fstyle === 'pour') {
      const q1 = { x: B.cx, y: B.cy - (B.rad ?? B.t) * 0.85 };
      if (q1.y > A.cy + 1) {                      // льётся только вниз
        const side = Math.abs(B.cx - A.cx) < 4 ? 0 : Math.sign(B.cx - A.cx);
        const q0 = side ? { x: A.cx + side * (side > 0 ? (A.rad ?? A.r) : (A.rad ?? A.l)) * 0.8, y: A.cy + (A.rad ?? A.t) * 0.35 }
          : { x: A.cx + (A.rad ?? A.r) * 0.45, y: A.cy + (A.rad ?? A.t) * 0.7 };
        pour = { q0, q1, c: { x: q1.x, y: q0.y } };   // парабола: вылетает вбок и падает
      }
    }
    const nx = dy / L0, ny = -dx / L0;
    // Если прямой путь идёт через чужой элемент — выгибаем стрелку сильнее, в обход.
    let bend = b0, p0, p1, c, poly, L1 = 0;
    const at = (B0, v) => { if (!Array.isArray(v) || v.length < 2) return null; const hx = B0.rad ?? B0.r, hy = B0.rad ?? B0.t; return { x: B0.cx + clamp(+v[0] || 0, -1, 1) * hx, y: B0.cy + clamp(+v[1] || 0, -1, 1) * hy }; };
    const fa = at(A, el.fromAt), ta = at(B, el.toAt);
    // струя падает только вниз: если цель не ниже точки выхода — это обычный поток
    if (pour && fa) { if (pour.q1.y > fa.y + 3) { pour.q0 = fa; pour.c = { x: pour.q1.x, y: fa.y }; } else pour = null; }
    if (pour) { p0 = pour.q0; p1 = pour.q1; c = pour.c; poly = bezier(p0, c, p1); L1 = Math.hypot(p1.x - p0.x, p1.y - p0.y); bend = 0; }
    else for (const b of (el.bend != null ? [b0] : [b0, -b0 || -0.11, 0.32, -0.32, 0.5, -0.5])) {
      let cc = { x: (A.cx + B.cx) / 2 + nx * b * L0, y: (A.cy + B.cy) / 2 + ny * b * L0 };
      const q0 = anchor(A, cc), q1 = anchor(B, cc), l1 = Math.hypot(q1.x - q0.x, q1.y - q0.y);
      cc = { x: (q0.x + q1.x) / 2 + nx * b * l1, y: (q0.y + q1.y) / 2 + ny * b * l1 };
      const qa = fa || q0, qb = ta || q1;
      const pl = bezier(qa, cc, qb);
      const ok = pathClear(pl, [el.from, el.to]) && pl.every(q => q[1] > 5.5 && q[1] < 53);
      if (!poly || ok) { bend = b; p0 = qa; p1 = qb; c = cc; poly = pl; L1 = Math.hypot(qb.x - qa.x, qb.y - qa.y) || l1; }
      if (ok) break;
    }
    if (L1 < 0.8) return null;
    const tx = p1.x - c.x, ty = p1.y - c.y, tl = Math.hypot(tx, ty) || 1;
    const dash = el.dashed ? [0.9, 0.8] : null;

    if (t === 'flow') {
      // Поток вещества: несколько параллельных дорожек бегущего песка, без наконечника — направление видно по движению.
      const rs = resample(poly, 0.22), np = rs.pts.length / 2;
      const tracks = fstyle === 'drip' ? 1 : fstyle === 'pour' ? 3 : 4;
      const tab = new Float32Array(np * 3 * tracks);
      const normal = i => {
        const a = Math.max(0, i - 1), b = Math.min(np - 1, i + 1);
        const tx2 = rs.pts[b * 2] - rs.pts[a * 2], ty2 = rs.pts[b * 2 + 1] - rs.pts[a * 2 + 1], l = Math.hypot(tx2, ty2) || 1;
        return [-ty2 / l, tx2 / l];
      };
      for (let sg = 0; sg < tracks; sg++) {
        const off = tracks > 1 ? (sg / (tracks - 1) - 0.5) * FW * (fstyle === 'pipe' ? 1.1 : 1) : 0;
        for (let i = 0; i < np; i++) {
          const [ox, oy] = normal(i), grow = fstyle === 'pour' ? 0.45 + 1.1 * i / np : 1;   // струя расширяется, падая
          const o = (sg * np + i) * 3;
          tab[o] = rs.pts[i * 2] + ox * off * grow; tab[o + 1] = rs.pts[i * 2 + 1] + oy * off * grow; tab[o + 2] = 0;
        }
      }
      const rate = (fstyle === 'pour' ? 13 : fstyle === 'drip' ? 6 : 9) / Math.max(rs.len, 4);
      geo.flow = { tab, np, segs: tracks, rate, steady: false, mode: fstyle === 'drip' ? 2 : 1,
        waves: fstyle === 'drip' ? Math.max(2, Math.round(rs.len / 3.5)) : Math.max(1, Math.round(rs.len / 16)) };
      if (fstyle === 'pipe') for (const sd of [-1, 1]) {                 // стенки трубы
        const wall = [];
        for (let i = 0; i < np; i += 2) { const [ox, oy] = normal(i); wall.push([rs.pts[i * 2] + ox * sd * FW * 0.85, rs.pts[i * 2 + 1] + oy * sd * FW * 0.85]); }
        stroke(geo, wall, { rows: 2, jitter: 0.08, b: 0.75, dAlong: 0.4, dSpread: 0.1 });
      }
      const per = Math.max(8, Math.round(rs.len / 0.2));
      for (let sg = 0; sg < tracks; sg++) for (let j = 0; j < per; j++) {
        const u = (j + Math.random() * 0.8) / per, kk = Math.min(np - 1, Math.floor(u * (np - 1))), o = (sg * np + kk) * 3;
        geo.dot(tab[o], tab[o + 1], 1, u * 0.5 + Math.random() * 0.15, 1.05, 1, sg + u);
      }
    } else if (t === 'arrow' && !el.both) {
      // Стрелка: тонкий валик песка, а по нему от начала к концу бегут песчинки.
      const rs = resample(poly, 0.25);
      const np = rs.pts.length / 2, tab = new Float32Array(np * 3);
      for (let i = 0; i < np; i++) { tab[i * 3] = rs.pts[i * 2]; tab[i * 3 + 1] = rs.pts[i * 2 + 1]; }
      geo.flow = { tab, np, segs: 1, rate: 8 / Math.max(rs.len, 4), waves: Math.max(1, Math.round(rs.len / 22)), steady: false };
      stroke(geo, poly, { step: 0.3, rows: 1, jitter: 0.06, b: 0.62, dAlong: 0.45, dSpread: 0.1, dash });
      const count = Math.max(10, Math.round(rs.len / (dash ? 0.55 : 0.36)));
      for (let j = 0; j < count; j++) {
        const u = (j + Math.random() * 0.6) / count;
        const k = Math.min(np - 1, Math.floor(u * (np - 1)));
        geo.dot(rs.pts[k * 2], rs.pts[k * 2 + 1], 1, u * 0.45 + Math.random() * 0.15, 1.15, 1, u);
      }
      arrowHead(geo, p1, tx / tl, ty / tl);
    } else {
      stroke(geo, poly, { dAlong: 0.4, dSpread: 0.15, dash, rows: 2, jitter: 0.1 });
      if (t === 'arrow') {
        arrowHead(geo, p1, tx / tl, ty / tl);
        const sx = p0.x - c.x, sy = p0.y - c.y, sl = Math.hypot(sx, sy) || 1;
        arrowHead(geo, p0, sx / sl, sy / sl, 0.1);
      }
    }
    const mid = { x: 0.25 * p0.x + 0.5 * c.x + 0.25 * p1.x, y: 0.25 * p0.y + 0.5 * c.y + 0.25 * p1.y };
    const n = el.n != null && str(el.n) !== '' ? str(el.n).slice(0, 2) : null;
    if (label || n) {
      const side = bend < 0 ? -1 : 1;
      const w = Math.max(label ? measure(label, 'arrow') : 0, sub ? measure(sub, 'sub') : 0) + (n ? 2.2 : 0);
      const hh = sub ? 2 : 1.1;
      const off = 1.35 + FW / 2 + Math.abs(nx) * w / 2 + Math.abs(ny) * hh;
      // Подпись — у середины стрелки; если место занято, пробуем другую сторону и другие точки вдоль неё.
      let best = null;
      for (const [tt, sd] of [[0.5, side], [0.5, -side], [0.3, side], [0.7, side], [0.3, -side], [0.7, -side]]) {
        const m = 1 - tt;
        const px = m * m * p0.x + 2 * m * tt * c.x + tt * tt * p1.x, py = m * m * p0.y + 2 * m * tt * c.y + tt * tt * p1.y;
        const lx = clamp(px + nx * sd * off, 3.5 + w / 2, 96.5 - w / 2), ly = clamp(py + ny * sd * off, 4, 51);
        const rect = { x0: lx - w / 2 - 0.4, y0: ly - hh, x1: lx + w / 2 + 0.4, y1: ly + hh };
        if (!best) best = { lx, ly, rect };
        if (free(rect)) { best = { lx, ly, rect }; break; }
      }
      geo.label(best.lx, best.ly - (sub ? 0.85 : 0), label, 'arrow', { d: 0.4, n });
      if (sub) geo.label(best.lx, best.ly + 1.05, sub, 'sub', { d: 0.55 });
      rects.push(best.rect);
    }
    bounds = { cx: mid.x, cy: mid.y, rad: 0.6 };

  } else if (t === 'path') {
    let pts = samplePath(str(el.d), 0.2);
    if (pts.length < 4) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); y0 = Math.min(y0, pts[i + 1]); y1 = Math.max(y1, pts[i + 1]); }
    // Путь, нарисованный не в координатах холста, вписываем в рабочую зону.
    if (x1 > 110 || y1 > 66 || x0 < -10 || y0 < -10) {
      const k = Math.min(80 / Math.max(x1 - x0, 1), 34 / Math.max(y1 - y0, 1));
      const ox = 50 - (x0 + x1) / 2 * k, oy = 26 - (y0 + y1) / 2 * k;
      pts = samplePath(str(el.d), 0.2 / k).map((v, i) => (i % 2 ? v * k + oy : v * k + ox));
      x0 = x0 * k + ox; x1 = x1 * k + ox; y0 = y0 * k + oy; y1 = y1 * k + oy;
    }
    const n = pts.length / 2;
    for (let i = 0; i < n; i++) {
      if (el.dashed && ((i * 0.2) % 1.7) > 0.9) continue;
      for (let r = 0; r < 3; r++) {
        const a = Math.random() * 6.2832, q = Math.sqrt(Math.random()) * 0.13;
        geo.dot(pts[i * 2] + Math.cos(a) * q, pts[i * 2 + 1] + Math.sin(a) * q, 0.8 + Math.random() * 0.2, (i / n) * 0.7 + Math.random() * 0.12, 0.85 + Math.random() * 0.3);
      }
    }
    if (label) geo.label(clamp(pts[pts.length - 2] + 1.2, 6, 94), clamp(pts[pts.length - 1] - 1.6, 3, 52), label, 'arrow', { d: 0.6, anchor: pts[pts.length - 2] > 80 ? 'r' : 'l' });
    bounds = rectB((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2 + 0.8, (y1 - y0) / 2 + 0.8);

  } else if (t === 'spath') {
    // Часть сценки: контур (и заливка) по SVG-пути в координатах сценки; _m — как они ложатся на экран.
    const M = el._m || { ox: 0, oy: 0, k: 1 }, d = str(el.d);
    const raw = samplePath(d, 0.22 / M.k);
    if (raw.length < 4) return null;
    const n = raw.length / 2, rows = Math.max(1, Math.round(clamp(num(el.w, 1), 0.3, 6) * 3)), jit = 0.075 * Math.sqrt(rows);
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < n; i++) { x0 = Math.min(x0, raw[i * 2]); x1 = Math.max(x1, raw[i * 2]); y0 = Math.min(y0, raw[i * 2 + 1]); y1 = Math.max(y1, raw[i * 2 + 1]); }
    for (let i = 0; i < n; i++) {
      if (el.dashed && ((i * 0.22) % 2.4) > 1.2) continue;
      const X = M.ox + raw[i * 2] * M.k, Y = M.oy + raw[i * 2 + 1] * M.k;
      for (let r = 0; r < rows; r++) { const a = Math.random() * 6.2832, q = Math.sqrt(Math.random()) * jit; geo.dot(X + Math.cos(a) * q, Y + Math.sin(a) * q, 0.82 + Math.random() * 0.18, (i / n) * 0.4 + Math.random() * 0.1, 0.85 + Math.random() * 0.3); }
    }
    if (el.fill) {
      const F = fillPath(d, x0, y0, x1, y1, clamp(0.5 / M.k, 0.25, 2) * (el.fill === 'light' ? 1.5 : 1));
      for (let i = 0; i < F.length; i += 2) geo.dot(M.ox + F[i] * M.k, M.oy + F[i + 1] * M.k, 0.55, 0.2 + Math.random() * 0.3, 0.9);
    }
    const bx0 = M.ox + x0 * M.k, bx1 = M.ox + x1 * M.k, by0 = M.oy + y0 * M.k, by1 = M.oy + y1 * M.k;
    extent = Math.max(bx1 - bx0, by1 - by0) / 2;
    bounds = rectB((bx0 + bx1) / 2, (by0 + by1) / 2, (bx1 - bx0) / 2 + 0.5, (by1 - by0) / 2 + 0.5);

  } else if (t === 'sraster') {
    // Часть SVG-рисунка: точки контура и заливки из растра (единицы холста сценки), _m — как они ложатся на экран.
    const M = el._m || { ox: 0, oy: 0, k: 1 }, F = el._form;
    if (!F) return null;
    const L = F.line, Fl = F.fill, j = 0.09;
    for (let i = 0; i < L.length; i += 2) {
      const a = Math.random() * 6.2832, q = Math.sqrt(Math.random()) * j;
      geo.dot(M.ox + L[i] * M.k + Math.cos(a) * q, M.oy + L[i + 1] * M.k + Math.sin(a) * q, 0.82 + Math.random() * 0.18, Math.random() * 0.4, 0.85 + Math.random() * 0.3);
    }
    for (let i = 0; i < Fl.length; i += 2) geo.dot(M.ox + Fl[i] * M.k, M.oy + Fl[i + 1] * M.k, 0.55, 0.2 + Math.random() * 0.3, 0.9);
    const [bx0, by0, bx1, by1] = F.box.map((v, i) => (i % 2 ? M.oy : M.ox) + v * M.k);
    extent = Math.max(bx1 - bx0, by1 - by0) / 2;
    bounds = rectB((bx0 + bx1) / 2, (by0 + by1) / 2, (bx1 - bx0) / 2 + 0.5, (by1 - by0) / 2 + 0.5);
    if (label) {
      // выноска (data-label у части рисунка): подпись снаружи, со стороны, где часть ближе к краю рисунка, и короткая линия к ней
      const right = (bx0 + bx1) / 2 > M.ox + 53 * M.k, cy = (by0 + by1) / 2;   // часть по центру — подпись слева
      const ex = right ? bx1 + 0.4 : bx0 - 0.4, lx = right ? ex + 2.4 : ex - 2.4;
      if (!el._anim) stroke(geo, [[ex, cy], [lx, cy]], { step: 0.2, rows: 1, jitter: 0.04, b: 0.75, d0: 0.5, dSpread: 0.2 });
      geo.label(right ? lx + 0.5 : lx - 0.5, cy, label, 'sub', { anchor: right ? 'l' : 'r', d: 0.6, fit: 16 });
    }

  } else if (t === 'emit') {
    // Излучатель сценки: вода, дождь, дым, пыль, искры. Все числа уже в единицах экрана (см. Scene._sceneParts).
    const E = el._e;
    if (!E) return null;
    const n = Math.round(clamp(num(el.n, 500), 30, 6000));
    for (let i = 0; i < n; i++) geo.dot((E.x0 + E.x1) / 2, (E.y0 + E.y1) / 2, 0.65 + Math.random() * 0.35, Math.random() * 0.3, 0.85 + Math.random() * 0.35, 3);
    geo.emit = E;
    bounds = E.box;

  } else if (t === 'bars') {
    // Столбики: числа, которые стоит сравнить глазами. Насыпаются песком снизу вверх.
    const items = (Array.isArray(el.items) ? el.items : [])
      .map(it => (Array.isArray(it) ? { label: str(it[0]), value: +it[1] } : { label: str(it?.label), value: +it?.value }))
      .filter(it => Number.isFinite(it.value)).slice(0, 7);
    if (!items.length) return null;
    const w = BW ? BW - 5 : clamp(num(el.w, 36), 12, 90), h = BW ? BH - 5 : clamp(num(el.h, 20), 8, 40);
    const left = x - w / 2, base = y + h / 2 - 2.2, slot = w / items.length, bw = Math.min(7, slot * 0.56);
    const max = Math.max(...items.map(it => Math.abs(it.value)), 1e-9), room = h - 5;
    stroke(geo, [[left, base], [left + w, base]], { step: 0.3, rows: 2, jitter: 0.07, b: 0.7 });
    items.forEach((it, i) => {
      const cx = left + slot * (i + 0.5), bh = Math.max(0.5, Math.abs(it.value) / max * room);
      fill(geo, cx - bw / 2, base - bh, cx + bw / 2, base, { step: 0.38, b: 0.9, size: 1, delayAt: (px, py) => i * 0.14 + (base - py) / room * 0.7 });
      geo.label(cx, base - bh - 1.35, str(it.value).replace('.', ',') + str(el.unit), 'val', { d: 0.5 + i * 0.14 });
      if (it.label) geo.label(cx, base + 1.55, it.label, 'sub', { d: 0.2 + i * 0.1, fit: slot - 0.6 });
    });
    if (label) geo.label(x, y - h / 2 - 0.2, label, 'zone', { d: 0.2 });
    bounds = rectB(x, y, w / 2 + 0.8, h / 2 + 0.8);

  } else if (t === 'swarm') {
    // Рой: множество песчинок, живущих в области, — частицы, молекулы, люди, данные.
    const r = lim(clamp(num(el.r, 7), 2, 22), Math.min((BH - 9) / 2, (BW - 4) / 2));
    const n = Math.round(clamp(num(el.n, r * r * 3.2), 12, 800));
    for (let i = 0; i < n; i++) {
      const rr = Math.sqrt(Math.random()) * r, a = Math.random() * 6.2832;
      geo.dot(x + rr * Math.cos(a), y + rr * Math.sin(a), 0.6 + Math.random() * 0.4, Math.random() * 0.6, 0.8 + Math.random() * 0.5, 2, rr);
    }
    geo.swarm = { cx: x, cy: y, R: r, orbit: str(el.motion).toLowerCase() === 'orbit' };
    const by = captions(x, y + r + 1.9, capW, capW, y - r);
    bounds = rectB(x, y, r + 0.8, r + 0.8, Math.max(0, by - (y + r + 0.8) - 0.6));

  } else if (t === 'chart') {
    // График по точкам: оси сами подстраиваются под данные. points: [[x, y], …] или [[x, y, "подпись"], …].
    // Несколько линий (series: [{ label, points }]) — например, цены и зарплата; разрыв между первыми двумя заштрихован.
    const toPts = arr => (Array.isArray(arr) ? arr : []).map((p, i) => (Array.isArray(p) ? { x: +p[0], y: +p[1], tag: str(p[2]) } : { x: i, y: +p, tag: '' }))
      .filter(p => Number.isFinite(p.x) && Number.isFinite(p.y)).sort((a, b) => a.x - b.x).slice(0, 12);
    const series = (Array.isArray(el.series) && el.series.length ? el.series.slice(0, 3).map(s => ({ label: str(s?.label), pts: toPts(s?.points) })) : [{ label: '', pts: toPts(el.points) }])
      .filter(s => s.pts.length >= 2);
    if (!series.length) return null;
    const all = series.flatMap(s => s.pts);
    const w = BW ? BW - 7 : clamp(num(el.w, 40), 14, 90), h = BW ? BH - 9 : clamp(num(el.h, 22), 10, 44);
    const ox = x - w / 2 + 1, oy = y + h / 2 - 1, pw = w - 4 - (series.length > 1 ? 7 : 0), ph = h - 4;
    const vmin = Math.min(...all.map(p => p.y)), vmax = Math.max(...all.map(p => p.y));
    // У линий ноль на оси не обязателен (в отличие от столбиков): значения далеко от нуля (индексы, цены) — ось чуть ниже
    // минимума, иначе разницы не видно. Но размах не меньше 10% от максимума: рост со 100 до 101 не должен занимать всю высоту.
    const span = Math.max(vmax - vmin, Math.abs(vmax) * 0.1, 1e-9);
    const cut = el.zero !== true && (el.zero === false || (vmin > 0 && vmin > span * 1.5));
    const ya = cut ? vmin - span * 0.25 : Math.min(0, vmin);
    const xa = Math.min(...all.map(p => p.x)), xb = Math.max(...all.map(p => p.x)), yb = Math.max(vmax, ya + span * 0.25, ya + 1e-9);
    if (cut) {                                                       // ось не с нуля — подписываем, откуда и докуда
      const f = v => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: span < 10 ? 1 : 0 }).format(v);
      geo.label(x - w / 2, y + h / 2 - 1, f(ya), 'sub', { anchor: 'r', d: 0.4 });
      geo.label(x - w / 2, y + h / 2 - 1 - (vmax - ya) / (yb - ya) * (h - 4), f(vmax), 'sub', { anchor: 'r', d: 0.4 });
    }
    const X = v => ox + (xb > xa ? (v - xa) / (xb - xa) : 0.5) * pw, Y = v => oy - (v - ya) / (yb - ya) * ph;
    stroke(geo, [[ox, oy], [ox + w - 1, oy]], { dAlong: 0.3, dSpread: 0.1, rows: 2, jitter: 0.09, b: 0.75 });
    stroke(geo, [[ox, oy], [ox, oy - h + 1]], { dAlong: 0.3, dSpread: 0.1, rows: 2, jitter: 0.09, b: 0.75 });
    arrowHead(geo, { x: ox + w - 1, y: oy }, 1, 0, 0.3, 1.7);
    arrowHead(geo, { x: ox, y: oy - h + 1 }, 0, -1, 0.3, 1.7);
    if (series.length >= 2) {
      // разрыв между линиями: редкий песок, проступает после того, как прорисованы обе
      const at = (pts, v) => { for (let i = 1; i < pts.length; i++) if (v <= pts[i].x) { const a = pts[i - 1], b = pts[i], f = b.x > a.x ? (v - a.x) / (b.x - a.x) : 0; return a.y + (b.y - a.y) * f; } return pts[pts.length - 1].y; };
      const A = series[0].pts, B = series[1].pts, lo = Math.max(A[0].x, B[0].x), hi = Math.min(A[A.length - 1].x, B[B.length - 1].x);
      for (let sx = X(lo); sx <= X(hi); sx += 0.7) {
        const v = xa + (sx - ox) / pw * (xb - xa), y1 = Y(at(A, v)), y2 = Y(at(B, v));
        for (let sy = Math.min(y1, y2) + 0.6; sy < Math.max(y1, y2) - 0.6; sy += 0.9) geo.dot(sx + (Math.random() - 0.5) * 0.5, sy + (Math.random() - 0.5) * 0.5, 0.35, 1.3 + Math.random() * 0.4, 0.85);
      }
    }
    series.forEach((s, k) => {
      const P = s.pts.map(p => [X(p.x), Y(p.y)]);
      stroke(geo, P, { d0: 0.35 + k * 0.3, dAlong: 0.8, dSpread: 0.08, rows: k ? 2 : 3, jitter: 0.14, dash: k === 1 ? [0.9, 0.6] : null });
      P.forEach((p, i) => {
        fill(geo, p[0] - 0.7, p[1] - 0.7, p[0] + 0.7, p[1] + 0.7, { step: 0.26, b: 1, inside: (a, b) => (a - p[0]) ** 2 + (b - p[1]) ** 2 < 0.49, delayAt: () => 0.4 + k * 0.3 + i / P.length * 0.8 });
        if (s.pts[i].tag) geo.label(p[0], p[1] - 1.7, s.pts[i].tag, 'sub', { d: 0.5 + k * 0.3 + i / P.length * 0.8 });
      });
      if (s.label) geo.label(P[P.length - 1][0] + 1.3, P[P.length - 1][1], s.label, 'sub', { anchor: 'l', d: 1.2 + k * 0.3, fit: 9 });
    });
    if (str(el.xlabel)) geo.label(ox + w - 1, oy + 1.6, el.xlabel, 'sub', { anchor: 'r', d: 0.4 });
    if (str(el.ylabel)) geo.label(ox + 1.2, oy - h + 0.2, el.ylabel, 'sub', { anchor: 'l', d: 0.4 });
    if (label) geo.label(x, y - h / 2 - 1.3, label, 'zone', { d: 0.2 });
    bounds = rectB(x, y, w / 2 + 0.8, h / 2 + 0.8);

  } else if (t === 'levels') {
    // Пирамида (снизу шире) или воронка (сверху шире): уровни сверху вниз.
    const items = (Array.isArray(el.items) ? el.items : []).map(it => (typeof it === 'object' && it ? { label: str(it.label), sub: str(it.sub) } : { label: str(it), sub: '' })).filter(it => it.label).slice(0, 5);
    if (!items.length) return null;
    const funnel = /funnel|воронк/.test(str(el.kind ?? el.style).toLowerCase());
    const w = BW ? BW - 4 : clamp(num(el.w, 40), 16, 90), h = BW ? BH - 4 : clamp(num(el.h, 30), 12, 44);
    const n = items.length, gap = 0.9, bh = (h - gap * (n - 1)) / n, top = y - h / 2;
    const wAt = f => w * (funnel ? 1 - f * 0.72 : 0.28 + f * 0.72);
    items.forEach((it, i) => {
      const y0 = top + i * (bh + gap), y1 = y0 + bh, w0 = wAt(i / n), w1 = wAt((i + 1) / n), dl = i * 0.3;
      stroke(geo, [[x - w0 / 2, y0], [x + w0 / 2, y0], [x + w1 / 2, y1], [x - w1 / 2, y1], [x - w0 / 2, y0]], { d0: dl, dAlong: 0.3 });
      fill(geo, x - w / 2, y0 + 0.3, x + w / 2, y1 - 0.3, { step: 0.55, b: 0.32, inside: (px, py) => Math.abs(px - x) < (w0 + (w1 - w0) * (py - y0) / bh) / 2 - 0.5, delayAt: () => dl + 0.25 + Math.random() * 0.3 });
      const fit = Math.max(6, Math.min(w0, w1) - 2);
      geo.label(x, (y0 + y1) / 2 - (it.sub ? 0.85 : 0), it.label, 'name', { d: dl + 0.35, fit });
      if (it.sub) geo.label(x, (y0 + y1) / 2 + 1.15, it.sub, 'sub', { d: dl + 0.45, fit });
    });
    if (label) geo.label(x, top - 1.4, label, 'zone', { d: 0.1 });
    bounds = rectB(x, y, w / 2 + 0.8, h / 2 + 0.8);

  } else if (t === 'venn') {
    // Диаграмма Венна: 2–3 множества и общее между ними.
    const items = (Array.isArray(el.items) ? el.items : []).map(it => (typeof it === 'object' && it ? { label: str(it.label), sub: str(it.sub) } : { label: str(it), sub: '' })).filter(it => it.label).slice(0, 3);
    if (items.length < 2) return null;
    const w = BW ? BW - 4 : clamp(num(el.w, 44), 20, 90), h = BW ? BH - 5 : clamp(num(el.h, 30), 14, 44);
    const three = items.length === 3;
    const r = three ? Math.min(h * 0.33, w * 0.24) : Math.min(h * 0.45, w * 0.3);
    const C = three ? [[x - r * 0.62, y + r * 0.36], [x + r * 0.62, y + r * 0.36], [x, y - r * 0.62]] : [[x - r * 0.58, y], [x + r * 0.58, y]];
    C.forEach(([cx, cy], i) => {
      stroke(geo, circlePoly(cx, cy, r), { d0: i * 0.3, dAlong: 0.4 });
      // подпись множества — в его «своей» части, подальше от общего центра
      const dx = cx - x, dy = cy - y, dl = Math.hypot(dx, dy) || 1, lx = cx + dx / dl * r * 0.42, ly = cy + dy / dl * r * 0.42;
      geo.label(lx, ly - (items[i].sub ? 0.8 : 0), items[i].label, 'name', { d: 0.3 + i * 0.3, fit: r * 0.95 });
      if (items[i].sub) geo.label(lx, ly + 1.1, items[i].sub, 'sub', { d: 0.4 + i * 0.3, fit: r * 1.05 });
    });
    const both = str(el.both ?? el.common);
    if (both) {
      fill(geo, x - r, y - r, x + r, y + r, { step: 0.5, b: 0.45, inside: (px, py) => C.every(([cx, cy]) => (px - cx) ** 2 + (py - cy) ** 2 < (r - 0.4) ** 2), delayAt: () => 1 + Math.random() * 0.3 });
      geo.label(x, three ? y + r * 0.05 : y, both, 'title', { d: 1.2, fit: r * 0.8 });
    }
    if (label) geo.label(x, y - h / 2 - 0.6, label, 'zone', { d: 0.1 });
    bounds = rectB(x, y, w / 2 + 0.8, h / 2 + 0.8);

  } else if (t === 'pictogram') {
    // Пиктограмма «k из n»: ряд одинаковых значков, выделенные — плотные, остальные — бледные.
    const n = Math.round(clamp(num(el.n, 10), 2, 20)), k = Math.round(clamp(num(el.k ?? el.highlight, 3), 0, n));
    const pts = iconPoints(str(el.name || el.icon || 'user').toLowerCase()) || iconPoints('user');
    const W = BW ? BW - 3 : clamp(num(el.w, 44), 14, 90), H = BW ? BH - 8 : clamp(num(el.h, 14), 6, 40);
    const cols = n <= 10 ? n : Math.ceil(n / 2), rowsN = Math.ceil(n / cols);
    const cell = Math.min(W / cols, H / rowsN), s = cell * 0.82, kk = s / 24;
    const x0 = x - cols * cell / 2 + cell / 2, y0 = y - 2 - rowsN * cell / 2 + cell / 2;
    for (let i = 0; i < n; i++) {
      const cx = x0 + (i % cols) * cell, cy = y0 + Math.floor(i / cols) * cell, on = i < k;
      for (let p = 0; p < pts.length; p += 2) for (let r = 0; r < (on ? 2 : 1); r++) {
        const a = Math.random() * 6.2832, q = Math.sqrt(Math.random()) * 0.1;
        geo.dot(cx + (pts[p] - 12) * kk + Math.cos(a) * q, cy + (pts[p + 1] - 12) * kk + Math.sin(a) * q, on ? 1 : 0.28, i * 0.09 + Math.random() * 0.2, on ? 1 : 0.8);
      }
    }
    const capY = y0 + (rowsN - 0.5) * cell + 2;
    if (label) geo.label(x, capY, label, 'name', { d: 0.4, fit: W });
    if (sub) geo.label(x, capY + 2, sub, 'sub', { d: 0.5, fit: W });
    bounds = rectB(x, y, W / 2 + 0.8, (rowsN * cell) / 2 + 3);

  } else if (t === 'stack') {
    // Доли целого во времени: столбик на каждый момент, внутри — части (проценты и долг в платеже по годам).
    // Над столбиком — доля первой части; плотный песок — первая часть, редкий — остальные.
    const parts = (Array.isArray(el.parts) ? el.parts : []).map(str).filter(Boolean).slice(0, 3);
    const items = (Array.isArray(el.items) ? el.items : []).map(it => (Array.isArray(it)
      ? { label: str(it[0]), v: (Array.isArray(it[1]) ? it[1] : it.slice(1)).map(Number) }
      : { label: str(it?.label), v: (Array.isArray(it?.values) ? it.values : []).map(Number) }))
      .filter(it => it.v.length && it.v.every(Number.isFinite)).slice(0, 8);
    if (!items.length) return null;
    const w = BW ? BW - 5 : clamp(num(el.w, 40), 14, 90), h = BW ? BH - 5 : clamp(num(el.h, 22), 10, 40);
    const legend = parts.length ? 2.4 : 0, left = x - w / 2, base = y + h / 2 - 2.2, slot = w / items.length, bw = Math.min(7, slot * 0.6);
    const totals = items.map(it => it.v.reduce((s, v) => s + Math.max(0, v), 0)), max = Math.max(...totals, 1e-9), room = h - 5 - legend;
    const share = !!el.share || parts.length > 0;                  // доли: все столбики одной высоты, важна пропорция
    const dens = [0.95, 0.34, 0.16], j0 = it => (Number.isFinite(it.v[0]) ? Math.max(0, it.v[0]) : null);
    stroke(geo, [[left, base], [left + w, base]], { step: 0.3, rows: 2, jitter: 0.07, b: 0.7 });
    items.forEach((it, i) => {
      const cx = left + slot * (i + 0.5), H = share ? room : Math.max(0.5, totals[i] / max * room);
      let top = base;
      it.v.forEach((v, j) => {
        const seg = Math.max(0, v) / (totals[i] || 1) * H, y0 = top - seg, dl = (px, py) => i * 0.14 + (base - py) / room * 0.7;
        // первая часть — сплошной песок; остальные — контур с редким песком внутри: так части не сливаются
        if (!j) fill(geo, cx - bw / 2, y0, cx + bw / 2, top, { step: 0.38, b: dens[0], size: 1, delayAt: dl });
        else if (seg > 0.3) {
          stroke(geo, [[cx - bw / 2, top], [cx - bw / 2, y0], [cx + bw / 2, y0], [cx + bw / 2, top]], { step: 0.22, rows: 1, jitter: 0.05, b: 0.8, d0: i * 0.14 + 0.3, dAlong: 0.4, dSpread: 0.15 });
          fill(geo, cx - bw / 2 + 0.5, y0 + 0.5, cx + bw / 2 - 0.5, top - 0.3, { step: j > 1 ? 1.6 : 1.1, b: dens[j] ?? 0.16, size: 0.85, delayAt: dl });
        }
        top = y0;
      });
      // доля первой части — внутри её сплошного сегмента (или над ним, если сегмент низкий); много столбиков — подписи только у крайних
      const showVal = items.length <= 8 || i === 0 || i === items.length - 1;
      if (j0(it) !== null && showVal) {
        const firstH = j0(it) / (totals[i] || 1) * H, txt = share ? Math.round(j0(it) / (totals[i] || 1) * 100) + '%' : str(totals[i]).replace('.', ',') + str(el.unit);
        geo.label(cx, share && firstH > 3.2 ? base - firstH / 2 : (share ? base - firstH - 1.35 : top - 1.35), txt, 'val', { d: 0.5 + i * 0.14 });
      }
      if (it.label) geo.label(cx, base + 1.55, it.label, 'sub', { d: 0.2 + i * 0.1, fit: slot - 0.6 });
    });
    // подписи частей: образец плотности и название
    let lx = left;
    parts.forEach((p, j) => {
      const ly = y - h / 2 + 0.9;
      if (!j) fill(geo, lx, ly - 0.7, lx + 1.4, ly + 0.7, { step: 0.35, b: dens[0], size: 1, delayAt: () => 0.3 });
      else stroke(geo, roundRect(lx, ly - 0.7, 1.4, 1.4, 0.2), { step: 0.2, rows: 1, jitter: 0.04, b: 0.8, d0: 0.3 });
      lx += 2 + geo.label(lx + 2, ly, p, 'sub', { anchor: 'l', d: 0.35, fit: w / parts.length - 3 }) + 2;
    });
    if (label) geo.label(x, y - h / 2 - 1.4, label, 'zone', { d: 0.2 });
    bounds = rectB(x, y, w / 2 + 0.8, h / 2 + 0.8);

  } else if (t === 'net') {
    // Сеть узлов и связей: слои (нейросеть — каждый узел слоя связан с каждым следующего) или граф (узлы по кругу, связи списком).
    const w = BW ? BW - 4 : clamp(num(el.w, 40), 16, 90), h = BW ? BH - 6 : clamp(num(el.h, 24), 10, 44);
    const nodes = [], edges = [];
    if (Array.isArray(el.layers)) {
      const L = el.layers.map(l => (l && typeof l === 'object' ? { n: Math.round(clamp(num(l.n, 3), 1, 7)), label: str(l.label) } : { n: Math.round(clamp(num(l, 3), 1, 7)), label: '' })).slice(0, 6);
      L.forEach((l, li) => {
        const cx = x - w / 2 + 2 + (L.length > 1 ? li / (L.length - 1) : 0.5) * (w - 4), step = Math.min(4.4, (h - 5) / l.n);
        for (let k = 0; k < l.n; k++) nodes.push({ x: cx, y: y - 1.2 + (k - (l.n - 1) / 2) * step, layer: li, id: `${li}.${k}` });
        if (l.label) geo.label(cx, y + h / 2 - 0.6, l.label, 'sub', { d: 0.3 + li * 0.2, fit: w / L.length - 0.5 });
      });
      for (const a of nodes) for (const b of nodes) if (b.layer === a.layer + 1) edges.push([a, b]);
    } else if (Array.isArray(el.nodes)) {
      const N = el.nodes.map(n => (n && typeof n === 'object' ? { id: str(n.id ?? n.label), label: str(n.label ?? n.id) } : { id: str(n), label: str(n) })).filter(n => n.id).slice(0, 8);
      const R = Math.min(w / 2 - 4, (h - 6) / 2 / 0.7);
      N.forEach((n, i) => { const a = -Math.PI / 2 + i / N.length * 2 * Math.PI; nodes.push({ ...n, x: x + Math.cos(a) * R, y: y - 1 + Math.sin(a) * R * 0.7 }); });
      const byId = new Map(nodes.map(n => [n.id, n]));
      for (const l of Array.isArray(el.links) ? el.links : []) {
        const a = byId.get(str(Array.isArray(l) ? l[0] : l?.from)), b = byId.get(str(Array.isArray(l) ? l[1] : l?.to));
        if (a && b && a !== b) edges.push([a, b]);
      }
    }
    if (!nodes.length) return null;
    const r = 1.05, many = edges.length > 24;
    edges.forEach(([a, b], k) => {
      const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1, ux = dx / L, uy = dy / L;
      stroke(geo, [[a.x + ux * r, a.y + uy * r], [b.x - ux * r, b.y - uy * r]], { step: many ? 0.7 : 0.4, rows: 1, jitter: 0.05, b: many ? 0.4 : 0.6, d0: 0.5 + (a.layer ?? 0) * 0.25, dAlong: 0.25, dSpread: 0.2, size: 0.85 });
    });
    nodes.forEach((n, k) => {
      const d = (n.layer ?? k) * 0.25;
      stroke(geo, circlePoly(n.x, n.y, r), { step: 0.18, rows: 2, jitter: 0.06, d0: d, dSpread: 0.2 });
      fill(geo, n.x - r, n.y - r, n.x + r, n.y + r, { step: 0.32, b: 0.7, inside: (px, py) => (px - n.x) ** 2 + (py - n.y) ** 2 < (r - 0.25) ** 2, delayAt: () => d + 0.15 });
      if (n.label && n.layer == null) geo.label(n.x, n.y + r + 1.25, n.label, 'sub', { d: d + 0.3, fit: 14 });
    });
    if (label) geo.label(x, y - h / 2 - 0.9, label, 'zone', { d: 0.2 });
    bounds = rectB(x, y, w / 2 + 0.8, h / 2 + 0.8);

  } else if (t === 'scale') {
    // Масштаб в размер: кружки, диаметры которых пропорциональны настоящим размерам (вирус, бактерия, клетка).
    // Самое мелкое может стать точкой — это и есть урок; над ними — «в N раз».
    const items = (Array.isArray(el.items) ? el.items : []).map(it => (Array.isArray(it)
      ? { label: str(it[0]), v: +it[1], txt: str(it[2]) } : { label: str(it?.label), v: +it?.value, txt: str(it?.text ?? it?.sub) }))
      .filter(it => Number.isFinite(it.v) && it.v > 0).slice(0, 4).sort((a, b) => a.v - b.v);
    if (!items.length) return null;
    const w = BW ? BW - 4 : clamp(num(el.w, 44), 16, 90), h = BW ? BH - 6 : clamp(num(el.h, 26), 10, 44);
    const vmax = items[items.length - 1].v, base = y + h / 2 - 4.2;
    // Длины (мкм, км) — честный масштабный рисунок: диаметр ∝ размеру. Количества (деньги, штуки) — площадь ∝ значению,
    // иначе разница в 10 раз выглядит как в 100 (lie factor по Тафти).
    const LEN = /(^|[\s\d])(нм|мкм|µm|мм|см|м|км|nm|um|mm|cm|m|km|световых лет|св\. лет|а\.е\.)(?![a-zа-яё])/i;
    const length = el.kind ? str(el.kind).toLowerCase() === 'length' : LEN.test(str(el.unit)) || items.some(it => LEN.test(it.txt));
    let D = items.map(it => (length ? it.v / vmax : Math.sqrt(it.v / vmax)) * Math.min(h - 6.5, w * 0.55));
    const capW = items.map(it => Math.max(measure(it.label, 'name'), measure(it.txt || (str(it.v) + str(el.unit)), 'sub')));
    const gaps = items.slice(1).map((_, i) => Math.max(2.5, (capW[i] + capW[i + 1]) / 2 + 2.2 - (D[i] + D[i + 1]) / 2));
    const room = w - gaps.reduce((s, g) => s + g, 0), sum = D.reduce((s, d) => s + d, 0);
    if (sum > room) D = D.map(d => d * room / sum);                // всё вместе не влезает — уменьшаем все одинаково, пропорция та же
    let cx = x - (D.reduce((s, d) => s + d, 0) + gaps.reduce((s, g) => s + g, 0)) / 2;
    items.forEach((it, i) => {
      const r = Math.max(0.25, D[i] / 2), ccx = cx + r, ccy = base - r, dl = i * 0.35;
      if (r < 0.9) fill(geo, ccx - 0.6, ccy - 0.6, ccx + 0.6, ccy + 0.6, { step: 0.22, b: 1, inside: (px, py) => (px - ccx) ** 2 + (py - ccy) ** 2 < 0.36, delayAt: () => dl });
      else {
        stroke(geo, circlePoly(ccx, ccy, r), { d0: dl, dAlong: 0.35, rows: 3 });
        fill(geo, ccx - r, ccy - r, ccx + r, ccy + r, { step: 0.6, b: 0.28, inside: (px, py) => (px - ccx) ** 2 + (py - ccy) ** 2 < (r - 0.4) ** 2, delayAt: () => dl + 0.3 + Math.random() * 0.3 });
      }
      geo.label(ccx, base + 1.5, it.label, 'name', { d: dl + 0.3, fit: capW[i] + 1 });
      geo.label(ccx, base + 3.2, it.txt || (str(it.v).replace('.', ',') + str(el.unit)), 'sub', { d: dl + 0.4, fit: capW[i] + 1 });
      cx += D[i] + (gaps[i] || 0);
    });
    const ratio = vmax / items[0].v;
    if (items.length > 1 && ratio >= 3 && el.ratio !== false) geo.label(x, y - h / 2 + 0.6, `разница в ${new Intl.NumberFormat('ru-RU').format(Math.round(ratio))} раз`, 'sub', { d: 0.9 });
    if (label) geo.label(x, y - h / 2 - 1.2, label, 'zone', { d: 0.2 });
    bounds = rectB(x, y, w / 2 + 0.8, h / 2 + 0.8);

  } else if (t === 'nest') {
    // Вложенность: что внутри чего — рамки одна в другой (клетка → ядро → ДНК), подпись — в левом верхнем углу своей рамки.
    const items = (Array.isArray(el.items) ? el.items : []).map(it => (it && typeof it === 'object' ? { label: str(it.label), sub: str(it.sub) } : { label: str(it), sub: '' })).filter(it => it.label).slice(0, 4);
    if (!items.length) return null;
    const w = BW ? BW - 3 : clamp(num(el.w, 40), 16, 90), h = BW ? BH - 3 : clamp(num(el.h, 26), 10, 44), n = items.length;
    const padX = Math.min(6, w / (2 * n + 1.5)), padY = Math.min(4.6, h / (2 * n + 1.2));
    items.forEach((it, i) => {
      const ww = w - 2 * padX * i, hh = h - 2 * padY * i, x0 = x - ww / 2, y0 = y - hh / 2, dl = i * 0.4, inner = i === n - 1;
      stroke(geo, roundRect(x0, y0, ww, hh, Math.min(2.4, hh / 4)), { d0: dl, dAlong: 0.4, rows: inner ? 3 : 2, b: inner ? 1 : 0.8 });
      if (inner) {
        fill(geo, x0, y0, x0 + ww, y0 + hh, { step: 0.6, b: 0.3, inside: (px, py) => px > x0 + 0.5 && px < x0 + ww - 0.5 && py > y0 + 0.5 && py < y0 + hh - 0.5, delayAt: () => dl + 0.3 + Math.random() * 0.3 });
        geo.label(x, y - (it.sub ? 0.8 : 0), it.label, 'name', { d: dl + 0.4, fit: ww - 1.5 });
        if (it.sub) geo.label(x, y + 1.2, it.sub, 'sub', { d: dl + 0.5, fit: ww - 1.5 });
      } else {
        geo.label(x0 + 1.2, y0 + Math.min(1.7, padY * 0.42), it.label, 'name', { anchor: 'l', d: dl + 0.3, fit: ww - 2.4 });
        if (it.sub && padY > 3.6) geo.label(x0 + 1.2, y0 + padY * 0.42 + 1.5, it.sub, 'sub', { anchor: 'l', d: dl + 0.35, fit: ww - 2.4 });
      }
    });
    if (label) geo.label(x, y - h / 2 - 1.2, label, 'zone', { d: 0.1 });
    bounds = rectB(x, y, w / 2 + 0.8, h / 2 + 0.8);

  } else if (t === 'table') {
    // Таблица признаков: строки — признаки, колонки — то, что сравниваем. Сетка — песком, текст — надписями.
    const cols = (Array.isArray(el.cols) ? el.cols : []).map(str).slice(0, 3);
    const rowsT = (Array.isArray(el.rows) ? el.rows : []).filter(Array.isArray).map(r => r.map(str)).slice(0, 5);
    if (!cols.length || !rowsT.length) return null;
    const w = BW ? BW - 3 : clamp(num(el.w, 50), 20, 90), h = BW ? BH - 4 : clamp(num(el.h, 24), 10, 44);
    const nr = rowsT.length + 1, keyW = w * 0.32, cw = (w - keyW) / cols.length, rh = Math.min(4.4, h / nr);
    const x0 = x - w / 2, y0 = y - nr * rh / 2;
    stroke(geo, [[x0, y0 + rh], [x0 + w, y0 + rh]], { step: 0.25, rows: 2, jitter: 0.06, b: 0.9, dAlong: 0.4 });
    for (let i = 2; i < nr; i++) stroke(geo, [[x0, y0 + rh * i], [x0 + w, y0 + rh * i]], { step: 0.35, rows: 1, jitter: 0.05, b: 0.4, d0: 0.2 + i * 0.1, dAlong: 0.3 });
    for (let j = 0; j < cols.length; j++) stroke(geo, [[x0 + keyW + cw * j, y0 + 0.4], [x0 + keyW + cw * j, y0 + nr * rh - 0.4]], { step: 0.35, rows: 1, jitter: 0.05, b: 0.5, d0: 0.3, dAlong: 0.3 });
    cols.forEach((c, j) => geo.label(x0 + keyW + cw * (j + 0.5), y0 + rh / 2, c, 'name', { d: 0.3 + j * 0.1, fit: cw - 1 }));
    rowsT.forEach((r, i) => {
      geo.label(x0 + 0.6, y0 + rh * (i + 1.5), r[0] || '', 'sub', { anchor: 'l', d: 0.5 + i * 0.15, fit: keyW - 1 });
      cols.forEach((_, j) => geo.label(x0 + keyW + cw * (j + 0.5), y0 + rh * (i + 1.5), r[j + 1] || '', 'row', { d: 0.55 + i * 0.15 + j * 0.05, fit: cw - 1 }));
    });
    if (label) geo.label(x, y0 - 1.3, label, 'zone', { d: 0.1 });
    bounds = rectB(x, y, w / 2 + 0.8, Math.max(h, nr * rh) / 2 + 0.8);

  } else if (t === 'axes') {
    // Оси графика. x,y — центр области; начало координат — её левый нижний угол.
    const w = clamp(num(el.w, 50), 14, 90), h = clamp(num(el.h, 26), 10, 44);
    const ox = x - w / 2, oy = y + h / 2;
    stroke(geo, [[ox, oy], [ox + w, oy]], { dAlong: 0.4, dSpread: 0.1, rows: 2, jitter: 0.09 });
    stroke(geo, [[ox, oy], [ox, oy - h]], { dAlong: 0.4, dSpread: 0.1, rows: 2, jitter: 0.09 });
    arrowHead(geo, { x: ox + w, y: oy }, 1, 0, 0.45, 1.8);
    arrowHead(geo, { x: ox, y: oy - h }, 0, -1, 0.45, 1.8);
    if (str(el.xlabel)) geo.label(ox + w, oy + 1.7, el.xlabel, 'sub', { anchor: 'r', d: 0.5 });
    if (str(el.ylabel)) geo.label(ox + 1.2, oy - h - 0.2, el.ylabel, 'sub', { anchor: 'l', d: 0.5 });
    bounds = rectB(x, y, w / 2 + 0.8, h / 2 + 0.8);

  } else {
    return null;
  }

  // Анимация самого объекта: spin — вращение вокруг вертикали, turn — в плоскости экрана, pulse — биение,
  // orbit — обращение вокруг другого элемента.
  const flat = ['icon', 'box', 'circle', 'node'].includes(t);
  if (flat && (el.spin || el.turn || el.pulse || el.orbit)) {
    geo.xf = { cx: x, cy: y, spin: num(el.spin, 0), turn: num(el.turn, 0), pulse: el.pulse ? 0.12 : 0, tiltX: 0, tiltZ: 0, R: extent, shade: false };
  } else if (geo.xf && el.turn) {
    geo.xf.turn = num(el.turn, 0);
  }
  let ring = null;
  if (geo.xf && el.orbit && typeof el.orbit === 'object') {
    const C = endpoint(el.orbit.around ?? el.orbit.id, resolve);
    if (C) {
      const r = clamp(num(el.orbit.r, 16), 4, 46);
      geo.xf.orbit = { around: str(el.orbit.around ?? el.orbit.id), cx: C.cx, cy: C.cy, r, speed: clamp(num(el.orbit.speed, 0.6), -3, 3), phase: Math.random() * 6.28 };
      ring = { t: 'orbitring', x: C.cx, y: C.cy, r };
      moving = true;
    }
  }

  if (el._anim) {
    if (!geo.xf) geo.xf = { cx: num(el._px, bounds?.cx ?? x), cy: num(el._py, bounds?.cy ?? y), spin: 0, turn: 0, pulse: 0, tiltX: 0, tiltZ: 0, R: extent, shade: false };
    else if (el._px != null) { geo.xf.cx = el._px; geo.xf.cy = el._py; }
    Object.assign(geo.xf, el._anim);
  }
  // глубина и прозрачность части сценки: фон уходит назад и не спорит с главным предметом
  if (el._z) { if (geo.xf) geo.xf.cz = (geo.xf.cz || 0) + el._z; else for (let i = 7; i < geo.a.length; i += 8) geo.a[i] += el._z; }
  if (el._alpha != null && el._alpha < 1) for (let i = 2; i < geo.a.length; i += 8) geo.a[i] *= el._alpha;
  if (!geo.n && !geo.labels.length) return null;
  // Большие рамки и круги — вместилища: внутри них можно ставить другие элементы.
  // Рой — облако: поверх него и внутри него тоже можно рисовать.
  const container = t === 'zone' || t === 'axes' || t === 'orbitring' || t === 'swarm'
    || (t === 'box' && num(el.w, 22) >= 30 && num(el.h, 10) >= 16) || (t === 'circle' && num(el.r, 6) >= 10);
  return { geo: geo.finish(), labels: geo.labels, bounds, rects, container, link: t === 'arrow' || t === 'line' || t === 'flow', moving, ring, type: t };
}

// Как собирается фигура — по смыслу элемента, иначе случайно из подходящих.
function assembly(type, built) {
  if (built.link || type === 'path' || type === 'axes' || type === 'chart' || type === 'orbitring') return 'trace';   // прорисовывается вдоль линии
  if (type === 'bars' || type === 'levels' || type === 'pictogram') return 'pour';
  if (type === 'venn' || type === 'net' || type === 'nest' || type === 'table') return 'trace';   // прорисовывается
  if (type === 'stack') return 'pour';
  if (type === 'scale') return 'swirl';
  if (type === 'pic') return pick(['rise', 'swirl', 'sweep', 'pour']);
  if (type === 'solid' || type === 'param' || type === 'swarm') return pick(['swirl', 'swirl', 'rise']);
  if (type === 'circle' || type === 'node') return pick(['swirl', 'rise']);
  if (type === 'card' || type === 'box') return pick(['rise', 'pour', 'sweep']);
  if (type === 'zone') return 'sweep';
  if (type === 'text') return 'sweep';
  return pick(['rise', 'swirl', 'sweep', 'pour']);
}

// ───────── сцена: раскладывает элементы по ячейкам и применяет кадры сценария ─────────
// Экран делится на 4 колонки × 2 ряда. Каждый объект занимает свою ячейку (или несколько соседних) —
// поэтому объекты никогда не накладываются. Не хватило места — слайд взрывается, и следующий собирается с чистого листа.

const LINKS = ['arrow', 'line', 'flow'];
const typeOf = e => str(e.t || e.type).toLowerCase();
const isLink = e => LINKS.includes(typeOf(e));
const COLS = 4, GX0 = 4, CW = 23, GY0 = 7, GYM = 29.5, GY1 = 52;
const PLACED = ['levels', 'venn', 'pictogram', 'pic', 'icon', 'box', 'card', 'circle', 'text', 'solid', 'param', 'swarm', 'bars', 'chart', 'steps', 'scene', 'stack', 'net', 'scale', 'nest', 'table'];
const CAPTIONED = ['pic', 'icon', 'circle', 'solid', 'param', 'swarm'];     // под ними подписи — сам объект чуть выше центра ячейки
const _fv = new Float32Array(3);

// Раскладки слайда (LAYOUTS, layoutOf) — в общем модуле layouts.js: им пользуется и сервер.

/** Какую ячейку и какой размер просит элемент. layout — раскладка текущего слайда. */
function wantCell(el, type, layout = null) {
  const slot = layout && el.slot != null ? layout[String(el.slot).toLowerCase().trim()] : null;
  if (slot) return { ...slot };
  let col, row;
  const m = /^\s*([1-4])\s*([abаб])|^\s*([abаб])\s*([1-4])/i.exec(str(el.cell));
  if (m) { col = +(m[1] || m[4]) - 1; row = /[bб]/i.test(m[2] || m[3]) ? 1 : 0; }
  else { col = clamp(Math.floor((num(el.x, 50) - GX0) / CW), 0, COLS - 1); row = num(el.y, 18) > GYM ? 1 : 0; }
  let span = clamp(Math.round(num(el.span, 0)), 0, COLS), tall = !!el.tall;
  const items = Array.isArray(el.items) ? el.items.length : Array.isArray(el.points) ? el.points.length : 0;
  if (type === 'steps') {
    if (str(el.dir).toLowerCase().startsWith('v')) { tall = true; span ||= 2; }
    else span = Math.max(span, clamp(Math.ceil(items * 11 / CW), 2, COLS));
  } else if (type === 'bars' || type === 'stack') span = Math.max(span, clamp(Math.ceil(items * 5.5 / CW), 2, COLS));
  else if (type === 'chart' || type === 'net' || type === 'scale' || type === 'table') span = Math.max(span, 2);
  else if (type === 'nest') { span = Math.max(span, 2); tall = true; }
  else if (type === 'text') {
    const kind = 't-' + (['s', 'm', 'l', 'xl'].includes(el.size) ? el.size : 'm');
    span = Math.max(span, clamp(Math.ceil((measure(str(el.text ?? el.label).replace(/\\n/g, '\n'), kind) * 0.85 + 2) / CW), 1, COLS));
  } else if (type === 'card' && !span) {
    const longest = Math.max(0, ...(Array.isArray(el.rows) ? el.rows : []).map(r => measure(str(r), 'row', !!el.mono)));
    span = longest > CW - 5 ? 2 : 1;
  }
  span ||= 1;
  return { col: clamp(col, 0, COLS - span), row, span, tall };
}

// Объект → стрелка от него → объект, к которому она ведёт: так и должно появляться, как бы модель ни перечислила.
function narrative(items) {
  const objs = items.filter(e => !isLink(e)), links = items.filter(isLink);
  const fresh = new Set(objs.map(e => String(e.id))), used = new Set(), out = [], shown = new Set();
  const ref = v => (typeof v === 'string' || typeof v === 'number' ? String(v).split('.')[0] : null);
  for (const o of objs) {
    const id = String(o.id);
    for (const a of links) {                       // стрелки, ведущие к этому объекту от уже показанного
      if (used.has(a) || ref(a.to) !== id) continue;
      const f = ref(a.from);
      if (f === null || !fresh.has(f) || shown.has(f)) { out.push(a); used.add(a); }
    }
    out.push(o); shown.add(id);
    for (const a of links) {                       // стрелки от него к тому, что уже стоит на экране
      if (used.has(a) || ref(a.from) !== id) continue;
      const t = ref(a.to);
      if (t === null || !fresh.has(t) || shown.has(t)) { out.push(a); used.add(a); }
    }
  }
  for (const a of links) if (!used.has(a)) out.push(a);
  return out;
}

/** Число в надписи набегает от нуля — главный приём анимированной инфографики. Годы, время и дроби не трогаем. */
function countUp(node, text, delay) {
  const m = /-?\d[\d\u00a0 ]*(?:[.,]\d+)?/.exec(text);
  if (!m || /[:/]/.test(text)) return;
  const raw = m[0].replace(/[\u00a0 ]/g, ''), dec = (raw.split(/[.,]/)[1] || '').length;
  const target = parseFloat(raw.replace(',', '.'));
  if (!Number.isFinite(target) || target === 0 || (dec === 0 && target >= 1000 && target <= 2100 && !/[\u00a0 ]/.test(m[0]))) return;
  const fmt = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: dec, maximumFractionDigits: dec });
  const pre = text.slice(0, m.index), post = text.slice(m.index + m[0].length), tn = node.lastChild;
  if (!tn || tn.nodeType !== 3) return;
  const t0 = performance.now() + delay * 1000, dur = 1100;
  tn.textContent = pre + fmt.format(0) + post;
  const step = now => {
    const k = Math.min(1, Math.max(0, (now - t0) / dur)), v = target * (1 - (1 - k) ** 3);
    tn.textContent = pre + fmt.format(k >= 1 ? target : v) + post;
    if (k < 1 && node.isConnected) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

const HOME = { x: 0, y: 0, z: 0, zoom: 1, yaw: 0, pitch: 0 };          // покой: шар в центре
const PULLBACK = { x: 0, y: 1.5, z: 0, zoom: 0.74, yaw: 0, pitch: 0 };  // пока летит стая — широкий план, чтобы она вся была в кадре

const SCENE_SHOT = { x: 0, y: 0.6, z: 0, zoom: 1, yaw: 0, pitch: 0 };       // сценка во весь экран

export class Scene {
  constructor(engine, layer) {
    this.engine = engine;
    this.layer = layer;           // контейнер надписей
    this.els = new Map();         // id → { bounds, rects, node, cells, moving, base }
    this.groups = new Map();      // id составного элемента → id его частей
    this.grid = [new Array(COLS).fill(null), new Array(COLS).fill(null)];
    this.auto = 0;
    this.layout = null;           // раскладка текущего слайда
    this.layoutName = null;
    this.placed = [];             // объекты в ячейках, от старых к новым
    this.placedType = new Map();
    this.specs = new Map();       // описания всех объектов текущего ответа — чтобы вернуть нужный на новый слайд
    // Как ведёт камера: light — кадр неподвижен, внимание ведут свет и появление; soft — почти неподвижен, лёгкий наезд
    // к тому, о ком фраза, соседи остаются в кадре; cinema — наезды и повороты (как было). По умолчанию — soft.
    this.camMode = 'soft';
    this.revealed = new Set();    // о ком на этом слайде уже рассказали — они видны; остальные пока в тени
    this.shadowOn = false;        // тени — только на слайдах объяснений (не в сценках «покажи»)
    // Один слайд — одна фраза (его решение 01.12.2026): слайд собирается целиком и сразу, без тени и без света,
    // перескакивающего по объектам. false — прежний режим (слайд на несколько фраз, свет ведёт по объектам).
    this.wholeSlide = true;
  }

  /** Новый ответ: забыть объекты прошлого. */
  forget() { this.specs.clear(); }

  setCamMode(mode) { this.camMode = ['light', 'soft', 'cinema'].includes(mode) ? mode : 'soft'; this._lastShot = null; }

  /** Разобрать слайд: по умолчанию — взрывом от середины. */
  clear(style = 'none', keep = null, flight = 0) {
    // без взлёта стаей: песок прямо перетекает в шар или в следующие фигуры; при «меньше движения» — растворение
    if (this.els.size && (flight > 0 || this.engine.still)) this.engine.flock(flight || 0.9);
    this.engine.drift = 0;
    this._camGen = (this._camGen || 0) + 1;
    this.engine.shot(HOME, 1.4);
    for (const { node } of this.els.values()) this._fade(node);
    this.els.clear(); this.groups.clear();
    for (const r of this.grid) r.fill(null);
    this.placed = []; this.placedType.clear();
    this.layout = null; this.layoutName = null;
    this.engine.clear(style, keep);
  }

  _fade(node) {
    if (!node) return;
    node.classList.remove('in');
    setTimeout(() => node.remove(), 320);
  }

  remove(id, style = 'melt', quiet = false) {
    for (const r of this.grid) for (let c = 0; c < COLS; c++) if (r[c] === id) r[c] = null;
    if (this.placedType.has(id)) { this.placed = this.placed.filter(x => x !== id); this.placedType.delete(id); }
    const parts = this.groups.get(id);
    if (parts) {
      this.groups.delete(id);
      parts.forEach(p => this.remove(p, style, true));          // части — тихо, песок раздаётся один раз в конце
      if (!quiet) this.engine._rebalance();
      return;
    }
    const rec = this.els.get(id);
    if (!rec) return;
    this.els.delete(id);
    this._fade(rec.node);
    this.engine.remove(id, style, 1, null, null, quiet);
  }

  // ───────── ячейки ─────────

  _isFree(grid, col, row, span, tall) {
    if (col < 0 || col + span > COLS) return false;
    for (let c = col; c < col + span; c++) for (const r of tall ? [0, 1] : [row]) if (grid[r][c]) return false;
    return true;
  }
  /** Ближайшее к желаемому свободное место нужного размера или null. */
  _findFree(grid, want) {
    let best = null, bestCost = Infinity;
    for (const row of want.tall ? [0] : [0, 1]) for (let col = 0; col + want.span <= COLS; col++) {
      if (!this._isFree(grid, col, row, want.span, want.tall)) continue;
      const cost = Math.abs(col - want.col) + (want.tall ? 0 : Math.abs(row - want.row) * 1.6);
      if (cost < bestCost) { bestCost = cost; best = { col, row, span: want.span, tall: want.tall }; }
    }
    return best;
  }
  _mark(grid, p, id) { for (let c = p.col; c < p.col + p.span; c++) for (const r of p.tall ? [0, 1] : [p.row]) grid[r][c] = id; }

  /** Поместятся ли все новые объекты кадра на текущий слайд. */
  _fits(items) {
    const g = this.grid.map(r => r.slice());
    for (const e of items) {
      const type = typeOf(e);
      if (!PLACED.includes(type) || (e.orbit && typeof e.orbit === 'object')) continue;
      const p = this._findFree(g, wantCell(e, type, this.layout));
      if (!p) return false;
      this._mark(g, p, 1);
    }
    return true;
  }

  /** Ставит объект в ячейку: возвращает его копию с центром и размером места или null, если места нет. */
  _place(el, id, type) {
    if (!PLACED.includes(type) || (el.orbit && typeof el.orbit === 'object')) return el;
    const p = this._findFree(this.grid, wantCell(el, type, this.layout));
    if (!p) return null;
    this._mark(this.grid, p, id);
    this.placed.push(id); this.placedType.set(id, type);
    const x0 = GX0 + p.col * CW, w = p.span * CW, y0 = p.tall ? GY0 : p.row ? GYM : GY0, h = p.tall ? GY1 - GY0 : (GY1 - GY0) / 2;
    const lift = CAPTIONED.includes(type) && (el.label || el.sub) ? (el.sub ? 2.3 : 1.4) : 0;
    return { ...el, x: x0 + w / 2, y: y0 + h / 2 - lift, _w: w, _h: h };
  }

  // ───────── сценка ─────────

  /**
   * Превращает части сценки в элементы. Координаты сценки — холст 100 × 60, y вниз (как в SVG);
   * сценка вписывается в своё место на экране (x, y — центр, _w × _h — размер).
   */
  _sceneParts(el, id) {
    const W = num(el._w, 96), H = num(el._h, 52), cx = num(el.x, 50), cy = num(el.y, 27.5);
    const k = Math.min(W / 100, H / 60), ox = cx - 50 * k, oy = cy - 30 * k;
    const MX = v => ox + num(v, 50) * k, MY = v => oy + num(v, 30) * k;
    // формула от времени t; i — номер повтора, n — число повторов
    const ex = (src, i, n, scale = 1) => {
      if (src == null || src === '' || src === 0) return null;
      if (typeof src === 'number') return () => src * scale;
      const f = compileExpr(String(src).replace(/\bi\b/g, 'u').replace(/\bn\b/g, 'v'));
      return f ? t => f(i, n, t) * scale : null;
    };
    const arr = (v, len) => (Array.isArray(v) && v.length >= len && v.slice(0, len).every(q => Number.isFinite(+q)) ? v.map(Number) : null);
    const out = [];
    const svgReady = el._svg || (typeof el.svg === 'string' ? this._svgReady?.get(el.svg) : null);
    const parts = svgReady ? svgReady.parts.map((p, j) => toPart(p, j + (el._from || 0)))
      : (Array.isArray(el.parts) ? el.parts : []).filter(p => p && typeof p === 'object').slice(0, 40);
    parts.forEach((p, pi) => {
      const type = str(p.t ?? p.type).toLowerCase(), reps = Math.round(clamp(num(p.repeat, 1), 1, 12));
      for (let i = 0; i < reps; i++) {
        const sid = `${id}.${p.id != null ? String(p.id).replace(/[^\w-]/g, '') : 'p' + pi}${reps > 1 ? '_' + i : ''}`;
        const anim = {}, fdx = ex(p.dx, i, reps, k), fdy = ex(p.dy, i, reps, k), frot = ex(p.rot, i, reps, DEG), fsc = ex(p.scale, i, reps);
        if (fdx) anim.fdx = fdx; if (fdy) anim.fdy = fdy; if (frot) anim.frot = frot; if (fsc) anim.fsc = fsc;
        const has = Object.keys(anim).length > 0, pv = arr(p.pivot, 2);
        const base = { id: sid, _anim: has ? anim : null, _px: pv ? MX(pv[0]) : null, _py: pv ? MY(pv[1]) : null, _z: clamp(num(p.z, 0), -60, 12) * k, _alpha: p.alpha == null ? null : clamp(num(p.alpha, 1), 0.15, 1) };
        if (type === 'raster') {
          // часть SVG: формулы data-* важнее анимации SMIL; у SMIL сдвиг — в единицах холста, поворот — в градусах
          const S = p.smil || {};
          if (!anim.fdx && S.dx) anim.fdx = t => S.dx(t) * k;
          if (!anim.fdy && S.dy) anim.fdy = t => S.dy(t) * k;
          if (!anim.frot && S.rot) anim.frot = t => S.rot(t) * DEG;
          if (!anim.fsc && S.scale) anim.fsc = t => S.scale(t);
          if (S.sx) { anim.fsx = t => S.sx(t); anim.fsy = t => S.sy(t); }
          if (!pv && S.pivot) { base._px = MX(S.pivot[0]); base._py = MY(S.pivot[1]); }
          if (Object.keys(anim).length) base._anim = anim;
          out.push({ ...base, t: 'sraster', label: str(p.label).slice(0, 24), _form: p.form, _m: { ox, oy, k } });
        } else if (type === 'emit') {
          const f = arr(p.from, 4) || (arr(p.from, 2) ? [p.from[0], p.from[1], p.from[0], p.from[1]].map(Number) : null), v = arr(p.v, 2) || [0, 0];
          if (!f) continue;
          const life = clamp(num(p.life, 1.5), 0.2, 12), g = num(p.g, 0), sp = Math.abs(num(p.spread, 1));
          // куда долетают частицы — чтобы камера знала размеры сценки
          const ex1 = f[0] + v[0] * life, ey1 = f[1] + v[1] * life + 0.5 * g * life * life, fl = p.floor == null ? null : num(p.floor, 60);
          const bx0 = Math.min(f[0], f[2], ex1), bx1 = Math.max(f[0], f[2], ex1), by0 = Math.min(f[1], f[3], ey1), by1 = Math.min(Math.max(f[1], f[3], ey1), fl ?? 1e9);
          out.push({ ...base, t: 'emit', n: num(p.n, 500), _e: {
            x0: MX(f[0]), y0: MY(f[1]), x1: MX(f[2]), y1: MY(f[3]), vx: v[0] * k, vy: v[1] * k, spread: sp * k, g: g * k, life,
            floor: fl == null ? null : MY(fl), fade: num(p.fade, 0.15), depth: num(p.depth, 0.5),
            box: rectB(MX((bx0 + bx1) / 2), MY((by0 + by1) / 2), (bx1 - bx0) * k / 2 + 0.5, (by1 - by0) * k / 2 + 0.5),
          } });
        } else if (type === 'pic') {
          out.push({ ...base, t: 'pic', q: p.q, emoji: p.emoji, flip: !!p.flip, motion: str(p.motion) || 'still', x: MX(p.x), y: MY(p.y), s: clamp(num(p.s, 12) * k, 2, 60), _free: true });
        } else if (type === 'rig') {
          out.push({ ...base, t: 'solid', shape: str(p.kind ?? p.shape), action: str(p.action), x: MX(p.x), y: MY(p.y), s: clamp(num(p.s, 30) * k, 3, 60), _free: true });
        } else if (type === 'wave' || type === 'param') {
          out.push({ ...base, t: 'param', fx: p.fx ?? 'u', fy: p.fy, fz: p.fz ?? '0', u: p.u ?? [-1, 1], v: p.v2, n: num(p.n, 500), x: MX(p.x), y: MY(p.y), s: clamp(num(p.s, 30) * k, 2, 120), _free: true });
        } else {
          // контуры: путь, линия, круг (со спицами), прямоугольник, ломаная
          let d = '';
          if (type === 'path') d = str(p.d);
          else if (type === 'line') { const q = arr(p.p, 4); if (q) d = `M${q[0]} ${q[1]} L${q[2]} ${q[3]}`; }
          else if (type === 'circle') {
            const c = arr(p.c, 2) || [50, 30], r = Math.abs(num(p.r, 5));
            d = `M${c[0] - r} ${c[1]} a${r} ${r} 0 1 0 ${2 * r} 0 a${r} ${r} 0 1 0 ${-2 * r} 0`;
            for (let s = 0, m = Math.round(clamp(num(p.spokes, 0), 0, 12)); s < m; s++) { const a = (s / m) * 6.2832; d += ` M${c[0]} ${c[1]} L${(c[0] + Math.cos(a) * r).toFixed(2)} ${(c[1] + Math.sin(a) * r).toFixed(2)}`; }
            if (base._px == null) { base._px = MX(c[0]); base._py = MY(c[1]); }
          } else if (type === 'rect') { const b = arr(p.box, 4); if (b) d = `M${b[0]} ${b[1]} h${b[2]} v${b[3]} h${-b[2]} Z`; }
          else if (type === 'poly') { const q = Array.isArray(p.pts) ? p.pts.map(Number).filter(Number.isFinite) : []; for (let j = 0; j + 1 < q.length; j += 2) d += (j ? ' L' : 'M') + q[j] + ' ' + q[j + 1]; if (d && p.close !== false) d += ' Z'; }
          if (!d) continue;
          out.push({ ...base, t: 'spath', d, w: p.w, fill: p.fill, dashed: !!p.dashed, _m: { ox, oy, k } });
        }
      }
    });
    return out;
  }

  /** Собирает сценку из частей. Возвращает id появившихся элементов. */
  _addScene(el, id, delay) {
    const ids = [];
    this._sceneParts(el, id).forEach((p, j) => ids.push(...this._build(p, String(p.id), delay + Math.min(0.3, j * 0.02))));
    return ids;
  }

  /** Подготовить сценку: растр частей SVG и силуэты по словам (силуэты ждём не дольше wait мс). */
  async preloadScene(spec, wait = 1800) {
    let parts = spec?.parts || [];
    if (typeof spec?.svg === 'string') {
      this._svgReady ||= new Map();
      if (!this._svgReady.has(spec.svg)) this._svgReady.set(spec.svg, await prepareSvg(spec.svg));
      const P = this._svgReady.get(spec.svg);
      parts = P ? P.parts.map((p, j) => toPart(p, j)) : [];
    }
    const qs = [...new Set(parts.filter(p => p && str(p.t).toLowerCase() === 'pic' && p.q).map(p => String(p.q)))];
    if (!qs.length) return;
    await Promise.race([Promise.all(qs.map(q => loadIconByWord(q))), new Promise(r => setTimeout(r, wait))]);
  }
  /** Готов ли рисунок сценки (для проигрывателя: ждать ли перед кадром). */
  sceneReady(spec) { return typeof spec?.svg !== 'string' || !!this._svgReady?.has(spec.svg); }

  /**
   * Пришла раскадровка ответа: песок взлетает стаей сразу, не дожидаясь первого кадра (он придёт через 0,5–1,5 с).
   * Фигуры потом собираются прямо из летящей стаи — полёт не продлевается, и голос начинается раньше.
   */
  beginAnswer() {
    // Шар ждёт первого кадра и сам рассыпается в слайд — без отдельного взлёта стаей (его решение 01.12.2026).
  }

  /**
   * Отсчёт из песка, пока модель ищет в сети: цифры from…1, каждая перетекает в следующую; потом песок взлетает
   * стаей, и из неё собирается первый слайд. done(true) — отсчёт кончился; done(false) — его прервал новый вопрос.
   */
  async countdown(from = 3, step = 1, done = () => {}) {
    this.clear(); this.shadowOn = false;
    const gen = this._camGen;
    const glyph = k => `<svg viewBox='0 0 100 60'><text x='50' y='47' font-size='46' font-weight='700' font-family='Arial, Helvetica, sans-serif' text-anchor='middle'>${k}</text></svg>`;
    const digits = Array.from({ length: Math.max(1, from) }, (_, j) => from - j);
    await Promise.all(digits.map(k => this.preloadScene({ svg: glyph(k) }, 0)));
    let prev = null;
    for (const k of digits) {
      if (gen !== this._camGen) return done(false);
      if (prev) {                                                 // песок прежней цифры перетекает в следующую
        const parts = this.groups.get(prev) || [];
        const idx = parts.flatMap(p => this.engine.byId.get(p)?.idx || []);
        for (const p of parts) this.remove(p, 'none', true);
        this.groups.delete(prev);
        this._prefer = idx.length ? idx : null;
      }
      const id = 'cd' + k, ids = this._addScene({ svg: glyph(k), x: 50, y: 27.5, _w: 98, _h: 54 }, id, 0.02);
      this.groups.set(id, ids); prev = id;
      await new Promise(r => setTimeout(r, step * 1000));
    }
    if (gen !== this._camGen) return done(false);
    this.clear('none', null, 0);                                   // песок цифры перетекает во вводный слайд
    done(true);
  }

  /** Режим «покажи»: весь песок стаей превращается в одну сценку во весь экран. */
  showScene(spec) {
    this.showSceneStart();
    this._labelExtra = 1.5;
    const ids = this._addScene({ parts: spec?.parts, svg: spec?.svg, x: 50, y: 27.5, _w: 98, _h: 54 }, 'show', 0.15);
    this._labelExtra = 0;
    this.groups.set('show', ids);
    return ids.length;
  }

  /** Начало сценки, которая приходит по частям: песок взлетает стаей, камера встаёт на весь холст. */
  showSceneStart() {
    this.clear();
    this.shadowOn = false;
    this.specs.clear();
    if (this.engine.still) this.engine.flock(1.4);
    this.groups.set('show', []);
    this._showN = 0;
    const gen = this._camGen;
    setTimeout(() => { if (gen === this._camGen) this.engine.shot(SCENE_SHOT, 1.5); }, 1000);
  }

  /** Очередная часть потоковой сценки (фрагмент SVG): растр и сразу в песок. Части добавляются строго по порядку. */
  addScenePart(fragment) {
    const gen = this._camGen;
    this._partQ = (this._partQ || Promise.resolve()).then(async () => {
      const P = await prepareSvg(fragment);
      if (!P || gen !== this._camGen) return;
      await this.preloadScene({ parts: P.parts.map((p, j) => toPart(p, j)) }, 1200);      // силуэт по слову — до сборки
      if (gen !== this._camGen) return;
      const ids = this._addScene({ _svg: P, _from: this._showN, x: 50, y: 27.5, _w: 98, _h: 54 }, 'show', 0.05);
      this._showN += P.parts.length;
      this.groups.set('show', [...(this.groups.get('show') || []), ...ids]);
    }).catch(err => console.warn('часть сценки не собрана', err));
    return this._partQ;
  }

  /** Раскрывает цепочку шагов в узлы и стрелки внутри её места на экране. */
  _expand(el, id) {
    const items = (Array.isArray(el.items) ? el.items : []).map(it => (typeof it === 'object' && it ? { label: str(it.label), sub: str(it.sub), broken: !!it.broken } : { label: str(it), sub: '', broken: false })).filter(it => it.label).slice(0, 6);
    if (items.length < 2) return null;
    // «поломка» в цепочке (подделанный блок, сорванный шаг): шаг перечёркнут, связи после него — пунктиром
    const brokenAt = Number.isFinite(+el.broken) && +el.broken > 0 ? +el.broken : items.findIndex(it => it.broken) + 1;
    if (brokenAt > 0 && items[brokenAt - 1]) items[brokenAt - 1].broken = true;
    const W = num(el._w, 70), H = num(el._h, 22), x = num(el.x, 50), y = num(el.y, 26);
    // в ряд не помещаются (узкая ячейка) — столбиком, подписи справа
    const vertical = str(el.dir).toLowerCase().startsWith('v') || ((W - 6) / items.length < 6.5 && H >= items.length * 5 + 8);
    const out = [];
    items.forEach((it, i) => {
      const f = i / (items.length - 1) - 0.5;
      out.push({ id: `${id}.${i + 1}`, t: 'node', num: i + 1, label: it.label, sub: it.sub, side: vertical ? 'r' : '', broken: it.broken,
        _fit: vertical ? W - 9 : Math.max(8, (W - 6) / items.length - 1.5),
        x: vertical ? x - W / 2 + 4.5 : x + f * (W - Math.max(12, (W - 6) / items.length)), y: vertical ? y + f * (H - 12) : y - 3 });
    });
    for (let i = 1; i < items.length; i++) out.push({ id: `${id}.${i}>`, t: 'arrow', from: `${id}.${i}`, to: `${id}.${i + 1}`, bend: 0, dashed: brokenAt > 0 && i >= brokenAt });
    return out;
  }

  /** Добавляет элемент. Возвращает список id того, что появилось на экране. */
  add(el, delay = 0) {
    if (!el || typeof el !== 'object') return [];
    const id = el.id != null && el.id !== '' ? String(el.id) : `_${++this.auto}`;
    const type = typeOf(el);
    // Превращение: песок прежней фигуры (с тем же id или указанной в morph) перетекает в новую.
    let prefer = this.preferNext?.get(id) || null;
    const src = el.morph != null ? String(el.morph) : (this.els.has(id) ? id : null);
    if (!prefer && src && this.engine.byId.has(src)) { prefer = this.engine.byId.get(src).idx.slice(); if (src !== id) this.remove(src, 'none', true); }
    this.remove(id, 'none', !!prefer);
    this._prefer = prefer;
    const placed = this._place(el, id, type);
    if (!placed) return [];                         // места нет — объект не рисуем, чем накладывать на другие
    if (type === 'scene') {
      const ids = this._addScene(placed, id, delay);
      // подпись под рисунком (у слайда из нескольких рисунков: «Радость», «Боль», «Страх»)
      const cap = str(el.label);
      if (cap && ids.length) {
        const B = this._box(ids);
        if (B) ids.push(...this._build({ t: 'text', text: cap, size: 's', x: (B.x0 + B.x1) / 2, y: Math.min(52, B.y1 + 2.2) }, `${id}.cap`, delay + 0.4));
      }
      if (ids.length) this.groups.set(id, ids); else this.remove(id);
      return ids;
    }
    if (type === 'steps') {
      const parts = this._expand(placed, id);
      if (!parts) { this.remove(id); return []; }
      const ids = [], nodes = parts.filter(p => p.t === 'node').length;
      // узлы появляются по очереди, связь — сразу перед следующим узлом
      parts.forEach((p, k) => ids.push(...this._build(p, String(p.id), delay + (p.t === 'node' ? k * 0.5 : (k - nodes) * 0.5 + 0.28))));
      if (ids.length) this.groups.set(id, ids);
      return ids;
    }
    return this._build(placed, id, delay);
  }

  _build(el, id, delay) {
    const resolve = rid => this.els.get(rid)?.bounds || this._groupBounds(rid);
    const taken = [];
    for (const [oid, rec] of this.els) for (const r of rec.rects) taken.push({ r, id: oid });
    const free = r => !taken.some(o => hit(r, o.r));
    // Путь стрелки чист, если не задевает чужие элементы (свои концы не в счёт).
    const pathClear = (poly, ends) => {
      const skip = new Set();
      for (const e of ends) if (typeof e === 'string' || typeof e === 'number') { skip.add(String(e)); (this.groups.get(String(e)) || []).forEach(p => skip.add(p)); }
      return !taken.some(o => !skip.has(o.id) && poly.some(q => q[0] > o.r.x0 && q[0] < o.r.x1 && q[1] > o.r.y0 && q[1] < o.r.y1));
    };
    let built = null;
    try { built = buildElement(el, resolve, free, pathClear); } catch (err) { console.warn('Элемент не построен', el, err); }
    // предмет без формы (нет сети, нет такой иконки) — хотя бы карточка с его названием
    if (!built && typeOf(el) === 'pic' && (el.label || el.sub)) { try { built = buildElement({ ...el, t: 'card', title: el.label, rows: el.sub ? [el.sub] : [] }, resolve, free, pathClear); } catch {} }
    if (!built) { this.remove(id); return []; }
    const prefer = this._prefer; this._prefer = null;
    if (built.geo.n && !this.engine.add(id, built.geo, delay, assembly(built.type, built), prefer)) { this.remove(id); return []; }
    const rects = built.rects.slice();
    if (!built.container && !built.link && !built.moving) rects.push(toRect(built.bounds));
    const ends = built.link ? [el.from, el.to].map(v => (typeof v === 'string' || typeof v === 'number' ? String(v).split('.')[0] : null)) : null;
    this.els.set(id, { bounds: built.bounds, rects, node: this._labels(id, built.labels, delay), moving: built.moving, base: { x: num(el.x, 50), y: num(el.y, 26) }, ends });
    // Заметка сбоку (карточка или текст в ячейке для заметок) — то, что читают, а не слушают: видна сразу, без света.
    // карточки и текст не прячем никогда: в тени от них оставалась пустая рамка без надписей
    const note = built.type === 'card' || built.type === 'text';
    if (note) this.revealed.add(id);
    else if (this.shadowOn && !this.revealed.has(id)) {
      const r = this.engine.byId.get(id);
      if (r) { r.levelT = 0.26; r.boost = 0.7; }
      this.els.get(id).node?.classList.add('shadow');
    }
    const ids = [id];
    if (built.ring) { ids.push(...this._build({ ...built.ring, id: id + '~' }, id + '~', delay)); this.groups.set(id + '+', ids.slice()); }
    return ids;
  }

  // Стрелку можно вести и к составному элементу целиком — берём общий прямоугольник его частей.
  _groupBounds(id) {
    const parts = this.groups.get(id);
    if (!parts) return null;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of parts) {
      const b = this.els.get(p)?.bounds;
      if (!b || p.endsWith('>')) continue;
      const l = b.rad ?? b.l, r = b.rad ?? b.r, t = b.rad ?? b.t, bt = b.rad ?? b.b;
      x0 = Math.min(x0, b.cx - l); x1 = Math.max(x1, b.cx + r); y0 = Math.min(y0, b.cy - t); y1 = Math.max(y1, b.cy + bt);
    }
    return Number.isFinite(x0) ? rectB((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2) : null;
  }

  _labels(id, labels, delay) {
    if (!labels.length || !this.layer) return null;
    delay += this._labelExtra || 0;
    const node = document.createElement('div');
    node.className = 'el';
    node.dataset.id = id;
    for (const L of labels) {
      const d = document.createElement('div');
      d.className = `lb ${L.kind}${L.mono ? ' mono' : ''}${L.anchor !== 'c' ? ' a-' + L.anchor : ''}${L.cls ? ' ' + L.cls : ''}`;
      d.style.setProperty('--x', L.x.toFixed(2));
      d.style.setProperty('--y', L.y.toFixed(2));
      d.style.setProperty('--fs', (FS[L.kind] * L.scale).toFixed(3));
      d.style.transitionDelay = (delay + L.d).toFixed(2) + 's';
      if (L.n != null) { const b = document.createElement('b'); b.className = L.text ? 'n' : 'n solo'; b.textContent = L.n; d.append(b); }
      if (L.text) d.append(L.text);       // только как текст: в подписи могут попасть строки из интернета
      if (L.text && (L.kind === 'val' || /^t-(m|l|xl)$/.test(L.kind))) countUp(d, L.text, delay + L.d);
      node.append(d);
      // Задержка нужна только для появления; дальше она мешала бы мгновенно менять цвет при подсветке.
      setTimeout(() => { d.style.transitionDelay = '0s'; }, (delay + L.d + 0.7) * 1000);
    }
    this.layer.append(node);
    void node.offsetWidth;                // зафиксировать начальное состояние, чтобы сработал плавный показ
    node.classList.add('in');
    return node;
  }

  /** Каждый кадр: надписи плывут вместе со своим песком (то же общее поле) и идут за движущимися телами. */
  sync() {
    const t = this.engine.time;
    for (const [id, rec] of this.els) {
      if (!rec.node) continue;
      let bx = rec.bounds.cx, by = rec.bounds.cy, dz = 0, ox = 0, oy = 0;
      if (rec.moving) { const c = this.engine.centerOf(id); if (c) { ox = c.x - rec.base.x; oy = c.y - rec.base.y; dz = c.z; bx = c.x; by = c.y; } }
      field(bx - 50, 28.125 - by, t, _fv);
      rec.node.style.transform = `translate3d(${(ox + _fv[0]).toFixed(2)}cqw, ${(oy - _fv[1]).toFixed(2)}cqw, ${(dz + _fv[2]).toFixed(2)}cqw)`;
    }
  }

  focus(ids) {
    const set = new Set();
    for (const id of ids || []) {
      if (this.groups.has(id)) this.groups.get(id).forEach(p => set.add(p));
      else if (this.els.has(id)) set.add(id);
    }
    this._hot = [...set];
    // рассказанное остаётся видимым; связь видна, когда показаны оба её конца
    for (const id of set) this.revealed.add(id);
    for (const [lid, rec] of this.els) if (rec.ends && rec.ends.filter(Boolean).every(x => this.revealed.has(x) || (this.groups.get(x) || []).some(p => this.revealed.has(p)))) this.revealed.add(lid);
    const shadows = this.shadowOn && set.size > 0;
    this.engine.focus([...set], shadows ? [...this.revealed] : null);
    for (const [id, rec] of this.els) {
      if (!rec.node) continue;
      const hot = set.has(id), seen = !shadows || this.revealed.has(id);
      rec.node.classList.toggle('hot', hot);
      rec.node.classList.toggle('dim', set.size > 0 && !hot && seen);
      rec.node.classList.toggle('shadow', set.size > 0 && !hot && !seen);
    }
  }

  // ───────── камера-рассказчик ─────────

  /** Общий прямоугольник элементов (координаты холста) или null. */
  _box(ids) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    const seen = new Set();
    const put = id => {
      const rec = this.els.get(id); if (!rec || seen.has(id)) return;
      seen.add(id);
      if (rec.ends) { const ends = rec.ends.filter(Boolean); if (ends.length) { ends.forEach(x => (this.groups.get(x) || [x]).forEach(put)); return; } }
      const b = rec.bounds; let cx = b.cx, cy = b.cy;
      if (rec.moving) { const c = this.engine.centerOf(id); if (c) { cx = c.x; cy = c.y; } }
      const l = b.rad ?? b.l, r = b.rad ?? b.r, t = b.rad ?? b.t, bt = b.rad ?? b.b;
      x0 = Math.min(x0, cx - l); x1 = Math.max(x1, cx + r); y0 = Math.min(y0, cy - t); y1 = Math.max(y1, cy + bt);
    };
    for (const id of ids) { if (this.groups.has(id)) this.groups.get(id).forEach(put); else put(id); }
    return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
  }

  /** План камеры на элементы: в кадр с полями, крупно; на объёмные тела — под заметным углом. */
  _shotFor(ids, overview = false) {
    const all = !ids || !ids.length;
    const key = this.camMode + (overview ? 'o:' : 's:') + (ids || []).join('|');
    if (this._lastShot && this._lastShot.key === key) return this._lastShot.shot;
    if (this.camMode !== 'cinema') {
      // «Свет» и «мягкая»: в кадре весь слайд. «Мягкая» чуть подаётся к тому, о ком фраза, но так, чтобы соседи
      // оставались в кадре; заметно приближает только мелкую деталь, которую иначе не разглядеть. Без поворотов.
      const S = this._box([...this.els.keys()]);
      const fit = b => Math.min(100 / (b.x1 - b.x0 + 10), 56.25 / (b.y1 - b.y0 + 9));
      let shot = { ...HOME };
      if (S) shot = { x: (S.x0 + S.x1) / 2 - 50, y: 28.125 - (S.y0 + S.y1) / 2, z: 0, zoom: clamp(fit(S), 0.92, 1.12), yaw: 0, pitch: 0 };
      const B = this.camMode === 'soft' && !all && !overview ? this._box(ids) : null;
      if (B && S) {
        const tiny = Math.max(B.x1 - B.x0, B.y1 - B.y0) < 6;   // мельче ~6% ширины кадра — иначе не разглядеть
        const zoom = tiny ? Math.min(shot.zoom * 1.35, 1.6) : Math.min(shot.zoom * 1.1, Math.max(shot.zoom, fit(S) * 1.02));
        const tx = (B.x0 + B.x1) / 2 - 50, ty = 28.125 - (B.y0 + B.y1) / 2, k = tiny ? 0.6 : 0.3;
        let x = shot.x + (tx - shot.x) * k, y = shot.y + (ty - shot.y) * k;
        if (!tiny) {                                            // весь слайд должен остаться в кадре
          const hw = 50 / zoom, hh = 28.125 / zoom;
          x = clamp(x, S.x1 - 50 - hw, S.x0 - 50 + hw); y = clamp(y, 28.125 - S.y0 - hh, 28.125 - S.y1 + hh);
          if (!Number.isFinite(x) || S.x1 - S.x0 > 2 * hw) x = shot.x;
          if (!Number.isFinite(y) || S.y1 - S.y0 > 2 * hh) y = shot.y;
        }
        shot = { x, y, z: 0, zoom, yaw: 0, pitch: 0 };
      }
      this._lastShot = { key, shot };
      return shot;
    }
    const B = this._box(all ? [...this.els.keys()] : ids);
    if (!B) return { ...HOME };
    const w = B.x1 - B.x0, h = B.y1 - B.y0;
    let zoom = Math.min(100 / (w + 16), 56.25 / (h + 13));     // поля по бокам и снизу — под подписи
    zoom = overview || all ? clamp(zoom, 0.9, 1.3) : clamp(zoom, 1.0, 2.4);
    const k = this._shotN = (this._shotN || 0) + 1;
    const three = !all && ids.some(id => (this.groups.get(id) || [id]).some(p => this.engine.byId.get(p)?.xf));
    const yaw = overview || all ? [0.05, -0.05][k % 2] : [0.15, -0.13, 0.1, -0.17][k % 4] * (three ? 1.8 : 1);
    const pitch = overview || all ? 0 : [-0.05, 0.045, -0.03, 0.06][k % 4] * (three ? 1.6 : 1);
    const shot = { x: (B.x0 + B.x1) / 2 - 50, y: 28.125 - (B.y0 + B.y1) / 2, z: 0, zoom, yaw, pitch };
    this._lastShot = { key, shot };
    return shot;
  }

  /** Через at секунд — план камеры и подсветка; новый кадр отменяет запланированное старым. */
  _cue(at, ids, speed = 2, overview = false) {
    const gen = this._camGen;
    const go = () => {
      if (gen !== this._camGen) return;
      this.engine.shot(this._shotFor(ids, overview), speed);
      // подсвечены те, о ком фраза, и связи между ними
      const set = new Set(ids || []);
      if (set.size) for (const [lid, rec] of this.els) if (rec.ends && rec.ends.every(x => x && set.has(x))) set.add(lid);
      this._stage = ids && ids.length ? ids.slice() : null;       // кто сейчас «на сцене»
      this.focus([...set]);
    };
    if (at <= 0.02) go(); else setTimeout(go, at * 1000);
  }

  /** Когда диктор называет элемент: ищем в речи слово из его подписи. */
  _mentionAt(id, words, deep = false) {
    if (!words?.length) return null;
    const el = this.specs.get(id) || {};
    const rows = deep && Array.isArray(el.rows) ? el.rows : [];   // строки карточки — только чтобы вывести её из тени
    const text = [el.label, el.title, el.text, el.sub, ...rows, ...(Array.isArray(el.items) ? el.items.map(it => (it && typeof it === 'object' ? it.label : it)) : [])]
      .filter(v => typeof v === 'string').join(' ').toLowerCase();
    const stems = [...new Set(text.split(/[^a-zа-яё0-9]+/i).filter(w => w.length >= 4).map(w => w.slice(0, Math.min(5, w.length - 1))))];
    if (!stems.length) return null;
    for (const [w, t0] of words) {
      const s = String(w).toLowerCase().replace(/[^a-zа-яё0-9]/gi, '');
      if (s.length >= 4 && stems.some(st => s.startsWith(st))) return t0;
    }
    return null;
  }

  /** Главный объект слайда — с него начинается рассказ, если сценарий не сказал иного. */
  _mainOf() {
    const MAIN = ['main', 'h', 'whole', 'root', 'before', 'a', '1'];
    let best = null, rank = 99;
    for (const id of this.placed) {
      const el = this.specs.get(id) || {}, r = MAIN.indexOf(String(el.slot ?? ''));
      if (r >= 0 && r < rank) { rank = r; best = id; }
    }
    return best || this.placed[0] || null;
  }

  /**
   * Планы на фразу по сценарию: [{ ids, at }] — что показывать и в какой миг речи (сек от начала голоса, null — с начала).
   * Сценарий называет объект фразы (focus). Если он не назван или назван неверно, не гадаем вслепую:
   * ищем, какой объект слайда диктор называет словом из подписи; не нашли — остаёмся там, где были.
   */
  _shots(beat, words, first, added) {
    const known = id => this.els.has(id) || this.groups.has(id);
    const isLinkId = id => !!this.els.get(id)?.ends;
    let ids = Array.isArray(beat.focus) ? [...new Set(beat.focus.map(String).filter(known))] : [];
    if (!ids.length && !first) ids = added.filter(id => known(id) && !isLinkId(id)).slice(0, 2);
    if (!ids.length) {
      // сценарий промолчал: слушаем речь — какой объект слайда в ней назван первым
      const heard = this.placed.map(id => ({ id, t: this._mentionAt(id, words) })).filter(o => o.t != null).sort((a, b) => a.t - b.t);
      if (heard.length) ids = [heard[0].id];
      else if (first) { const m = this._mainOf(); if (m) ids = [m]; }
      else if (this._stage?.length) ids = this._stage.filter(known);        // держим прежний план
    }
    if (!ids.length) return [];
    if (ids.length === 1) return [{ ids, at: null }];
    // несколько объектов: если они рядом — один общий план; далеко друг от друга — переходим по мере того,
    // как диктор их называет; а если по речи порядок не понять — показываем всех разом, издалека, но без ошибки
    const B = this._box(ids), tight = B && Math.min(100 / (B.x1 - B.x0 + 16), 56.25 / (B.y1 - B.y0 + 13)) >= 1.25;
    if (tight) return [{ ids, at: null }];
    const heard = ids.map(id => ({ id, t: this._mentionAt(id, words) })).filter(o => o.t != null).sort((a, b) => a.t - b.t);
    if (heard.length >= 2) return heard.map((o, k) => ({ ids: [o.id], at: k ? o.t : null }));
    return [{ ids, at: null }];
  }

  /**
   * Раскадровка камеры на фразу. Время — от начала кадра; голос начинается через lead.
   * start — когда слайд уже собран (0 — слайд прежний). Камера выезжает заранее: на подлёт нужно ≈1 с,
   * поэтому план ставится до того, как диктор назовёт объект, — к слову камера уже на месте.
   */
  _direct(beat, dur, words, start, added, lead) {
    const cinema = this.camMode === 'cinema';
    const end = lead + dur, AHEAD = cinema ? 1.0 : 0.25, GAP = cinema ? 1.2 : 0.6;
    const shots = this._shots(beat, words, start > 0, added);
    if (!shots.length) { this._cue(start > 0 ? Math.max(0.05, start - 0.6) : 0, [], 1.8, true); return; }
    const t0 = start > 0 ? start - 1.2 : 0;                  // на новом слайде — с мига, когда шар разлетается: камера летит вместе с песком
    let last = -1e9;
    shots.forEach((s, k) => {
      let t = k === 0 || s.at == null ? t0 : Math.max(t0, lead + s.at - AHEAD);
      if (t - last < GAP) t = last + GAP;                       // плану нужно время, иначе камеру дёргает
      if (k > 0 && t > end - 0.6) return;
      this._cue(t, s.ids, cinema ? 3.6 : 2.2); last = t;
    });
    // Кого диктор называет, хотя сценарий его не выделил, — выходит из тени в миг, когда его назвали (без света).
    if (!this.shadowOn) return;
    const lit = new Set(shots.flatMap(s => s.ids.flatMap(id => this.groups.get(id) || [id])));
    for (const id of this.placed) {
      if (lit.has(id) || this.revealed.has(id)) continue;
      const at = this._mentionAt(id, words, true);
      if (at == null) continue;
      const gen = this._camGen, go = () => { if (gen === this._camGen) this._reveal(id); };
      if (lead + at <= 0.02) go(); else setTimeout(go, (lead + at) * 1000);
    }
  }

  /** Перемотка: о ком на этом слайде уже рассказали — сразу видны, без тени. */
  markRevealed(ids) {
    for (const id of ids || []) for (const p of this.groups.get(String(id).split('.')[0]) || [String(id)]) if (this.els.has(p)) this.revealed.add(p);
  }

  /** Вывести объект из тени, не трогая того, кто сейчас в свете. */
  _reveal(id) {
    const parts = (this.groups.get(id) || [id]).filter(p => this.els.has(p) && !this.revealed.has(p));
    if (!parts.length) return;
    parts.forEach(p => this.revealed.add(p));
    this.focus(this._hot || []);
  }

  /**
   * Пока дозвучивает прошлая фраза, камера уже едет к объекту следующей — к первому слову она на месте.
   * Возвращает true, если следующий кадр — на том же слайде и камера знает, куда ехать.
   */
  precue(beat, words) {
    if (this.camMode !== 'cinema') return false;
    if (!beat || beat.clear || !this.els.size) return false;
    if (beat.layout && layoutOf(beat.layout) !== this.layoutName) return false;
    if ((beat.add || []).some(x => x && typeof x === 'object' && !isLink(x) && !(this.els.has(String(x.id)) || this.groups.has(String(x.id))))) return false;
    const shots = this._shots(beat, words, false, []);
    if (!shots.length) return false;
    this._camGen = (this._camGen || 0) + 1;
    this._cue(0, shots[0].ids, 3.2);
    return true;
  }

  /** Общий план всего слайда — в конце ответа. */
  overview() { this._camGen = (this._camGen || 0) + 1; this._cue(0, [], 1.4, true); }

  /** Убрать объект вместе со стрелками и потоками, которые к нему ведут. */
  _dismantle(id) {
    for (const [lid, rec] of [...this.els]) if (rec.ends && rec.ends.includes(id)) this.remove(lid, 'melt');
    this.remove(id, 'melt');
  }

  /**
   * Кадр сценария: что убрать, что добавить, куда смотреть камере. dur — длительность реплики, words — её таймкоды.
   * Возвращает паузу перед голосом, сек: между фразами — короткую, на новом слайде — пока он собирается.
   */
  applyBeat(beat, dur = 4, words = null, precued = false) {
    this._camGen = (this._camGen || 0) + 1;                 // планы прошлой фразы больше не нужны
    const raw = (beat.add || []).filter(e => e && typeof e === 'object');
    for (const e of raw) if (!isLink(e) && e.id != null) this.specs.set(String(e.id), e);
    for (const id of beat.del || []) this.remove(String(id), 'melt');
    const baseId = v => (typeof v === 'string' || typeof v === 'number' ? String(v).split('.')[0] : null);
    const fresh = new Set(raw.map(e => String(e.id))), refs = new Set();
    for (const e of raw.filter(isLink)) for (const end of [e.from, e.to]) { const id = baseId(end); if (id) refs.add(id); }
    const onScreen = id => this.els.has(id) || this.groups.has(id);
    // «новый слайд» без единого объекта оставил бы пустой экран — тогда это продолжение текущего
    const hasObjects = raw.some(e => !isLink(e));
    let newSlide = !!beat.clear && this.els.size > 0 && hasObjects;
    // Раскладка: задаётся в первом кадре слайда; другая раскладка — значит, новый слайд.
    const lname = beat.layout ? layoutOf(beat.layout) : undefined;
    if (lname !== undefined && this.els.size && lname !== this.layoutName && hasObjects) newSlide = true;
    if (lname !== undefined && !this.els.size) { this.layout = lname ? LAYOUTS[lname] : null; this.layoutName = lname; }
    // Поток или стрелка ведёт к объекту, которого на экране нет (остался на прошлом слайде), — возвращаем его.
    const carry = () => { for (const id of refs) if (!fresh.has(id) && (newSlide || !onScreen(id)) && this.specs.has(id)) { raw.unshift(this.specs.get(id)); fresh.add(id); } };
    if (!newSlide) {
      carry();
      const objs = () => raw.filter(e => !isLink(e) && !onScreen(String(e.id)));
      if (this.els.size && !this._fits(objs())) {
        // Места не хватает — разбираем самые старые детали, на которые новый кадр не ссылается:
        // сначала карточки и надписи, главные предметы — в последнюю очередь.
        const PRI = { card: 0, text: 0, bars: 1, chart: 1, steps: 1, box: 1, circle: 2, icon: 2, swarm: 2, param: 3, pic: 3, solid: 3 };
        const cands = this.placed.filter(id => !refs.has(id) && !fresh.has(id))
          .map((id, k) => ({ id, k, p: PRI[this.placedType.get(id)] ?? 2 })).sort((a, b) => a.p - b.p || a.k - b.k);
        for (const c of cands) { this._dismantle(c.id); if (this._fits(objs())) break; }
        if (!this._fits(objs())) newSlide = true;
      }
    }
    // Новый слайд — по плану модели ("clear") либо если иначе не помещается: старое взрывается,
    // и из этого же песка собирается следующее.
    let base = 0;
    this.preferNext = null;
    if (newSlide) {
      // Объекты, которые переходят на новый слайд (тот же id или morph), не взрываются, а перетекают.
      const keep = new Set(), prefer = new Map();
      for (const e of raw) {
        if (isLink(e) || e.id == null) continue;
        const from = e.morph != null ? String(e.morph) : String(e.id), rec = this.engine.byId.get(from);
        if (rec) { keep.add(from); prefer.set(String(e.id), rec.idx.slice()); }
      }
      // песок прежнего слайда прямо на глазах перетекает в фигуры следующего; при «меньше движения» — растворение
      this.clear('none', keep, this.engine.still ? 0.9 : 0); base = 0.05;
      this.preferNext = prefer;
      if (lname) { this.layout = LAYOUTS[lname]; this.layoutName = lname; }
      carry();
    }
    const items = narrative(raw);
    // Слайд рождается из песка целиком: песок взлетает стаей, стая меняет форму, а под конец полёта
    // лентами стекает во все элементы слайда сразу.
    const assembling = newSlide || (!this.els.size && items.some(e => !isLink(e)));
    if (assembling) { this.revealed = new Set(); this.shadowOn = !this.wholeSlide; }
    // сколько ещё летит стая: на новом слайде — 1,3 с; на первом — сколько осталось от взлёта по раскадровке (не продлеваем);
    // если раскадровки не было или стая уже села (модель ответила поздно, зритель и так ждал) — короткий взлёт
    const now = this.engine.time, flying = this.engine.flockEnd > now;
    const FE = newSlide ? 0.9 : flying ? Math.max(0.35, this.engine.flockEnd - now) : 0.7;   // сколько песок перетекает в новый слайд
    if (assembling && !newSlide) base = 0.05;                       // шар рассыпается в первый слайд сразу
    if (assembling) { if (this.engine.still && !flying && !newSlide) this.engine.flock(FE); this._labelExtra = Math.max(0, FE + 0.35 - base); }
    const added = [];
    // строим сначала объекты, потом стрелки (стрелке нужны оба конца); перетекающие объекты начинают сразу
    const when = (e, k) => (this.preferNext?.has(String(e.id)) || e.morph != null ? 0.1 : base + Math.min(0.25, k * 0.03));
    items.forEach((e, k) => { if (!isLink(e)) added.push(...this.add(e, when(e, k))); });
    items.forEach((e, k) => { if (isLink(e)) added.push(...this.add(e, base + 0.2 + Math.min(0.25, k * 0.03))); });
    this.preferNext = null;
    this._labelExtra = 0;
    if (assembling) { this._stage = null; this._lastShot = null; }
    // пауза перед голосом: новый слайд должен успеть собраться; между фразами — вдох, камера уже в пути
    // пауза между фразами: камере, которая ездит, нужно время на переезд; свету — только вдох
    let lead = assembling ? FE + 0.45 : this.camMode === 'cinema' ? (precued ? 0.45 : 0.8) : this.camMode === 'soft' ? 0.42 : 0.32;
    // «меньше движения»: новый слайд проявляется растворением — голос ждёт, пока кадр станет почти виден
    if (assembling) lead = Math.max(lead, this.engine.fadeLeft() - 0.15);
    // start — когда слайд собран; камера трогается к первому объекту за 1,2 с до этого, вместе с лентами песка
    if (this.wholeSlide) this._cue(0, [], 1, true);                // весь слайд ровно, без подсветки
    else this._direct(beat, dur, words, assembling ? FE + 0.9 : 0, added, lead);
    this._beat = { words, lead, t0: this.engine.time, focus: Array.isArray(beat.focus) ? beat.focus.map(String) : [] };
    return lead;
  }

  /**
   * Элементы, которые модель дописала к уже показанному кадру (первый слайд приходит частями): собираются в тот же
   * слайд — пока летит стая, вместе со всеми. Объект, о котором текущая фраза, сразу получает свет;
   * объект, который диктор называет, выходит из тени на своём слове.
   */
  addLate(raw) {
    const items = narrative((raw || []).filter(e => e && typeof e === 'object'));
    if (!items.length) return [];
    for (const e of items) if (!isLink(e) && e.id != null) this.specs.set(String(e.id), e);
    const base = this.engine.flockEnd > this.engine.time ? 0.05 : 0.1, added = [];
    items.forEach((e, k) => { if (!isLink(e)) added.push(...this.add(e, base + Math.min(0.25, k * 0.03))); });
    items.forEach((e, k) => { if (isLink(e)) added.push(...this.add(e, base + 0.2 + Math.min(0.25, k * 0.03))); });
    const B = this._beat;
    if (!B || !added.length) return added;
    const voiceIn = B.lead - (this.engine.time - B.t0);             // через сколько секунд (или сколько уже) звучит фраза
    const fresh = items.filter(e => !isLink(e) && (this.els.has(String(e.id)) || this.groups.has(String(e.id)))).map(e => String(e.id));
    const hot = B.focus.filter(id => fresh.includes(id.split('.')[0]));
    if (!this.wholeSlide && hot.length && !(this._stage || []).some(id => hot.includes(id))) { this._cue(Math.max(0, voiceIn - 0.25), hot, 2.2); return added; }
    const gen = this._camGen;
    for (const id of fresh) {
      const at = this._mentionAt(id, B.words, true);
      if (at == null) continue;
      const go = () => { if (gen === this._camGen) this._reveal(id); }, t = voiceIn + at;
      if (t <= 0.02) go(); else setTimeout(go, t * 1000);
    }
    return added;
  }
}
