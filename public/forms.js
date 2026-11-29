// Источник форм для любых предметов: контурные рисунки OpenMoji (CC BY-SA 4.0, openmoji.org).
// Из рисунка берётся только геометрия линий — в песке он рисуется в общем стиле схемы, а не копирует эмодзи.
// Нужный файл (0,4–2 КБ) догружается, когда модель его назвала. Без сети — запасной путь: контур
// цветного эмодзи из системного шрифта.

const CDN = 'https://cdn.jsdelivr.net/npm/openmoji@15.1.0/black/svg/';
const NS = 'http://www.w3.org/2000/svg';
const GEOM = 'path,line,polyline,polygon,rect,circle,ellipse';
// Переносим в страницу только геометрию — никаких скриптов и обработчиков из чужого файла.
const SAFE_ATTRS = ['d', 'fill-rule', 'stroke', 'points', 'x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2', 'fill'];

const cache = new Map();      // ключ → { line: Float32Array, fill: Float32Array } | null (нет такого рисунка)
const loading = new Map();    // ключ → Promise

/** Первый символ-эмодзи строки (с модификаторами и склейками). */
export function firstEmoji(s) {
  s = String(s ?? '').trim();
  if (!s) return '';
  try { return new Intl.Segmenter('ru', { granularity: 'grapheme' }).segment(s)[Symbol.iterator]().next().value?.segment || ''; }
  catch { return Array.from(s)[0] || ''; }
}

function fileKey(emoji) {
  const cps = Array.from(emoji).map(c => c.codePointAt(0)).filter(cp => cp !== 0xFE0F);
  if (!cps.length || cps.every(cp => cp < 0x2000)) return null;   // не эмодзи — обычные буквы
  return cps.map(cp => cp.toString(16).toUpperCase()).join('-');
}

let host = null;
function hostSvg() {
  if (!host) {
    host = document.createElementNS(NS, 'svg');
    host.setAttribute('width', '72'); host.setAttribute('height', '72'); host.setAttribute('viewBox', '0 0 72 72');
    host.style.cssText = 'position:absolute;left:-9999px;top:0;visibility:hidden;pointer-events:none';
    document.body.append(host);
  }
  return host;
}

/** SVG-текст → точки: вдоль линий и контуров, а внутри залитых фигур — редкой сеткой.
 *  Подходит для любых паков: линейных (stroke) и залитых силуэтов. Координаты — как в исходном рисунке. */
export function sampleSvg(text, { interior = true } = {}) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.nodeName !== 'svg') return null;
  const vb = (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  const U = (vb.length === 4 && vb[2] > 0 ? Math.max(vb[2], vb[3]) : 72) / 72;     // шаги — в долях рисунка
  const inherit = (n, a) => { for (; n && n.getAttribute; n = n.parentNode) { const v = n.getAttribute(a); if (v != null) return v; } return null; };
  const h = hostSvg();
  h.replaceChildren();
  const items = [];
  for (const src of root.querySelectorAll(GEOM)) {
    if (src.closest('defs,clipPath,mask,symbol')) continue;
    // общий transform всех предков + свой
    const tr = [];
    for (let n = src; n && n !== root; n = n.parentNode) { const t = n.getAttribute && n.getAttribute('transform'); if (t) tr.unshift(t); }
    const g = document.createElementNS(NS, 'g');
    if (tr.length) g.setAttribute('transform', tr.join(' '));
    const el = document.createElementNS(NS, src.nodeName);
    for (const a of SAFE_ATTRS) { const v = src.getAttribute(a); if (v != null) el.setAttribute(a, v); }
    const rule = inherit(src, 'fill-rule');
    if (rule) el.setAttribute('fill-rule', rule);
    const fv = inherit(src, 'fill'), sv = inherit(src, 'stroke');
    const filled = fv != null ? !/^(none|transparent)$/i.test(fv) : (sv == null || sv === 'none');
    g.append(el); h.append(g);
    items.push({ el, filled });
  }
  const line = [], fill = [];
  for (const { el, filled } of items) {
    let len = 0;
    try { len = el.getTotalLength(); } catch { continue; }
    if (!(len > 0)) continue;
    const ctm = el.getCTM();
    const n = Math.min(1600, Math.max(2, Math.round(len / (0.7 * U))));
    for (let i = 0; i <= n; i++) {
      const p = el.getPointAtLength(len * i / n), q = ctm ? new DOMPoint(p.x, p.y).matrixTransform(ctm) : p;
      line.push(q.x, q.y);
    }
    if (filled && interior && el.isPointInFill) {        // залитые части: силуэт, глаза, пятна
      const bb = el.getBBox();
      const step = (bb.width * bb.height > 120 * U * U ? 1.5 : 0.8) * U;
      for (let y = bb.y + step / 2; y < bb.y + bb.height; y += step) for (let x = bb.x + step / 2; x < bb.x + bb.width; x += step) {
        let inside = false;
        try { inside = el.isPointInFill(new DOMPoint(x, y)); } catch {}
        if (!inside) continue;
        const q = ctm ? new DOMPoint(x, y).matrixTransform(ctm) : { x, y };
        fill.push(q.x, q.y);
      }
    }
  }
  h.replaceChildren();
  return line.length ? { line: Float32Array.from(line), fill: Float32Array.from(fill) } : null;
}

/** Начать загрузку формы. Возвращает Promise, который всегда завершается (ошибка → null). */
export function preloadForm(emoji) {
  const key = fileKey(firstEmoji(emoji));
  if (!key) return Promise.resolve(null);
  if (cache.has(key)) return Promise.resolve(cache.get(key));
  if (loading.has(key)) return loading.get(key);
  const p = fetch(CDN + key + '.svg', { signal: AbortSignal.timeout(4000) })
    .then(r => (r.ok ? r.text() : null))
    .then(t => { const f = t ? sampleSvg(t) : null; cache.set(key, f); return f; })
    .catch(() => null)                           // сеть не ответила — в кэш не пишем, попробуем в следующий раз
    .finally(() => loading.delete(key));
  loading.set(key, p);
  return p;
}

/** Уже загруженная форма или null. */
export function readyForm(emoji) {
  const key = fileKey(firstEmoji(emoji));
  return key && cache.get(key) ? cache.get(key) : null;
}

/** Идёт ли ещё загрузка этой формы. */
export function isLoading(emoji) {
  const key = fileKey(firstEmoji(emoji));
  return !!key && loading.has(key);
}

// Запасной путь: цветной эмодзи из системного шрифта → его контур (края и границы цветовых пятен).
const rc = document.createElement('canvas');
const rctx = rc.getContext('2d', { willReadFrequently: true });
const rasterCache = new Map();
export function rasterForm(emoji) {
  const e = firstEmoji(emoji);
  if (!e) return null;
  if (rasterCache.has(e)) return rasterCache.get(e);
  const S = 96;
  rc.width = rc.height = S;
  rctx.clearRect(0, 0, S, S);
  rctx.font = `${S * 0.78}px "Segoe UI Emoji","Apple Color Emoji","Noto Color Emoji",sans-serif`;
  rctx.textAlign = 'center'; rctx.textBaseline = 'middle';
  rctx.fillText(e, S / 2, S / 2 + S * 0.04);
  const d = rctx.getImageData(0, 0, S, S).data;
  const A = (x, y) => (x < 0 || y < 0 || x >= S || y >= S ? 0 : d[(y * S + x) * 4 + 3]);
  const L = (x, y) => { const o = (y * S + x) * 4; return d[o] * 0.3 + d[o + 1] * 0.59 + d[o + 2] * 0.11; };
  const line = [];
  for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
    if (A(x, y) < 60) continue;
    const edge = A(x - 1, y) < 60 || A(x + 1, y) < 60 || A(x, y - 1) < 60 || A(x, y + 1) < 60;
    const grad = Math.abs(L(x + 1, y) - L(x - 1, y)) + Math.abs(L(x, y + 1) - L(x, y - 1));
    if (edge || grad > 70) line.push(x * 72 / S, y * 72 / S);
  }
  const f = line.length > 20 ? { line: Float32Array.from(line), fill: new Float32Array(0) } : null;
  rasterCache.set(e, f);
  return f;
}
