// Готовые ответы: законченный ответ (сценарий и голос) сохраняется на этом компьютере в data/answers/, и тот же вопрос
// в начале разговора показывается мгновенно — без модели и без ElevenLabs. Ключ — основы значимых слов вопроса.
// Поменялась инструкция модели — старые ответы не используются: они собраны по прежним правилам.
// Папка data/ в репозиторий не попадает: в ней вопросы человека.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { keyOf } from './library.mjs';

const AGAIN = /^\s*(заново|ещё раз|еще раз|снова)(?![а-яёa-z])[\s,:—-]*/i;   // \b в JS не видит границу после кириллицы

export function createAnswers(dir, log = () => {}) {
  const file = key => path.join(dir, crypto.createHash('sha1').update(key).digest('hex').slice(0, 16) + '.json');
  return {
    /** «Заново …» — человек просит новый ответ, а не сохранённый. */
    wantsFresh: q => AGAIN.test(String(q || '')),
    clean: q => String(q || '').replace(AGAIN, ''),
    /** Сохранённый ответ на этот вопрос (по той же инструкции) или null. */
    get(question, promptHash) {
      const key = keyOf(question);
      if (!key) return null;
      try {
        const j = JSON.parse(fs.readFileSync(file(key), 'utf8'));
        return j.key === key && j.prompt === promptHash && Array.isArray(j.beats) && j.beats.length ? j : null;
      } catch { return null; }
    },
    put(question, promptHash, data) {
      const key = keyOf(question);
      if (!key) return false;
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(file(key), JSON.stringify({ key, prompt: promptHash, made: new Date().toISOString().slice(0, 10), ...data }));
        return true;
      } catch (err) { log('ответ не удалось сохранить:', String(err.message || err)); return false; }
    },
    drop(question) { try { fs.unlinkSync(file(keyOf(question))); return true; } catch { return false; } },
  };
}
