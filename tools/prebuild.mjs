// Заранее собрать ответы на частые вопросы: сервер сохраняет каждый законченный ответ (сценарий + голос) в data/answers/,
// и потом такой вопрос в начале разговора показывается мгновенно.
// ТРАТИТ ЛИМИТЫ ПОДПИСКИ CLAUDE И ELEVENLABS — по одному полному ответу на вопрос. Запускать осознанно.
// Запуск при работающем сервере: node tools/prebuild.mjs [порт] ["вопрос 1|вопрос 2|…"]
const port = process.argv[2] || '4820';
const QUESTIONS = process.argv[3] ? process.argv[3].split('|').map(s => s.trim()).filter(Boolean) : [
  'Как работает интернет?', 'Что такое инфляция?', 'Как работает ипотека?', 'Почему небо голубое?', 'Как работает вакцина?',
  'Что такое блокчейн?', 'Как работает нейросеть?', 'Почему самолёт летает?', 'Как устроен двигатель внутреннего сгорания?',
  'Чем вирус отличается от бактерии?', 'Как работает GPS?', 'Что такое ДНК?',
];
const base = `http://localhost:${port}`;
const post = (url, body = {}) => fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

await fetch(base + '/api/state').catch(() => { throw new Error(`сервер на порту ${port} не отвечает`); });
for (const q of QUESTIONS) {
  await post('/api/reset').catch(() => {});                 // ответ сохраняется, только если вопрос — первый в разговоре
  const t0 = Date.now(), r = await post('/api/ask', { question: q, search: 'off' });
  let buf = '', beats = 0, saved = false, err = null;
  for await (const chunk of r.body) {
    buf += Buffer.from(chunk).toString('utf8');
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      if (!line.trim()) continue;
      const ev = JSON.parse(line);
      if (ev.type === 'beat') beats++;
      if (ev.type === 'done') saved = !!ev.saved;
      if (ev.type === 'error') err = ev.message;
    }
  }
  console.log(`${q} — ${err ? 'ОШИБКА ' + err : saved ? 'уже был сохранён' : `кадров ${beats}, ${Date.now() - t0} мс`}`);
}
console.log('Готово: ответы лежат в data/answers/ (только на этом компьютере).');
