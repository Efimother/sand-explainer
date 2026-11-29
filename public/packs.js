// Формы предметов из бесплатных паков силуэтов через Iconify (api.iconify.design — каталог двух сотен
// паков с поиском). Основа — Game Icons (game-icons.net, CC BY 3.0). Второй источник — одноцветные эмодзи:
// весь каталог предметов Unicode в виде силуэтов — Fluent Emoji High Contrast (Microsoft, MIT) и
// Emoji One Monotone (CC BY 4.0). Дальше — Material Design Icons (Apache 2.0) и Healthicons (MIT) для медицины.
// Модель называет предмет английским словом; здесь находим подходящую иконку, загружаем её SVG (0,5–3 КБ)
// и превращаем силуэт в контур и заливку. Равные по смыслу варианты берутся из пака, который стоит раньше.

const API = 'https://api.iconify.design';
export const ICON_PACKS = ['game-icons', 'fluent-emoji-high-contrast', 'emojione-monotone', 'mdi', 'healthicons'];

// Лишние варианты одного значка: контурные, двуцветные, жирные, «перечёркнутые» — нужен цельный силуэт.
const SKIP = /-(fill|filled|duotone|bold|bulk|twotone|solid|off|sharp|round|rounded|light|regular|stroke|duocolor|outline|negative|thin)$/;

const words = q => String(q || '').toLowerCase().replace(/[^a-z0-9 -]/g, ' ').split(/[\s-]+/).filter(Boolean);

/** Насколько имя иконки подходит к запросу: только совпадение целыми словами («bee» не найдёт «beer»). */
function score(name, w) {
  if (SKIP.test(name)) return 0;
  const parts = name.split('-');
  if (parts.includes('logo') && !w.includes('logo')) return 0;          // «apple» — яблоко, а не логотип
  if (name === w.join('-')) return 100;
  const has = x => parts.includes(x) || parts.includes(x + 's') || parts.includes(x + 'es') || parts.includes(x.replace(/e?s$/, ''));
  if (!w.every(has)) return 0;
  return 70 - (parts.length - w.length) * 6;                            // чем меньше лишних слов в имени, тем лучше
}

const ids = new Map();        // ключ запроса → id иконки или null
const forms = new Map();      // id → { line, fill } | null
const byWord = new Map();     // ключ запроса → { id, form }
const pending = new Map();
const keyOf = (q, packs) => packs.join(',') + '|' + words(q).join(' ');
// кеши ограничены: за долгую работу страницы не копятся тысячи силуэтов
const remember = (map, key, val, max = 300) => { map.set(key, val); if (map.size > max) map.delete(map.keys().next().value); };

async function search(w, packs) {
  const r = await fetch(`${API}/search?query=${encodeURIComponent(w.join(' '))}&prefixes=${packs.join(',')}&limit=200`, { signal: AbortSignal.timeout(4000) });
  if (!r.ok) throw new Error('поиск иконок: ' + r.status);            // сбой сервера — не «иконки нет»: попробуем снова в другой раз
  const j = await r.json();
  let best = null, bestScore = 0;
  for (const id of j.icons || []) {
    const [p, n] = id.split(':');
    const s = score(n, w) * 10 - packs.indexOf(p);                      // равные по смыслу — из более приоритетного пака
    if (s > bestScore) { bestScore = s; best = id; }
  }
  return best;
}

/** Найти иконку по слову. Возвращает 'pack:name' или null. */
export async function findIcon(q, packs = ICON_PACKS) {
  const w = words(q);
  if (!w.length) return null;
  const key = keyOf(q, packs);
  if (ids.has(key)) return ids.get(key);
  let id = await search(w, packs);
  if (!id && w.length > 1) id = await search([w[w.length - 1]], packs);   // «milk bucket» → «bucket»
  remember(ids, key, id);
  return id;
}

// Силуэт рисуем картинкой нужного размера и читаем пиксели: так быстро и без долгих вычислений
// на главном потоке, которые подвешивали бы анимацию песка.
const S = 192;
const cv = document.createElement('canvas');
cv.width = cv.height = S;
const ctx = cv.getContext('2d', { willReadFrequently: true });

async function silhouette(svg) {
  const txt = svg.replace(/<svg\b[^>]*>/, tag => tag.replace(/\s(width|height)="[^"]*"/g, '').replace('<svg', `<svg width="${S}" height="${S}"`));
  const url = URL.createObjectURL(new Blob([txt], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    ctx.clearRect(0, 0, S, S);
    ctx.drawImage(img, 0, 0, S, S);
  } finally { URL.revokeObjectURL(url); }
  const d = ctx.getImageData(0, 0, S, S).data;
  const on = (x, y) => x >= 0 && y >= 0 && x < S && y < S && d[(y * S + x) * 4 + 3] > 110;
  const line = [], fill = [];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    if (!on(x, y)) continue;
    if (!on(x - 1, y) || !on(x + 1, y) || !on(x, y - 1) || !on(x, y + 1)) { if ((x + y) % 2 === 0) line.push(x, y); }   // контур
    else if (x % 4 === 0 && y % 4 === 0) fill.push(x + (Math.random() - 0.5) * 2.4, y + (Math.random() - 0.5) * 2.4);   // заливка
  }
  return line.length > 20 ? { line: Float32Array.from(line), fill: Float32Array.from(fill) } : null;
}

/** Загрузить форму иконки по её id. */
export async function iconForm(id) {
  if (!id) return null;
  if (forms.has(id)) return forms.get(id);
  const [p, n] = id.split(':');
  const r = await fetch(`${API}/${p}/${n}.svg`, { signal: AbortSignal.timeout(4000) });
  if (!r.ok && r.status !== 404) throw new Error('иконка: ' + r.status);
  const f = r.ok ? await silhouette(await r.text()) : null;
  remember(forms, id, f);
  return f;
}

/** Найти и загрузить форму по слову. Всегда завершается: ошибка сети → null (попробуем в следующий раз). */
export function loadIconByWord(q, packs = ICON_PACKS) {
  const key = keyOf(q, packs);
  if (byWord.has(key)) return Promise.resolve(byWord.get(key));
  if (pending.has(key)) return pending.get(key);
  const p = findIcon(q, packs)
    .then(async id => { const res = { id, form: await iconForm(id) }; remember(byWord, key, res); return res; })
    .catch(() => null)
    .finally(() => pending.delete(key));
  pending.set(key, p);
  return p;
}

/** Уже загруженный силуэт или null. */
export function readyIcon(q, packs = ICON_PACKS) { return q ? byWord.get(keyOf(q, packs))?.form || null : null; }

/** Идёт ли ещё загрузка этого силуэта. */
export function iconLoading(q, packs = ICON_PACKS) { return !!q && pending.has(keyOf(q, packs)); }
