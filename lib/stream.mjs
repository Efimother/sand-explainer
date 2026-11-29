// Разбор потока модели: JSON-объекты (кадры сценария) и SVG-сценки по мере того, как модель их пишет.

/**
 * Вытаскивает из потока текста JSON-объекты верхнего уровня по мере их закрытия.
 * Не зависит от переносов строк (переживёт NDJSON, «красивый» JSON и обёртку-массив), но умеет восстанавливаться:
 * перевод строки внутри строкового значения в правильном JSON невозможен — значит, модель забыла кавычку.
 * Тогда недописанный объект отдаётся на спасение (onBroken), а разбор начинается с чистого листа.
 */
export class ObjectStream {
  constructor({ onObject, onPartial, onBroken }) {
    this.onObject = onObject; this.onPartial = onPartial; this.onBroken = onBroken;
    this.reset();
  }
  reset() { this.cur = ''; this.depth = 0; this.inStr = false; this.esc = false; }
  feed(chunk) {
    for (const c of chunk) {
      if (this.depth === 0) {
        if (c === '{') { this.depth = 1; this.cur = '{'; }
        continue;
      }
      if (this.inStr && (c === '\n' || c === '\r')) {
        const raw = this.cur; this.reset(); this.onBroken?.(raw);
        continue;
      }
      this.cur += c;
      if (this.inStr) {
        if (this.esc) this.esc = false;
        else if (c === '\\') this.esc = true;
        else if (c === '"') this.inStr = false;
        continue;
      }
      if (c === '"') this.inStr = true;
      else if (c === '{') this.depth++;
      else if (c === '}') {
        this.depth--;
        if (this.depth === 0) { const raw = this.cur; this.cur = ''; this.onObject(raw); }
      }
    }
    if (this.depth > 0) this.onPartial?.(this.cur);
  }
  /** Конец ответа: недописанный объект — тоже на спасение. */
  end() { if (this.depth > 0 && this.cur) { const raw = this.cur; this.reset(); this.onBroken?.(raw); } }
}

/** Частые ошибки модели в JSON: висячие запятые, управляющие символы внутри строк, обрыв в конце. */
export function repairJson(raw) {
  let s = String(raw || '');
  // управляющие символы внутри строк → пробел
  let out = '', inS = false, esc = false, depth = [];
  for (const c of s) {
    if (inS) {
      if (esc) { esc = false; out += c; continue; }
      if (c === '\\') { esc = true; out += c; continue; }
      if (c === '"') { inS = false; out += c; continue; }
      out += c < ' ' ? ' ' : c;
      continue;
    }
    if (c === '"') inS = true;
    else if (c === '{' || c === '[') depth.push(c === '{' ? '}' : ']');
    else if (c === '}' || c === ']') depth.pop();
    out += c;
  }
  if (inS) out += '"';
  out = out.replace(/,\s*$/, '');
  while (depth.length) out += depth.pop();
  return out.replace(/,(\s*[}\]])/g, '$1');
}

/** JSON.parse с одной попыткой починки. Возвращает объект или null. */
export function parseLoose(raw) {
  try { return JSON.parse(raw); } catch {}
  try { return JSON.parse(repairJson(raw)); } catch {}
  return null;
}

/**
 * Спасение кадра из безнадёжно битой строки: фраза диктора, объект внимания и те элементы слайда,
 * которые по отдельности разбираются. Возвращает объект кадра или null, если нет даже фразы.
 */
export function salvageBeat(raw) {
  const s = String(raw || '');
  const str = key => { const m = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(s); if (!m) return undefined; try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]; } };
  const say = str('say');
  if (!say) return null;
  const out = { say };
  for (const k of ['h', 'layout']) { const v = str(k); if (v !== undefined) out[k] = v; }
  if (/"clear"\s*:\s*true/.test(s)) out.clear = true;
  const fm = /"focus"\s*:\s*\[([^\]]*)\]/.exec(s);
  if (fm) { const f = parseLoose(`[${fm[1]}]`); if (Array.isArray(f)) out.focus = f; }
  // элементы слайда — каждый объект внутри "add": [...] по отдельности
  const ai = s.indexOf('"add"');
  if (ai >= 0) {
    out.add = [];
    let depth = 0, inS = false, esc = false, start = -1;
    for (let k = s.indexOf('[', ai) + 1; k > 0 && k < s.length; k++) {
      const c = s[k];
      if (inS) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inS = false; continue; }
      if (c === '"') inS = true;
      else if (c === '{') { if (depth === 0) start = k; depth++; }
      else if (c === '}') { depth--; if (depth === 0 && start >= 0) { const el = parseLoose(s.slice(start, k + 1)); if (el && typeof el === 'object') out.add.push(el); start = -1; } }
      else if (c === ']' && depth === 0) break;
    }
  }
  return out;
}

/**
 * Недописанный кадр: простые поля, которые уже стоят до "add" (фраза, раскладка, взгляд), и те элементы слайда,
 * которые уже закрыты. Чтобы первый слайд начинал собираться, пока модель дописывает остальные элементы.
 * → { fields: { say?, h?, layout?, clear?, focus? }, elements: [...] }
 */
export function partialBeat(buf) {
  const s = String(buf || '');
  const ai = s.indexOf('"add"');
  const head = ai >= 0 ? s.slice(0, ai) : s;
  const str = key => { const m = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"\\s*[,}]`).exec(head); if (!m) return undefined; try { return JSON.parse(`"${m[1]}"`); } catch { return undefined; } };
  const fields = {};
  for (const k of ['say', 'h', 'layout']) { const v = str(k); if (v !== undefined) fields[k] = v; }
  if (/"clear"\s*:\s*true/.test(head)) fields.clear = true;
  const fm = /"focus"\s*:\s*\[([^\]]*)\]/.exec(head);
  if (fm) { const f = parseLoose(`[${fm[1]}]`); if (Array.isArray(f)) fields.focus = f; }
  const elements = [];
  if (ai >= 0) {
    let depth = 0, inS = false, esc = false, start = -1;
    for (let k = s.indexOf('[', ai) + 1; k > 0 && k < s.length; k++) {
      const c = s[k];
      if (inS) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inS = false; continue; }
      if (c === '"') inS = true;
      else if (c === '{') { if (depth === 0) start = k; depth++; }
      else if (c === '}') { depth--; if (depth === 0 && start >= 0) { const el = parseLoose(s.slice(start, k + 1)); if (el && typeof el === 'object') elements.push(el); start = -1; } }
      else if (c === ']' && depth === 0) break;
    }
  }
  return { fields, elements };
}

/** Фраза диктора из недописанного кадра — как только она закрыта кавычкой (элементы слайда идут после неё). */
export function partialSay(buf) {
  // перед say могут стоять h, layout, clear — простые поля
  const m = /^\{(?:\s*"(?:h|layout|clear|focus)"\s*:\s*(?:"(?:[^"\\]|\\.)*"|true|false|\[[^\]]*\])\s*,)*\s*"say"\s*:\s*("(?:[^"\\]|\\.)*")\s*[,}]/.exec(buf);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

/** Слова-названия предметов («q»: «cow») в недописанном кадре — чтобы начать грузить силуэты заранее. */
export function partialQueries(buf) {
  const out = [];
  for (const m of String(buf).matchAll(/"q"\s*:\s*"((?:[^"\\]|\\.){1,40})"/g)) out.push(m[1]);
  return out;
}

/** Имена значков и тел («name»: «bacteria») в недописанном кадре: незнакомое станет силуэтом — его тоже грузим заранее. */
export function partialNames(buf) {
  const out = [];
  for (const m of String(buf).matchAll(/"(?:name|shape)"\s*:\s*"((?:[^"\\]|\\.){1,40})"/g)) out.push(m[1]);
  return out;
}

/**
 * Потоковый разбор SVG: каждый законченный элемент верхнего уровня (внутри корневого <svg>) отдаётся сразу.
 * onRoot(открывающий тег корня) — когда он пришёл; onPart(текст элемента) — по мере готовности; done — пришёл </svg>.
 */
export class SvgStream {
  constructor(onRoot, onPart) { this.buf = ''; this.i = 0; this.root = false; this.depth = 0; this.start = -1; this.done = false; this.onRoot = onRoot; this.onPart = onPart; }
  feed(s) {
    if (this.done) return;
    this.buf += s;
    const b = this.buf;
    if (!this.root) {
      const r = b.indexOf('<svg', this.i);
      if (r < 0) return;
      const end = this.tagEnd(r);
      if (end < 0) return;
      this.root = true;
      this.onRoot(b.slice(r, end + 1));
      this.i = end + 1;
    }
    while (this.i < this.buf.length) {
      const lt = this.buf.indexOf('<', this.i);
      if (lt < 0) { this.i = this.buf.length; return; }
      if (this.buf.startsWith('<!--', lt)) { const c = this.buf.indexOf('-->', lt); if (c < 0) return; this.i = c + 3; continue; }
      const end = this.tagEnd(lt);
      if (end < 0) return;                                  // тег ещё не дописан
      const tag = this.buf.slice(lt, end + 1);
      this.i = end + 1;
      if (/^<\//.test(tag)) {                               // закрывающий
        if (this.depth === 0) { this.done = true; return; }   // </svg>
        this.depth--;
        if (this.depth === 0 && this.start >= 0) { this.onPart(this.buf.slice(this.start, end + 1)); this.start = -1; }
      } else if (/^<[?!]/.test(tag)) continue;
      else {
        if (this.depth === 0) this.start = lt;
        if (/\/>$/.test(tag)) { if (this.depth === 0) { this.onPart(tag); this.start = -1; } }
        else this.depth++;
      }
    }
  }
  /** Конец тега с учётом кавычек (в формулах может встретиться «>»). */
  tagEnd(at) {
    let q = null;
    for (let k = at + 1; k < this.buf.length; k++) {
      const c = this.buf[k];
      if (q) { if (c === q) q = null; }
      else if (c === '"' || c === "'") q = c;
      else if (c === '>') return k;
    }
    return -1;
  }
}
