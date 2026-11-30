// Проверка готового сценария: то, что можно поймать кодом, без модели-судьи.
// Используется сервером (замеры качества в data/metrics.jsonl) и скриптом tools/bench.mjs.

const LINKS = new Set(['arrow', 'line', 'flow']);
const typeOf = e => String(e?.t ?? e?.type ?? '').toLowerCase();
const words = s => String(s || '').toLowerCase().replace(/ё/g, 'е').split(/[^a-zа-я0-9]+/).filter(w => w.length > 3);

/** Похожесть двух фраз по значимым словам (0…1): повторы одной мысли разными словами ловит грубо, но ловит. */
function overlap(a, b) {
  const A = new Set(words(a).map(w => w.slice(0, 5))), B = new Set(words(b).map(w => w.slice(0, 5)));
  if (!A.size || !B.size) return 0;
  let n = 0; for (const w of A) if (B.has(w)) n++;
  return n / Math.min(A.size, B.size);
}

/** Есть ли у фразы и надписей общая основа (слова от трёх букв, первые четыре буквы): «гортани» = «гортань», «кот» = «кот». */
export function shares(a, b) {
  const st = s => String(s || '').toLowerCase().replace(/ё/g, 'е').split(/[^a-zа-я0-9]+/).filter(w => w.length >= 3).map(w => w.slice(0, 4));
  const B = new Set(st(b));
  return st(a).some(w => B.has(w));
}

/** Всё, что зритель может прочесть или узнать в элементе: подписи, строки, описание рисунка. */
export const elementText = e => [e.label, e.title, e.text, e.sub, e.see, e.q, ...(Array.isArray(e.rows) ? e.rows : []),
  ...(Array.isArray(e.items) ? e.items.map(it => (it && typeof it === 'object' ? it.label : Array.isArray(it) ? it[0] : it)) : [])].filter(v => typeof v === 'string').join(' ');

/**
 * beats — кадры в том виде, в каком их получает страница ({ say, layout, clear, add, focus }).
 * Возвращает сводку и список замечаний [{ kind, i?, text }].
 */
export function validateScript(beats) {
  const issues = [];
  const slides = [];
  for (const [i, b] of beats.entries()) {
    const objects = (b.add || []).filter(e => !LINKS.has(typeOf(e)));
    if (i === 0 || b.clear || (b.layout !== undefined && b.layout !== slides.at(-1)?.layout && objects.length)) {
      slides.push({ layout: b.layout ?? slides.at(-1)?.layout ?? null, from: i, phrases: 0, objects: new Map(), seen: new Set() });
    }
    const s = slides.at(-1);
    s.phrases++;
    for (const e of objects) s.objects.set(String(e.id), typeOf(e));
    for (const f of b.focus || []) s.seen.add(String(f).split('.')[0]);
  }
  const allWords = beats.reduce((n, b) => n + String(b.say || '').split(/\s+/).filter(Boolean).length, 0);
  if (beats.length < 3) issues.push({ kind: 'short', text: `всего ${beats.length} фраз` });   // один слайд — одна фраза: 4–5 слайдов
  slides.forEach((s, k) => {
    if (!s.objects.size) issues.push({ kind: 'empty-slide', i: s.from, text: `слайд ${k + 1} без объектов` });
  });
  for (let i = 0; i < beats.length; i++) for (let j = 0; j < i; j++) {
    if (overlap(beats[i].say, beats[j].say) >= 0.7) { issues.push({ kind: 'repeat', i, text: `фраза ${i + 1} повторяет фразу ${j + 1}` }); break; }
  }
  // «Немой» кадр: ни одно значимое слово фразы не совпадает ни с чем на её слайде (подписи, названия силуэтов,
  // описания рисунков). Значит, диктор говорит о том, чего на экране нет.
  let onScreen = [];
  for (const [i, b] of beats.entries()) {
    const objs = (b.add || []).filter(e => e && !LINKS.has(typeOf(e)));
    if (objs.length) onScreen = objs;
    if (!onScreen.length) continue;
    const seen = onScreen.map(elementText).join(' ');
    if (!shares(b.say, seen)) issues.push({ kind: 'mute', i, text: `фраза ${i + 1} — о том, чего не видно на экране` });
  }
  // «Заумная» фраза — для зрителя без подготовки: латиница и аббревиатуры, длинные специальные слова, длинное предложение.
  for (const [i, b] of beats.entries()) {
    const say = String(b.say || ''), ws = say.split(/s+/).filter(Boolean);
    const latin = (say.match(/[A-Za-z]{2,}/g) || []).length, longW = ws.filter(w => w.replace(/[^а-яё]/gi, '').length >= 14).length;
    if (latin || longW >= 2 || ws.length > 18) issues.push({ kind: 'hard', i, text: `фраза ${i + 1} сложна для новичка${latin ? ': латиница' : longW >= 2 ? ': длинные слова' : ': длинная'}` });
  }
  const types = {};
  for (const b of beats) for (const e of b.add || []) types[typeOf(e)] = (types[typeOf(e)] || 0) + 1;
  return { beats: beats.length, slides: slides.length, words: allWords, types, issues };
}
