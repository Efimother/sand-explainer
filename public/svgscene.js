// Сценка в настоящем SVG → части для песка.
// Модель рисует обычный SVG (холст viewBox 0 0 100 60, y вниз): группы, пути, фигуры, заливки, текст —
// и анимирует их стандартной анимацией SVG (animateTransform: rotate, translate, scale; animateMotion по пути).
// Своих элементов четыре: <emit> — частицы (вода, дым, искры), <rig> — фигура на костях, <pic> — силуэт
// из набора иконок, <wave> — линия по формуле от времени. Атрибуты data-dx, data-dy, data-rot, data-scale,
// data-repeat, data-z, data-alpha, data-pivot — движение формулой и бегущие повторы (как в прежних сценках).
// Каждая обычная часть рисуется на невидимом холсте, и по её пикселям раскладывается песок: контур и заливка.

const PX = 4;                         // пикселей на единицу холста при растре
const VB_W = 100, VB_H = 60;
const NS = 'http://www.w3.org/2000/svg';
const CUSTOM = new Set(['emit', 'rig', 'pic', 'wave']);
const SKIP = new Set(['defs', 'title', 'desc', 'style', 'metadata', 'script', 'foreignobject']);

const cache = new Map();              // текст части → готовая форма (Promise)

let host = null;                      // невидимый svg в странице — длину пути браузер меряет только у вставленного
function measureHost() {
  if (!host) { host = document.createElementNS(NS, 'svg'); host.setAttribute('style', 'position:absolute;width:0;height:0;overflow:hidden'); document.body.append(host); }
  return host;
}

/** Время SVG («1.5s», «400ms», «2») → секунды. */
const secs = v => {
  const m = /^\s*(-?[\d.]+)\s*(ms|s|min)?\s*$/i.exec(String(v ?? ''));
  if (!m) return null;
  const n = parseFloat(m[1]);
  return m[2] === 'ms' ? n / 1000 : m[2] === 'min' ? n * 60 : n;
};
const nums = s => String(s ?? '').trim().split(/[\s,]+/).filter(Boolean).map(Number).filter(Number.isFinite);

/**
 * Функция времени по ключевым значениям SMIL: values (через «;»), keyTimes, dur, begin, repeatCount.
 * Возвращает t → массив чисел (линейно между ключами) или null.
 */
function smilTrack(a) {
  let vals = String(a.getAttribute('values') || '').split(';').map(s => nums(s)).filter(v => v.length);
  if (!vals.length) {
    const f = nums(a.getAttribute('from')), to = nums(a.getAttribute('to')), by = nums(a.getAttribute('by'));
    if (to.length) vals = [f.length ? f : to.map(() => 0), to];
    else if (by.length) vals = [by.map(() => 0), by];
  }
  if (vals.length < 2) return null;
  const width = Math.max(...vals.map(v => v.length));
  vals = vals.map(v => Array.from({ length: width }, (_, i) => v[i] ?? v[v.length - 1] ?? 0));
  const dur = Math.max(0.05, secs(a.getAttribute('dur')) ?? 1);
  const begin = secs(String(a.getAttribute('begin') || '0').split(';')[0]) ?? 0;
  const rc = String(a.getAttribute('repeatCount') || a.getAttribute('repeatDur') || '');
  const loops = /indefinite/i.test(rc) || !rc ? Infinity : Math.max(1, parseFloat(rc) || 1);
  let kt = nums(String(a.getAttribute('keyTimes') || '').replace(/;/g, ' '));
  if (kt.length !== vals.length) kt = vals.map((_, i) => i / (vals.length - 1));
  const discrete = /discrete/i.test(a.getAttribute('calcMode') || '');
  return t => {
    let q = (t - begin) / dur;
    if (q < 0) q = loops === Infinity ? q - Math.floor(q) : 0;       // отрицательный begin — сдвиг фазы
    else if (q >= loops) q = 1;
    else q -= Math.floor(q);
    let i = 0;
    while (i < kt.length - 2 && q > kt[i + 1]) i++;
    const span = kt[i + 1] - kt[i] || 1, f = discrete ? 0 : Math.min(1, Math.max(0, (q - kt[i]) / span));
    return vals[i].map((v, j) => v + (vals[i + 1][j] - v) * f);
  };
}

/** Анимации части: прямые потомки animateTransform / animateMotion → формулы сдвига, поворота, масштаба. */
function animsOf(el) {
  const out = {};
  for (const a of [...el.children]) {
    const tag = a.localName.toLowerCase();
    if (tag === 'animatetransform') {
      const type = (a.getAttribute('type') || 'translate').toLowerCase(), tr = smilTrack(a);
      if (!tr) continue;
      if (type === 'rotate') {
        out.rot = t => tr(t)[0];
        const v0 = tr(0);
        if (v0.length >= 3) out.pivot = [v0[1], v0[2]];
      } else if (type === 'translate') { out.dx = t => tr(t)[0]; out.dy = t => tr(t)[1] ?? 0; }
      else if (type === 'scale') {
        const v0 = tr(0);
        if (v0.length >= 2) { out.sx = t => tr(t)[0]; out.sy = t => tr(t)[1]; }    // «sx sy» — по осям отдельно
        else out.scale = t => tr(t)[0];
      }
    } else if (tag === 'animatemotion') {
      const d = a.getAttribute('path');
      if (!d) continue;
      // ход по пути: доля пройденного пути — по времени SMIL (keyPoints не поддерживаем, ход равномерный)
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', d);
      measureHost().append(p);
      let len = 0;
      try { len = p.getTotalLength(); } catch {}
      if (!len) continue;
      const pts = [];
      for (let i = 0; i <= 120; i++) { const q = p.getPointAtLength(len * i / 120); pts.push([q.x, q.y]); }
      const fake = document.createElementNS(NS, 'animate');
      for (const n of ['dur', 'begin', 'repeatCount', 'repeatDur', 'keyTimes', 'calcMode']) if (a.hasAttribute(n)) fake.setAttribute(n, a.getAttribute(n));
      fake.setAttribute('values', '0;1');
      const pos = smilTrack(fake);
      if (!pos) continue;
      p.remove();
      const at = t => { const f = pos(t)[0] * 120, i = Math.min(119, Math.floor(f)), r = f - i; return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * r, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * r]; };
      out.dx = t => at(t)[0]; out.dy = t => at(t)[1];
    }
  }
  return out;
}

/** Растр части → точки контура и заливки в единицах холста. */
async function rasterize(fragment, defs) {
  const W = VB_W * PX, H = VB_H * PX;
  const svg = `<svg xmlns="${NS}" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${VB_W} ${VB_H}" width="${W}" height="${H}">${defs}${fragment}</svg>`;
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d', { willReadFrequently: true });
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    g.drawImage(img, 0, 0, W, H);
  } catch { return null; } finally { URL.revokeObjectURL(url); }
  let d;
  try { d = g.getImageData(0, 0, W, H).data; } catch { return null; }
  const A = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : d[(y * W + x) * 4 + 3]);
  const line = [], fill = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const a = A(x, y);
    if (a < 24) continue;
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    const solid = a > 128;
    if (solid && (A(x - 1, y) <= 128 || A(x + 1, y) <= 128 || A(x, y - 1) <= 128 || A(x, y + 1) <= 128)) {
      if ((x + y) % 2 === 0) line.push(x / PX, y / PX);                       // контур
    } else if (x % 4 === 0 && y % 4 === 0 && Math.random() < a / 255) {      // заливка; полупрозрачная — реже
      fill.push((x + (Math.random() - 0.5) * 2.4) / PX, (y + (Math.random() - 0.5) * 2.4) / PX);
    }
  }
  if (line.length + fill.length < 8) return null;
  // огромные контуры прореживаем: песка на экране конечное число
  const thin = (arr, max) => { if (arr.length / 2 <= max) return arr; const k = arr.length / 2 / max, out = []; for (let i = 0; i < arr.length / 2; i += k) { const j = Math.floor(i) * 2; out.push(arr[j], arr[j + 1]); } return out; };
  return { line: Float32Array.from(thin(line, 9000)), fill: Float32Array.from(thin(fill, 6000)), box: [x0 / PX, y0 / PX, (x1 + 1) / PX, (y1 + 1) / PX] };
}

/** Разобрать SVG-текст. Возвращает { title, unsure, parts: [ часть ] } без растра. */
export function parseSvg(text) {
  let src = String(text || '').trim();
  if (!/^<svg[\s>]/i.test(src)) src = `<svg xmlns="${NS}" viewBox="0 0 ${VB_W} ${VB_H}">${src}</svg>`;
  if (!/xmlns=/.test(src.slice(0, 200))) src = src.replace(/^<svg/i, `<svg xmlns="${NS}"`);
  src = src.replace(/&(?![a-z#][a-z0-9]*;)/gi, '&amp;');                       // одиночные & в формулах
  const doc = new DOMParser().parseFromString(src, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.localName !== 'svg' || doc.getElementsByTagName('parsererror').length) return null;
  const defs = [...root.querySelectorAll('defs')].map(n => new XMLSerializer().serializeToString(n)).join('');
  const parts = [];
  for (const el of [...root.children]) {
    const tag = el.localName.toLowerCase();
    if (SKIP.has(tag)) continue;
    const attrs = {};
    for (const a of [...el.attributes]) attrs[a.name.replace(/^data-/, '')] = a.value;
    if (CUSTOM.has(tag)) { parts.push({ kind: tag, attrs }); continue; }
    const anims = animsOf(el);
    const clone = el.cloneNode(true);
    clone.querySelectorAll('animate, animateTransform, animateMotion, animateColor, set').forEach(n => n.remove());
    for (const n of [...clone.children]) if (/^animate|^set$/i.test(n.localName)) n.remove();
    parts.push({ kind: 'raster', attrs, anims, svg: new XMLSerializer().serializeToString(clone), defs });
  }
  return { title: root.getAttribute('data-title') || '', unsure: root.getAttribute('data-unsure') === 'true', query: root.getAttribute('data-query') || '', parts };
}

/** Растр всех частей сценки (с кешем). Возвращает те же части с готовыми формами. */
export async function prepareSvg(text) {
  const P = parseSvg(text);
  if (!P) return null;
  await Promise.all(P.parts.map(async p => {
    if (p.kind !== 'raster') return;
    const key = p.defs + p.svg;
    if (!cache.has(key)) cache.set(key, rasterize(p.svg, p.defs));
    p.form = await cache.get(key);
  }));
  P.parts = P.parts.filter(p => p.kind !== 'raster' || p.form);
  return P;
}

/** Часть SVG → описание части сценки в общем формате (тот же, что у сценок из JSON). */
export function toPart(p, idx) {
  const a = p.attrs, out = { id: a.id || 'p' + idx };
  for (const k of ['dx', 'dy', 'rot', 'scale', 'repeat', 'z', 'alpha', 'label']) if (a[k] != null) out[k] = a[k];
  if (a.pivot) out.pivot = nums(a.pivot);
  if (p.kind === 'emit') {
    return { ...out, t: 'emit', from: nums(a.from), v: nums(a.v), spread: +a.spread || 0, g: +a.g || 0, life: +a.life || 1.5, floor: a.floor != null ? +a.floor : undefined, n: +a.n || 500, fade: a.fade != null ? +a.fade : undefined, depth: a.depth != null ? +a.depth : undefined };
  }
  if (p.kind === 'rig') return { ...out, t: 'rig', kind: a.kind || a.shape, action: a.action, x: +a.x, y: +a.y, s: +a.s || 30 };
  if (p.kind === 'pic') return { ...out, t: 'pic', q: a.q, x: +a.x, y: +a.y, s: +a.s || 12, flip: a.flip === 'true' };
  if (p.kind === 'wave') return { ...out, t: 'wave', x: +a.x, y: +a.y, s: +a.s || 30, fx: a.fx || 'u', fy: a.fy || '0', u: nums(a.u).length === 2 ? nums(a.u) : [-1, 1], n: +a.n || 500 };
  // обычная часть: форма из растра, анимация SMIL (формулы data-* важнее)
  return { ...out, t: 'raster', form: p.form, smil: p.anims };
}
