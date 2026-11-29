// Замер конвейера объяснений на эталонных вопросах: время этапов, объём, исправления и замечания к сценарию.
// Запуск при работающем сервере: node tools/bench.mjs [порт] [метка] ["вопрос 1|вопрос 2"] [повторов]
// Тратит лимиты подписки Claude и ElevenLabs: по одному ответу на вопрос и повтор. Итог — в data/bench-<метка>.json.
import fs from 'node:fs';
import path from 'node:path';

const port = process.argv[2] || '4820', tag = process.argv[3] || new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
const QUESTIONS = process.argv[4] ? process.argv[4].split('|') : [
  'Что такое инфляция?', 'Как работает мРНК-вакцина?', 'Почему самолёт летает?', 'Что такое блокчейн?',
  'Как работает ипотека?', 'Чем вирус отличается от бактерии?', 'Как устроен двигатель внутреннего сгорания?', 'Что такое нейросеть?',
];
const REPEAT = Math.max(1, +(process.argv[5] || 1));
const base = `http://localhost:${port}`;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const post = (url, body = {}) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

async function ask(question) {
  await post('/api/reset').catch(() => {});
  const t0 = Date.now();
  const r = await post('/api/ask', { question, search: 'auto' });
  if (!r.ok) throw new Error(`сервер ответил ${r.status}: ${await r.text()}`);
  const dec = new TextDecoder(); let buf = ''; const evs = [];
  for await (const chunk of r.body) {
    buf += dec.decode(chunk, { stream: true });
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); if (line.trim()) { const ev = JSON.parse(line); ev._at = Date.now() - t0; evs.push(ev); } }
  }
  return evs;
}

const out = [];
await fetch(base + '/api/state').catch(() => { throw new Error(`сервер на порту ${port} не отвечает`); });
await sleep(6000);                                         // процессы модели прогреваются
for (let rep = 0; rep < REPEAT; rep++) for (const q of QUESTIONS) {
  const evs = await ask(q);
  const beats = evs.filter(e => e.type === 'beat'), audio = evs.filter(e => e.type === 'audio');
  const done = evs.find(e => e.type === 'done') || {}, err = evs.find(e => e.type === 'error');
  const a0 = audio.find(a => a.i === 0);
  for (const ev of evs.filter(e => e.type === 'add')) { const b = beats.find(x => x.i === ev.i); if (b) b.add = [...(b.add || []), ...ev.add]; }   // первый слайд приходит частями
  const next = evs.find(e => e.type === 'next')?.items || [], meta = evs.find(e => e.type === 'meta');
  const r = {
    q, error: err?.message, timing: done.timing || {}, firstFrame: Math.max(beats[0]?._at || 0, a0?._at || 0), done: done._at,
    backup: !!done.backup, beats: beats.length, words: beats.reduce((s, b) => s + b.say.split(/\s+/).length, 0),
    speech: +audio.reduce((s, a) => s + (a.dur || 0), 0).toFixed(1), fixes: done.fixes || 0, issues: done.issues || [],
    next, title: meta?.title,
    script: beats.map(b => ({ h: b.h, say: b.say, layout: b.layout, focus: b.focus, add: b.add })),
  };
  out.push(r);
  console.log(`${q}\n  раскадровка ${r.timing.meta ?? '—'} | фраза ${r.timing.say0 ?? '—'} | кадр ${r.timing.beat0 ?? '—'}${r.timing.early != null ? ' (частями)' : ''} | голос готов ${r.timing.tts0 ?? '—'} | первый кадр ${r.firstFrame} | всё ${r.done} мс`
    + `\n  фраз ${r.beats}, слов ${r.words}, речь ${r.speech} с, исправлений ${r.fixes}, замечания: ${r.issues.join(', ') || 'нет'}${r.backup ? ', ответила запасная модель' : ''}${r.error ? '\n  ОШИБКА ' + r.error : ''}`);
  await sleep(1500);
}
const med = f => { const v = out.map(f).filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
const p95 = f => { const v = out.map(f).filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v[Math.min(v.length - 1, Math.ceil(v.length * 0.95) - 1)] : null; };
console.log(`\nИТОГО «${tag}»: первый кадр — медиана ${med(r => r.firstFrame)}, худший из 95% ${p95(r => r.firstFrame)} мс; весь сценарий ${med(r => r.done)} мс`);
console.log(`фраз ${(out.reduce((s, r) => s + r.beats, 0) / out.length).toFixed(1)}, слов ${Math.round(out.reduce((s, r) => s + r.words, 0) / out.length)}, исправлений ${out.reduce((s, r) => s + r.fixes, 0)}, замечаний ${out.reduce((s, r) => s + r.issues.length, 0)}`);
fs.mkdirSync(path.join(import.meta.dirname, '..', 'data'), { recursive: true });
fs.writeFileSync(path.join(import.meta.dirname, '..', 'data', `bench-${tag}.json`), JSON.stringify(out, null, 1));
