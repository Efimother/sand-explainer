// «Точки» — локальный сервер прототипа.
// Вопрос → Claude (по подписке, через Claude Code CLI) → сценарий кадрами → ElevenLabs (голос + таймкоды) → браузер.
// Без зависимостей: только встроенные модули Node 20+.
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = import.meta.dirname;
const PUBLIC = path.join(ROOT, 'public');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
const portArg = process.argv.indexOf('--port');
const PORT = Number((portArg > 0 && process.argv[portArg + 1]) || process.env.PORT || cfg.port || 4820);
// Инструкция модели читается при каждом запуске процесса: prompt.md можно править без перезапуска сервера.
let promptCache = fs.readFileSync(path.join(ROOT, 'prompt.md'), 'utf8');
let showPromptCache = '';
function showPrompt() {
  try { showPromptCache = fs.readFileSync(path.join(ROOT, 'prompt-show.md'), 'utf8'); } catch {}
  return showPromptCache;
}

// ───────────────────────── библиотека сценок ─────────────────────────
// scenes/*.json — эталоны, написанные руками; scenes/auto/*.json — то, что собрала модель. Ключи — запросы, на которые сценка отвечает.

const SCENES = path.join(ROOT, 'scenes');
const SCENES_AUTO = path.join(SCENES, 'auto');
const normKey = s => String(s || '').toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
// сравниваем по основам слов, без порядка: «бег собаки» = «собаки бег»; служебные слова не в счёт
const STOP = new Set(['как', 'мне', 'нам', 'пожалуйста', 'анимацию', 'анимация', 'анимации', 'the', 'a', 'an', 'of', 'это', 'просто', 'какой', 'нибудь', 'какую', 'красивый', 'красивую']);
const stems = s => [...new Set(normKey(s).split(' ').filter(w => w.length >= 2 && !STOP.has(w)).map(w => w.slice(0, 4)))].sort().join(' ');

function loadScenes() {
  const out = [];
  for (const dir of [SCENES, SCENES_AUTO]) {
    let names = [];
    try { names = fs.readdirSync(dir).filter(n => n.endsWith('.json')); } catch {}
    for (const n of names) {
      try {
        const j = JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8'));
        if ((Array.isArray(j.parts) && j.parts.length) || typeof j.svg === 'string') out.push({ file: path.join(dir, n), auto: dir === SCENES_AUTO, ...j });
      } catch {}
    }
  }
  return out;
}
function findScene(subject) {
  const want = stems(subject);
  if (!want) return null;
  return loadScenes().find(s => (s.keys || []).some(k => stems(k) === want)) || null;
}
function saveScene(subject, spec) {
  try {
    fs.mkdirSync(SCENES_AUTO, { recursive: true });
    const slug = normKey(subject).replace(/ /g, '-').slice(0, 60) || 'scene';
    const keys = [...new Set([normKey(subject), ...(Array.isArray(spec.keys) ? spec.keys.map(normKey) : [])])].filter(Boolean).slice(0, 8);
    const body = { title: spec.title, keys, made: new Date().toISOString().slice(0, 10), ...(spec.svg ? { svg: spec.svg } : { parts: spec.parts }) };
    if (spec.refined) body.refined = true;
    fs.writeFileSync(path.join(SCENES_AUTO, slug + '.json'), JSON.stringify(body, null, 1));
  } catch (err) { log('сценку не удалось сохранить:', String(err.message || err)); }
}

/** «Покажи водопад» → { subject: 'водопад', fresh } — просьба показать анимацию, а не объяснить. Иначе null. */
function showRequest(q) {
  const m = /^\s*(заново\s+|ещё раз\s+|еще раз\s+)?(покажи|нарисуй|изобрази|перерисуй|анимируй|сделай анимацию|анимация|анимацию|show me|show|draw|animate)[\s,:—-]+(?:мне\s+)?(?:анимацию\s+)?(.+)$/i.exec(q);
  if (!m) return null;
  const subject = m[3].replace(/[.!?…]+$/, '').trim();
  // «покажи, как работает DNS» — это вопрос на объяснение со слайдами, а не сценка
  if (!subject || /(как\s+(работа|устроен|действу|происход)|почему|что такое|зачем|чем отлича|в чём разниц|объясни|расскажи)/i.test(subject)) return null;
  return { subject, fresh: !!m[1] || /перерисуй/i.test(m[2]) };
}

function systemPrompt() {
  try { promptCache = fs.readFileSync(path.join(ROOT, 'prompt.md'), 'utf8'); } catch {}
  // Живые сценки из библиотеки можно ставить на слайды объяснений: модель называет сценку, сервер подставляет её части.
  const names = [...new Set(loadScenes().map(sc => normKey(sc.title || (sc.keys || [])[0])).filter(Boolean))].slice(0, 60);
  if (!names.length) return promptCache;
  return promptCache + `

## Живые сценки
Готовая анимация из песка как объект слайда: {"id":"wf","t":"scene","name":"водопад","slot":"main","label":"Водопад"} — ставь её главным объектом, когда на слайде речь именно об этом предмете или движении. Доступные сценки (name — точно из списка): ${names.join(', ')}.
`;
}

/** Сценка на слайде задана именем — подставляем её части из библиотеки. */
function inlineScene(el) {
  if (!el || typeof el !== 'object' || String(el.t || el.type).toLowerCase() !== 'scene' || Array.isArray(el.parts)) return el;
  const sc = findScene(el.name || el.label || '');
  return sc ? { ...el, ...(sc.svg ? { svg: sc.svg } : { parts: sc.parts }) } : el;
}

const log = (...a) => console.log(new Date().toISOString().slice(11, 23), ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ───────────────────────── Claude CLI ─────────────────────────

function findClaude() {
  const cands = [
    process.env.CLAUDE_BIN,
    cfg.claude?.bin,
    process.env.APPDATA && path.join(process.env.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'),
    path.join(os.homedir(), '.local', 'bin', 'claude.exe'),
    path.join(os.homedir(), '.local', 'bin', 'claude'),
    '/usr/local/bin/claude',
  ].filter(Boolean);
  for (const c of cands) if (fs.existsSync(c)) return c;
  try {
    const out = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['claude'], { encoding: 'utf8' })
      .split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    return out.find(p => /\.exe$/i.test(p)) || (process.platform !== 'win32' ? out[0] : null) || null;
  } catch { return null; }
}

const CLAUDE_BIN = findClaude();
// Отдельная пустая папка: CLI не подхватит CLAUDE.md и настройки чужого проекта.
const CLAUDE_CWD = path.join(os.tmpdir(), 'explain-dots-cwd');
fs.mkdirSync(CLAUDE_CWD, { recursive: true });

// Убираем переменные, которыми окружение хоста (десктоп-приложение, другой Claude) могло бы
// перенаправить CLI: остаётся обычный вход по подписке из ~/.claude.
function cleanEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) {
    if (/^(CLAUDE_CODE_|CLAUDECODE$|CLAUDE_AGENT_SDK_|ANTHROPIC_|CLAUDE_PID$|CLAUDE_PREVIEW)/.test(k)) delete env[k];
  }
  return env;
}

class ClaudeProc {
  // backup — запасной вариант на случай, когда основная модель «задумалась»: модель без режима
  // размышлений и без инструментов. Отвечает чуть проще, зато всегда сразу.
  constructor({ backup = false, show = false, search = false } = {}) {
    this.born = Date.now();
    this.backup = backup;
    this.dead = false;
    this.stderr = '';
    this.onEvent = null;
    this.onExit = null;
    const args = [
      '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
      '--include-partial-messages',
      '--safe-mode', '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands',
    ];
    const env = cleanEnv();
    if (show) {
      const S = cfg.show || {};
      args.push('--model', S.model || 'claude-sonnet-5-5', '--effort', S.effort || 'low');
      if (search) args.push('--tools', 'WebSearch', '--allowedTools', 'WebSearch');
      else { args.push('--tools', ''); env.MAX_THINKING_TOKENS = '0'; }      // быстрая сценка — без размышлений: каждая секунда на счету
    } else if (backup) {
      args.push('--model', cfg.claude.fallbackModel, '--tools', '');
      env.MAX_THINKING_TOKENS = '0';
    } else {
      args.push('--model', cfg.claude.model, '--effort', cfg.claude.effort || 'low', '--tools', 'WebSearch', '--allowedTools', 'WebSearch');
    }
    args.push('--system-prompt', show ? showPrompt() : systemPrompt());
    this.child = spawn(CLAUDE_BIN, args, { cwd: CLAUDE_CWD, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = '';
    this.child.stdout.setEncoding('utf8');
    this.child.stdout.on('data', chunk => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let ev;
        try { ev = JSON.parse(line); } catch { continue; }
        this.onEvent?.(ev);
      }
    });
    this.child.stderr.setEncoding('utf8');
    this.child.stderr.on('data', d => { this.stderr = (this.stderr + d).slice(-2000); });
    this.child.stdin.on('error', () => {});
    this.child.on('error', err => { this.dead = true; this.stderr += String(err.message || err); this.onExit?.(-1); });
    this.child.on('exit', code => { this.dead = true; this.onExit?.(code); });
  }
  send(text) {
    this.child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] } }) + '\n');
  }
  kill() {
    if (this.dead) return;
    try { this.child.stdin.end(); } catch {}
    try { this.child.kill(); } catch {}
  }
}

// Один «прогретый» процесс ждёт вопроса: запуск CLI не входит во время ответа.
let warm = null;
let lastActivity = 0;
const WARM_MAX_AGE = 12 * 60e3;   // пересоздаём, чтобы не держать протухший процесс
const WARM_IDLE_STOP = 15 * 60e3; // страница закрыта — не держим процесс зря

function ensureWarm() {
  if (!CLAUDE_BIN) return;
  lastActivity = Date.now();
  setTimeout(ensureWarmShow, 1500);                      // и процесс для сценок — чуть позже, чтобы не мешать старту основного
  if (warm && (warm.dead || Date.now() - warm.born > WARM_MAX_AGE)) { warm.kill(); warm = null; }
  if (!warm) {
    const p = new ClaudeProc();
    p.onExit = () => { if (warm === p) warm = null; };
    warm = p;
  }
}
let warmShow = null;
function ensureWarmShow() {
  if (!CLAUDE_BIN) return;
  if (warmShow && (warmShow.dead || Date.now() - warmShow.born > WARM_MAX_AGE)) { warmShow.kill(); warmShow = null; }
  if (!warmShow) { const p = new ClaudeProc({ show: true }); p.onExit = () => { if (warmShow === p) warmShow = null; }; warmShow = p; }
}
function takeShowProc() {
  ensureWarmShow();
  const p = warmShow;
  warmShow = null;
  setTimeout(ensureWarmShow, 250);
  return p;
}
function takeProc() {
  const wasWarm = !!(warm && !warm.dead && Date.now() - warm.born > 400);
  ensureWarm();
  const p = warm;
  warm = null;
  setTimeout(ensureWarm, 250);
  return { proc: p, wasWarm };
}
setInterval(() => {
  if (warm && Date.now() - lastActivity > WARM_IDLE_STOP) { warm.kill(); warm = null; }
  if (warmShow && Date.now() - lastActivity > WARM_IDLE_STOP) { warmShow.kill(); warmShow = null; }
}, 60e3).unref();

// ───────────────────────── ElevenLabs ─────────────────────────

function loadElevenKey() {
  if (process.env.ELEVENLABS_API_KEY) return { key: process.env.ELEVENLABS_API_KEY, source: 'переменная окружения' };
  for (const f of [path.join(ROOT, '.env'), path.join(ROOT, '..', '..', '.env')]) {
    try {
      const m = fs.readFileSync(f, 'utf8').match(/^\s*ELEVENLABS_API_KEY\s*=\s*["']?([^"'\r\n]+)/m);
      if (m) return { key: m[1].trim(), source: path.basename(path.dirname(f)) + '/.env' };
    } catch {}
  }
  // Ключ уже лежит в настройках MCP-сервера ElevenLabs у Claude Code — читаем оттуда, не дублируя.
  try {
    const m = fs.readFileSync(path.join(os.homedir(), '.claude.json'), 'utf8').match(/"ELEVENLABS_API_KEY"\s*:\s*"([^"]+)"/);
    if (m) return { key: m[1], source: '~/.claude.json (MCP elevenlabs)' };
  } catch {}
  return null;
}
const EL = loadElevenKey();

class Semaphore {
  constructor(n) { this.n = n; this.q = []; }
  async acquire() { if (this.n > 0) { this.n--; return; } await new Promise(r => this.q.push(r)); }
  release() { const r = this.q.shift(); if (r) r(); else this.n++; }
}
const ttsSlots = new Semaphore(3);

function wordsFromAlignment(al) {
  const ch = al?.characters || [], st = al?.character_start_times_seconds || [], en = al?.character_end_times_seconds || [];
  const words = [];
  let cur = null;
  let tag = false;                                   // метка паузы <break …/> приходит в таймкодах как текст — пропускаем её
  for (let i = 0; i < ch.length; i++) {
    if (ch[i] === '<') tag = true;
    if (tag) { if (ch[i] === '>') tag = false; if (cur) { words.push(cur); cur = null; } continue; }
    if (/\s/.test(ch[i])) { if (cur) { words.push(cur); cur = null; } continue; }
    if (!cur) cur = [ch[i], st[i], en[i]];
    else { cur[0] += ch[i]; cur[2] = en[i]; }
  }
  if (cur) words.push(cur);
  const r3 = x => Math.round(x * 1000) / 1000;
  return { words: words.map(w => [w[0], r3(w[1]), r3(w[2])]), dur: en.length ? r3(en[en.length - 1]) : 0 };
}

async function synth(text, prevText) {
  await ttsSlots.acquire();
  try {
    const t = cfg.tts;
    const url = `https://api.elevenlabs.io/v1/text-to-speech/${t.voiceId}/with-timestamps?output_format=${t.format || 'mp3_22050_32'}`;
    const body = { text, model_id: t.model };
    if (t.language && /v2_5/.test(t.model)) body.language_code = t.language;
    if (prevText) body.previous_text = prevText;
    if (t.speed && t.speed !== 1) body.voice_settings = { speed: t.speed };
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'xi-api-key': EL.key, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20000),
      });
      if (r.ok) {
        const j = await r.json();
        return { b64: j.audio_base64, ...wordsFromAlignment(j.alignment) };
      }
      const errText = (await r.text()).slice(0, 240);
      if ((r.status === 429 || r.status >= 500) && attempt < 2) { await sleep(350 * (attempt + 1)); continue; }
      throw new Error(`ElevenLabs ${r.status}: ${errText}`);
    }
  } finally { ttsSlots.release(); }
}

// ───────────────────────── разбор потока модели ─────────────────────────

// Вытаскивает из потока текста JSON-объекты верхнего уровня по мере их закрытия.
// Не зависит от переносов строк: переживёт и NDJSON, и «красивый» JSON, и обёртку-массив.
class ObjectStream {
  constructor({ onObject, onPartial }) {
    this.onObject = onObject; this.onPartial = onPartial;
    this.cur = ''; this.depth = 0; this.inStr = false; this.esc = false;
  }
  feed(chunk) {
    for (const c of chunk) {
      if (this.depth === 0) {
        if (c === '{') { this.depth = 1; this.cur = '{'; }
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
}

const cleanSay = s => String(s).replace(/[*_`#<>]/g, '').replace(/\s+/g, ' ').replace(/^[\s|]+|[\s|]+$/g, '').trim();
// «|» в реплике — смысловая пауза: в голосе — тишина, в субтитрах и истории её нет.
const PAUSE = /\s*\|\s*/g;
const plainSay = s => s.replace(PAUSE, ' ').replace(/\s+/g, ' ').trim();
const voiceSay = s => s.replace(PAUSE, ` <break time="${cfg.tts.pause ?? 0.5}s" /> `).trim();

// ───────────────────────── диалог ─────────────────────────

let history = [];      // [{ q, title, says: [] }]
let activeJob = null;

const FRESH = /(сегодня|сейчас|вчера|на этой неделе|в этом году|новост|последн|свеж|актуальн|текущ|курс |цен[аыу]|стоит сколько|сколько стоит|прогноз|погод|20(2[6-9]|3\d)|вышел|вышла|релиз|верси[яи] \d|news|latest|price|today)/i;
function buildPrompt(question, search) {
  if (search === 'auto' && !FRESH.test(question)) search = 'off';
  const mode = { auto: 'авто', on: 'всегда', off: 'нет' }[search] || 'авто';
  let p = `[поиск: ${mode}]\n`;
  const past = history.slice(-6);
  if (past.length) {
    p += '[Ранее в диалоге]\n';
    for (const h of past) p += `Вопрос: ${h.q}\nТвой ответ: ${h.says.join(' ')}\n`;
    p += '[Новый вопрос. Если это уточнение — ответь только на него, на уровень глубже, не повторяя сказанного. Если тема другая — объясни её с базового уровня.]\n';
  } else {
    p += '[Первый вопрос по теме]\n';
  }
  // Напоминание в конце сообщения: без него модель на части вопросов уходит в размышления на 5–10 секунд.
  return p + question + '\n\n(Отвечай сразу, без размышлений: первым символом начинай NDJSON.)';
}

function handleAsk(req, res, body) {
  const question = String(body.question || '').trim().slice(0, 600);
  const search = ['auto', 'on', 'off'].includes(body.search) ? body.search : 'auto';
  if (!question) return sendJson(res, 400, { error: 'Пустой вопрос' });
  if (!CLAUDE_BIN) return sendJson(res, 500, { error: 'Не найден Claude Code CLI (claude). Установите его или пропишите путь в config.json → claude.bin' });

  activeJob?.abort();

  const show = showRequest(question);
  if (show) return handleShow(res, question, show);

  const t0 = Date.now();
  const T = () => Date.now() - t0;
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  res.flushHeaders?.();

  const { proc, wasWarm } = takeProc();
  const job = { says: [], title: null, searched: false, firstText: 0, thinkMs: 0, done: false, aborted: false };
  activeJob = job;
  let beatIndex = 0;
  let thinkFrom = 0;
  const tts = [];        // по номеру кадра: { say, promise }
  const pending = [];

  const emit = o => { if (!job.aborted && !res.writableEnded) res.write(JSON.stringify({ ...o, t: T() }) + '\n'); };

  const remember = () => {
    if (job.remembered || !job.says.length) return;
    job.remembered = true;
    history.push({ q: question, title: job.title || question.slice(0, 40), says: job.says.slice() });
    if (history.length > 12) history = history.slice(-12);
  };
  const procs = new Set([proc]);   // основная модель и, если понадобилась, запасная
  let winner = null;               // чей ответ показываем: кто первым начал писать
  let hedgeTimer = null;
  const drop = p => { p.onEvent = null; p.onExit = null; p.kill(); procs.delete(p); };
  const claim = p => {
    if (winner) return winner === p;
    winner = p;
    clearTimeout(hedgeTimer);
    if (thinkFrom) { job.thinkMs += T() - thinkFrom; thinkFrom = 0; }   // запасная обогнала — фиксируем, сколько ждали основную
    for (const o of [...procs]) if (o !== p) drop(o);
    return true;
  };
  const close = () => {
    if (job.done) return;
    job.done = true;
    clearTimeout(timer);
    clearTimeout(hedgeTimer);
    for (const p of [...procs]) drop(p);
    if (activeJob === job) activeJob = null;
    remember();
    if (!res.writableEnded) res.end();
  };
  job.abort = () => { job.aborted = true; close(); };
  const fail = message => { log('ошибка:', message); emit({ type: 'error', message }); close(); };
  const timer = setTimeout(() => fail('Модель не ответила за 90 секунд'), 90e3);
  res.on('close', () => { if (!job.done) { job.aborted = true; close(); } });

  const startTts = (i, say) => {
    if (tts[i]?.say === say) return tts[i].promise;
    const prev = i > 0 ? job.says[i - 1] || '' : '';
    const promise = EL
      ? synth(voiceSay(say), prev).catch(e => ({ error: String(e.message || e) }))
      : Promise.resolve({ error: 'Ключ ElevenLabs не найден — показываю без голоса' });
    tts[i] = { say, promise };
    return promise;
  };

  const parser = new ObjectStream({
    // Озвучку кадра запускаем, как только дописана реплика — не дожидаясь списка элементов.
    onPartial(buf) {
      if (tts[beatIndex]) return;
      // перед say могут стоять h, layout, clear — простые поля; элементы слайда идут после say
      const m = /^\{(?:\s*"(?:h|layout|clear)"\s*:\s*(?:"(?:[^"\\]|\\.)*"|true|false)\s*,)*\s*"say"\s*:\s*("(?:[^"\\]|\\.)*")\s*[,}]/.exec(buf);
      if (!m) return;
      try { const say = cleanSay(JSON.parse(m[1])); if (say) startTts(beatIndex, say); } catch {}
    },
    onObject(raw) {
      let o;
      try { o = JSON.parse(raw); } catch { return; }
      if (typeof o.say === 'string' && cleanSay(o.say)) {
        const i = beatIndex++;
        const say = cleanSay(o.say);
        job.says[i] = plainSay(say);
        emit({
          type: 'beat', i, say: plainSay(say),
          h: typeof o.h === 'string' ? o.h.trim().slice(0, 28) : '',
          layout: typeof o.layout === 'string' ? o.layout.trim().slice(0, 24) : undefined,   // раскладка слайда
          add: Array.isArray(o.add) ? o.add.map(inlineScene) : [],
          del: Array.isArray(o.del) ? o.del.map(String) : [],
          clear: !!o.clear,
          focus: Array.isArray(o.focus) ? o.focus.map(String) : null,
        });
        pending.push(startTts(i, say).then(r => {
          if (r.error) emit({ type: 'audio', i, error: r.error });
          else emit({ type: 'audio', i, b64: r.b64, words: r.words, dur: r.dur });
        }));
      } else if (typeof o.title === 'string' && o.title.trim()) {
        job.title = o.title.trim().slice(0, 60);
        emit({ type: 'meta', title: job.title });
      } else if (Array.isArray(o.sources)) {
        const items = o.sources
          .filter(s => s && typeof s.url === 'string' && /^https?:\/\//i.test(s.url))
          .slice(0, 5)
          .map(s => ({ title: String(s.title || s.url).slice(0, 120), url: s.url }));
        if (items.length) emit({ type: 'sources', items });
      }
    },
  });

  const finish = async ev => {
    if (job.finishing || job.done) return;
    job.finishing = true;
    const bad = ev.is_error || (ev.subtype && ev.subtype !== 'success');
    if (beatIndex === 0) {
      const raw = String(ev.result || '').trim();
      let hint = raw ? raw.slice(0, 240) : 'пустой ответ';
      if (/login|api key|authenticat|credential/i.test(raw)) hint += ' — откройте терминал, запустите `claude` и выполните /login';
      return fail(bad ? `Claude: ${hint}` : `Модель ответила не сценарием: ${hint}`);
    }
    await Promise.allSettled(pending);
    const u = ev.usage || {};
    emit({
      type: 'done', beats: beatIndex, searched: job.searched, firstText: job.firstText, thinkMs: job.thinkMs, warm: wasWarm,
      backup: !!winner?.backup,
      tokens: { in: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0), out: u.output_tokens || 0 },
    });
    log(`готово: «${question.slice(0, 50)}» кадров=${beatIndex} первый текст=${job.firstText}мс всего=${T()}мс размышления=${job.thinkMs}мс поиск=${job.searched} прогрет=${wasWarm} запасная=${!!winner?.backup}`);
    close();
  };

  // Подстраховка: основная модель изредка уходит в размышления на 5–10 секунд, и отключить это нельзя.
  // Если она задумалась дольше hedgeAfterMs — параллельно спрашиваем запасную; показываем того, кто начал писать первым.
  const startBackup = () => {
    if (job.done || winner || [...procs].some(p => p.backup)) return;
    const b = new ClaudeProc({ backup: true });
    procs.add(b);
    wire(b);
    b.send(buildPrompt(question, 'off'));
    log(`подстраховка на ${T()}мс: основная модель думает, запущена запасная (${cfg.claude.fallbackModel})`);
  };
  const armBackup = () => {
    if (hedgeTimer || !cfg.claude.fallbackModel || search === 'on') return;
    hedgeTimer = setTimeout(() => { if (thinkFrom) startBackup(); }, cfg.claude.hedgeAfterMs ?? 700);
  };

  const wire = p => {
    p.onEvent = ev => {
      if (job.done || (winner && winner !== p)) return;
      if (ev.type === 'stream_event') {
        const e = ev.event;
        if (e.type === 'content_block_start' && e.content_block?.type === 'tool_use') {
          if (!claim(p)) return;
          job.searched = true;
          emit({ type: 'status', stage: 'searching' });
        } else if (e.type === 'content_block_start' && e.content_block?.type === 'thinking') {
          if (!p.backup) { thinkFrom = T(); armBackup(); }   // засекаем, сколько стоило раздумье
        } else if (e.type === 'content_block_stop' && thinkFrom && !p.backup) {
          job.thinkMs += T() - thinkFrom; thinkFrom = 0;
        } else if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') {
          if (!claim(p)) return;
          if (!job.firstText) job.firstText = T();
          parser.feed(e.delta.text);
        }
      } else if (ev.type === 'assistant') {
        for (const b of ev.message?.content || []) {
          if (b.type === 'tool_use' && b.input?.query) emit({ type: 'status', stage: 'searching', query: String(b.input.query).slice(0, 120) });
        }
      } else if (ev.type === 'user') {
        if (job.searched) emit({ type: 'status', stage: 'writing' });
      } else if (ev.type === 'result') {
        // Ответ без единого слова от одной модели, пока вторая ещё работает, — просто снимаем её с забега.
        if (!winner && procs.size > 1) return drop(p);
        claim(p);
        finish(ev);
      }
    };
    p.onExit = code => {
      procs.delete(p);
      if (job.done || job.finishing) return;
      if (winner === p || (!winner && procs.size === 0)) fail(`Claude CLI завершился раньше времени (код ${code}). ${p.stderr.trim().slice(-300)}`);
    };
  };

  emit({ type: 'start', warm: wasWarm });
  if (proc.dead) return fail(`Claude CLI не запустился. ${proc.stderr.trim().slice(-300)}`);
  wire(proc);
  if (process.env.EXPLAIN_FORCE_BACKUP) { drop(proc); startBackup(); }   // отладка: отвечать только запасной моделью
  else proc.send(buildPrompt(question, search));
}

// ───────────────────────── режим «покажи» ─────────────────────────

/** Достаёт из ответа модели один JSON-объект со сценкой. */
function parseScene(text) {
  const s = String(text || '').replace(/```(?:json)?/gi, '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    const j = JSON.parse(s.slice(a, b + 1));
    if (!Array.isArray(j.parts)) return null;
    j.parts = j.parts.filter(p => p && typeof p === 'object').slice(0, 40);
    return j.parts.length ? j : null;
  } catch { return null; }
}

/**
 * Потоковый разбор SVG: каждый законченный элемент верхнего уровня (внутри корневого <svg>) отдаётся сразу.
 * onRoot(атрибуты корня) — когда пришёл открывающий тег; onPart(текст элемента) — по мере готовности.
 */
class SvgStream {
  constructor(onRoot, onPart) { this.buf = ''; this.i = 0; this.root = false; this.depth = 0; this.start = -1; this.onRoot = onRoot; this.onPart = onPart; }
  feed(s) {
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

/** Доработка неуверенной сценки в фоне: модель с поиском рисует точнее, результат заменяет запись в библиотеке. */
let refining = false;
function refineScene(subject, query) {
  if (refining || !CLAUDE_BIN) return;
  refining = true;
  const t0 = Date.now(), p = new ClaudeProc({ show: true, search: true });
  let text = '', searched = false;
  const stop = () => { refining = false; p.onEvent = null; p.onExit = null; p.kill(); clearTimeout(timer); };
  const timer = setTimeout(stop, 120e3);
  p.onEvent = ev => {
    if (ev.type === 'stream_event' && ev.event.type === 'content_block_delta' && ev.event.delta?.type === 'text_delta') text += ev.event.delta.text;
    else if (ev.type === 'stream_event' && ev.event.type === 'content_block_start' && ev.event.content_block?.type === 'tool_use') searched = true;
    else if (ev.type === 'user' && searched) text = '';
    else if (ev.type === 'result') {
      const a = text.indexOf('<svg'), b = text.lastIndexOf('</svg>');
      if (a >= 0 && b > a) {
        const svg = text.slice(a, b + 6), title = (/data-title=['"]([^'"]+)/.exec(svg) || [])[1] || subject;
        saveScene(subject, { title, svg, refined: true });
        log(`сценка доработана в фоне: «${subject}» поиск=${searched} за ${Date.now() - t0}мс`);
      }
      stop();
    }
  };
  p.onExit = () => stop();
  p.send(`Покажи: ${subject}\n[Доработка. У тебя есть WebSearch: сначала сделай ровно один запрос — «${query || subject}», — и нарисуй по найденному точнее: устройство, пропорции, как движутся части. data-unsure не ставь.]`);
}

function handleShow(res, question, { subject, fresh }) {
  const t0 = Date.now(), T = () => Date.now() - t0;
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  res.flushHeaders?.();
  const job = { done: false, aborted: false };
  activeJob = job;
  let proc = null;
  const emit = o => { if (!job.aborted && !res.writableEnded) res.write(JSON.stringify({ ...o, t: T() }) + '\n'); };
  const close = () => {
    if (job.done) return;
    job.done = true;
    clearTimeout(timer);
    if (proc) { proc.onEvent = null; proc.onExit = null; proc.kill(); }
    if (activeJob === job) activeJob = null;
    if (!res.writableEnded) res.end();
  };
  job.abort = () => { job.aborted = true; close(); };
  const fail = message => { log('ошибка:', message); emit({ type: 'error', message }); close(); };
  const timer = setTimeout(() => fail('Модель не собрала сценку за 90 секунд'), 90e3);
  res.on('close', () => { if (!job.done) { job.aborted = true; close(); } });

  emit({ type: 'start', show: true });
  const known = fresh ? null : findScene(subject);
  if (known) {
    emit({ type: 'meta', title: known.title || subject });
    emit({ type: 'scene', spec: { title: known.title || subject, ...(known.svg ? { svg: known.svg } : { parts: known.parts }) }, source: known.auto ? 'library-auto' : 'library' });
    emit({ type: 'done', show: true, searched: false, source: 'library' });
    log(`сценка из библиотеки: «${subject}» (${path.basename(known.file)}) ${T()}мс`);
    return close();
  }

  // Незаготовленный запрос: модель (заранее запущенная, без поиска — ради 5 секунд) пишет SVG, и каждая готовая часть
  // рисунка сразу уходит на экран. Неуверенную сценку потом дорабатывает в фоне модель с поиском.
  emit({ type: 'status', stage: 'writing' });
  proc = takeShowProc();
  let text = '', rootTag = '', parts = 0, firstPart = 0, firstText = 0, thinkAt = 0;
  const svgs = new SvgStream(tag => {
    rootTag = tag;
    const title = (/data-title=['"]([^'"]+)/.exec(tag) || [])[1] || subject;
    emit({ type: 'meta', title });
    emit({ type: 'scene-start', title });
  }, part => {
    parts++;
    if (!firstPart) firstPart = T();
    emit({ type: 'scene-part', svg: part });
  });
  proc.onEvent = ev => {
    if (job.done) return;
    if (ev.type === 'stream_event') {
      const d = ev.event;
      if (d.type === 'content_block_start' && d.content_block?.type === 'thinking') thinkAt ||= T();
      if (d.type === 'content_block_delta' && d.delta?.type === 'text_delta') { firstText ||= T(); text += d.delta.text; svgs.feed(d.delta.text); }
    } else if (ev.type === 'result') {
      if (!parts) {
        // модель ответила не SVG — пробуем прежний формат JSON
        const spec = parseScene(text) || parseScene(ev.result);
        if (!spec) return fail(ev.is_error ? `Claude: ${String(ev.result || '').slice(0, 240)}` : 'Модель ответила не сценкой — попробуйте переформулировать');
        const title = String(spec.title || subject).slice(0, 60);
        saveScene(subject, { ...spec, title });
        emit({ type: 'meta', title });
        emit({ type: 'scene', spec: { title, parts: spec.parts }, source: 'model' });
      } else {
        const a = text.indexOf('<svg'), b = text.lastIndexOf('</svg>');
        const svg = a >= 0 ? (b > a ? text.slice(a, b + 6) : text.slice(a) + '</svg>') : '';
        const title = (/data-title=['"]([^'"]+)/.exec(rootTag) || [])[1] || subject;
        if (svg) saveScene(subject, { title, svg });
        const unsure = /data-unsure=['"]true/.test(rootTag), query = (/data-query=['"]([^'"]+)/.exec(rootTag) || [])[1];
        if (unsure) setTimeout(() => refineScene(subject, query), 300);
      }
      emit({ type: 'done', show: true, source: 'model' });
      log(`сценка от модели: «${subject}» частей=${parts} размышления с=${thinkAt || 'нет'} первый текст=${firstText}мс первая часть=${firstPart}мс всего=${T()}мс`);
      close();
    }
  };
  proc.onExit = code => { if (!job.done) fail(`Claude CLI завершился раньше времени (код ${code}). ${proc.stderr.trim().slice(-300)}`); };
  if (proc.dead) return fail(`Claude CLI не запустился. ${proc.stderr.trim().slice(-300)}`);
  proc.send(`Покажи: ${subject}`);
}

// ───────────────────────── HTTP ─────────────────────────

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
};

function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.setEncoding('utf8');
    req.on('data', d => { s += d; if (s.length > 1e5) { reject(new Error('слишком большой запрос')); req.destroy(); } });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep) && file !== PUBLIC) { res.writeHead(403).end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Не найдено'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (req.method === 'GET' && url.pathname === '/api/state') {
      ensureWarm();
      return sendJson(res, 200, {
        claude: { found: !!CLAUDE_BIN, model: cfg.claude.model },
        tts: { enabled: !!EL, model: cfg.tts.model, voice: cfg.tts.voiceName || cfg.tts.voiceId },
        history: history.map(h => ({ title: h.title, q: h.q })),
      });
    }
    if (req.method === 'POST' && url.pathname === '/api/warm') { ensureWarm(); res.writeHead(204).end(); return; }
    if (req.method === 'POST' && url.pathname === '/api/reset') {
      activeJob?.abort();
      history = [];
      ensureWarm();
      res.writeHead(204).end();
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/ask') return handleAsk(req, res, await readBody(req));
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, url.pathname);
    res.writeHead(405).end();
  } catch (e) {
    log('сбой запроса:', e);
    if (!res.headersSent) sendJson(res, 500, { error: String(e.message || e) });
    else res.end();
  }
});

server.on('error', e => {
  if (e.code === 'EADDRINUSE') console.error(`Порт ${PORT} занят — похоже, сервер уже запущен. Откройте http://localhost:${PORT}`);
  else console.error(e);
  process.exit(1);
});

server.listen(PORT, '127.0.0.1', () => {
  log(`Точки: http://localhost:${PORT}`);
  log(`Claude: ${CLAUDE_BIN ? `${cfg.claude.model} (${CLAUDE_BIN})` : 'CLI НЕ НАЙДЕН'}`);
  log(`Голос: ${EL ? `${cfg.tts.model}, ${cfg.tts.voiceName || cfg.tts.voiceId} (ключ: ${EL.source})` : 'ключ ElevenLabs не найден — без озвучки'}`);
  ensureWarm();
});

const shutdown = () => { warm?.kill(); activeJob?.abort(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
