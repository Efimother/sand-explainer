// Библиотека сценок: scenes/*.json — эталоны, написанные руками; scenes/auto/*.json — то, что собрала модель
// по запросам пользователя (эта папка остаётся только на его компьютере). Ключи — формулировки запросов.

import fs from 'node:fs';
import path from 'node:path';

export const normKey = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();

// служебные слова в запросе не в счёт: «покажи мне, пожалуйста, анимацию водопада» = «водопад»
const STOP = new Set(['как', 'мне', 'нам', 'пожалуйста', 'анимацию', 'анимация', 'анимации', 'the', 'a', 'an', 'of', 'это', 'просто',
  'какой', 'какую', 'нибудь', 'красивый', 'красивую', 'красиво', 'еще', 'раз', 'заново', 'снова',
  'покажи', 'нарисуй', 'изобрази', 'перерисуй', 'анимируй', 'сделай', 'show', 'me', 'draw', 'animate']);

// Окончания русских слов — от длинных к коротким. Основа не короче трёх букв.
// Так «собака», «собаки», «собаку» совпадают, а «корону» и «корову» — нет (раньше сравнивались первые 4 буквы).
const ENDINGS = ['иями', 'ями', 'ами', 'ого', 'его', 'ому', 'ему', 'ыми', 'ими', 'ией', 'ий', 'ый', 'ой', 'ей', 'ую', 'юю', 'ая', 'яя',
  'ое', 'ее', 'ые', 'ие', 'ия', 'ов', 'ев', 'ам', 'ям', 'ах', 'ях', 'ом', 'ем', 'ы', 'и', 'а', 'я', 'у', 'ю', 'о', 'е', 'ь', 'й'];
export function stemRu(w) {
  if (!/[а-я]/.test(w)) return w;
  for (const e of ENDINGS) if (w.endsWith(e) && w.length - e.length >= 3) return w.slice(0, -e.length);
  return w;
}

/** Ключ запроса: основы значимых слов без порядка («бег собаки» = «собака бежит»? — нет: «бег» ≠ «беж»; это намеренно просто). */
export const keyOf = s => [...new Set(normKey(s).split(' ').filter(w => w.length >= 2 && !STOP.has(w)).map(stemRu))].sort().join(' ');

export function createLibrary(root, log = () => {}) {
  const AUTO = path.join(root, 'auto');
  const load = () => {
    const out = [];
    for (const dir of [root, AUTO]) {
      let names = [];
      try { names = fs.readdirSync(dir).filter(n => n.endsWith('.json')); } catch {}
      for (const n of names) {
        try {
          const j = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
          if ((Array.isArray(j.parts) && j.parts.length) || typeof j.svg === 'string') out.push({ file: path.join(dir, n), auto: dir === AUTO, ...j });
        } catch {}
      }
    }
    return out;
  };
  return {
    load,
    /** Сценка по запросу или null. */
    find(subject) {
      const want = keyOf(subject);
      if (!want) return null;
      return load().find(s => (s.keys || []).some(k => keyOf(k) === want)) || null;
    },
    /** Сохранить сценку модели. complete = false — сценка оборвалась, такую не храним. */
    save(subject, spec, complete = true) {
      if (!complete) { log(`сценка «${subject}» оборвалась — в библиотеку не сохраняю`); return false; }
      try {
        fs.mkdirSync(AUTO, { recursive: true });
        const slug = normKey(subject).replace(/ /g, '-').slice(0, 60) || 'scene';
        // сценку, которую человек отметил «хорошо», фоновые доработки не трогают
        if (spec.refined) { try { if (JSON.parse(fs.readFileSync(path.join(AUTO, slug + '.json'), 'utf8')).good) return false; } catch {} }
        const keys = [...new Set([normKey(subject), ...(Array.isArray(spec.keys) ? spec.keys.map(normKey) : [])])].filter(Boolean).slice(0, 8);
        const body = { title: spec.title, keys, made: new Date().toISOString().slice(0, 10), ...(spec.svg ? { svg: spec.svg } : { parts: spec.parts }) };
        if (spec.refined) body.refined = true;
        if (spec.reviewed) body.reviewed = true;
        if (spec.art) body.art = true;                               // рисунок художника к фразе, а не сценка «покажи»
        fs.writeFileSync(path.join(AUTO, slug + '.json'), JSON.stringify(body, null, 1));
        return true;
      } catch (err) { log('сценку не удалось сохранить:', String(err.message || err)); return false; }
    },
    /**
     * Оценка человека: «хорошо» — сценка закрепляется (фоновые доработки её не меняют); «перерисуй» — сценка, собранная
     * моделью, удаляется, и следующий показ рисует заново. Эталоны, написанные руками, не удаляются.
     */
    rate(subject, good) {
      const sc = this.find(subject);
      if (!sc || !sc.auto) return false;
      try {
        if (good) { const { file, auto, ...body } = sc; fs.writeFileSync(file, JSON.stringify({ ...body, good: true }, null, 1)); }
        else fs.unlinkSync(sc.file);
        return true;
      } catch (err) { log('оценку сценки не удалось сохранить:', String(err.message || err)); return false; }
    },
    /** Пометить сценку модели (например, «уже проверена глазами»). */
    mark(subject, patch) {
      const sc = this.find(subject);
      if (!sc || !sc.auto) return false;
      try { const { file, auto, ...body } = sc; fs.writeFileSync(file, JSON.stringify({ ...body, ...patch }, null, 1)); return true; } catch { return false; }
    },
    /** Названия сценок для инструкции модели. */
    // рисунки художника (описания вроде «жидкость через узкую трубку…») в список не идут: он менялся бы после каждого
    // ответа, а с ним — инструкция модели (прогретый процесс выбрасывался бы, сохранённые ответы не совпадали)
    names: () => [...new Set(load().filter(sc => !sc.art).map(sc => normKey(sc.title || (sc.keys || [])[0])).filter(n => n && n.split(' ').length <= 4))].sort(),
  };
}
