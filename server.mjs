// «Точки» — локальный сервер прототипа.
// Вопрос → Claude (по подписке, через Claude Code CLI) → сценарий кадрами → ElevenLabs (голос + таймкоды) → браузер.
// Без зависимостей: только встроенные модули Node 20+.
import http from 'node:http';
import { spawn, execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { ObjectStream, SvgStream, parseLoose, salvageBeat, partialSay, partialQueries, partialNames, partialBeat } from './lib/stream.mjs';
import { ScriptNormalizer, cleanSay, plainSay, voiceSay, knownIcon, knownSolid } from './lib/normalize.mjs';
import { createLibrary, normKey } from './lib/library.mjs';
import { requestProblem } from './lib/guard.mjs';
import { validateScript, shares, elementText } from './lib/validate.mjs';
import { LAYOUTS as SLOT_LAYOUTS, layoutOf } from './public/layouts.js';
import { createAnswers } from './lib/answers.mjs';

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
const library = createLibrary(SCENES, (...a) => log(...a));
// Замеры (только время этапов и исправления, без текста вопросов) — в data/, она не попадает в репозиторий.
const DATA = path.join(ROOT, 'data');
// Готовые ответы (сценарий + голос) — тоже в data/: повторный вопрос в начале разговора показывается мгновенно.
const answers = createAnswers(path.join(DATA, 'answers'), (...a) => log(...a));
// версия — по самой инструкции prompt.md: библиотека сценок растёт сама и не должна делать сохранённые ответы чужими
const promptHash = () => { systemPrompt(); return crypto.createHash('sha1').update(promptCache).digest('hex').slice(0, 12); };
function writeMetric(obj) {
  try { fs.mkdirSync(DATA, { recursive: true }); fs.appendFileSync(path.join(DATA, 'metrics.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...obj }) + '\n'); } catch {}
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
  const names = library.names().slice(0, 60);
  if (!names.length) return promptCache;
  return promptCache + `

## Живые сценки
Готовая анимация из песка как объект слайда: {"id":"wf","t":"scene","name":"водопад","slot":"main","label":"Водопад"} — ставь её главным объектом, когда на слайде речь именно об этом предмете или движении. Доступные сценки (name — точно из списка): ${names.join(', ')}.
`;
}

/** Сценка на слайде задана именем — подставляем её части из библиотеки. Свой рисунок модели не подменяем. */
function inlineScene(el) {
  if (!el || typeof el !== 'object' || String(el.t || el.type).toLowerCase() !== 'scene') return el;
  if (Array.isArray(el.parts) || typeof el.svg === 'string' || !el.name) return el;
  const sc = library.find(el.name);
  return sc ? { ...el, ...(sc.svg ? { svg: sc.svg } : { parts: sc.parts }) } : el;
}

/** Инструкция модели — файлом: в аргументе запуска она упиралась бы в предел длины командной строки Windows. */
function promptFile(text) {
  const f = path.join(CLAUDE_CWD, 'system-' + crypto.createHash('sha1').update(text).digest('hex').slice(0, 12) + '.md');
  if (!fs.existsSync(f)) fs.writeFileSync(f, text);
  return f;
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
  env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';   // без автообновления, телеметрии и прочего фонового трафика
  env.CLAUDE_CODE_MAX_WEB_SEARCHES_PER_SESSION = '2';  // результаты поиска — входные токены и в лимите подписки: не больше двух запросов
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
    this.promptPath = promptFile(show ? showPrompt() : systemPrompt());
    args.push('--system-prompt-file', this.promptPath);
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
  send(text) { this.sendContent([{ type: 'text', text }]); }
  /** Сообщение из нескольких частей — например, кадр сценки (картинка) и текст. */
  sendContent(content) {
    this.child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
  }
  kill() {
    if (this.dead) return;
    try { this.child.stdin.end(); } catch {}
    // На Windows kill() гасит только сам процесс — его потомки остались бы сиротами; taskkill /T — всё дерево.
    if (process.platform === 'win32' && this.child.pid) execFile('taskkill', ['/PID', String(this.child.pid), '/T', '/F'], { windowsHide: true }, () => {});
    else try { this.child.kill(); } catch {}
  }
}

// Процессы CLI, оставшиеся от прошлого запуска сервера (его убили, не дав прибрать): узнаём по папке
// с промптами в командной строке и по тому, что их родителя больше нет. Чужие процессы claude не трогаем.
function reapOrphans() {
  if (process.platform !== 'win32') return;
  const ps = `$all = Get-CimInstance Win32_Process; $ids = @{}; $all | % { $ids[[int]$_.ProcessId] = 1 };
$all | ? { $_.Name -eq 'claude.exe' -and $_.CommandLine -like '*explain-dots-cwd*' -and -not $ids.ContainsKey([int]$_.ParentProcessId) } |
% { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $_.ProcessId }`;
  execFile('powershell', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true }, (err, out) => {
    const n = String(out || '').split(/\s+/).filter(Boolean).length;
    if (n) log(`Убрал процессов CLI от прошлого запуска: ${n}`);
  });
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
  setTimeout(ensureWarmBackup, 2500);                    // и запасной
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
// Запасная модель тоже держится запущенной: раньше её запуск с нуля съедал 1–2 с как раз тогда, когда она нужна.
let warmBackup = null;
function ensureWarmBackup() {
  if (!CLAUDE_BIN || !cfg.claude.fallbackModel) return;
  if (warmBackup && (warmBackup.dead || Date.now() - warmBackup.born > WARM_MAX_AGE)) { warmBackup.kill(); warmBackup = null; }
  if (!warmBackup) { const p = new ClaudeProc({ backup: true }); p.onExit = () => { if (warmBackup === p) warmBackup = null; }; warmBackup = p; }
}
function takeBackupProc() {
  if (warmBackup && warmBackup.promptPath !== promptFile(systemPrompt())) { warmBackup.kill(); warmBackup = null; }   // инструкция устарела
  ensureWarmBackup();
  const p = warmBackup;
  warmBackup = null;
  return p;
}
function takeProc() {
  // prompt.md поменяли, пока процесс ждал, — он знает старую инструкцию: заменяем (это стоит прогрева, зато ответ по новой)
  if (warm && !warm.dead && warm.promptPath !== promptFile(systemPrompt())) { log('инструкция изменилась — прогретый процесс заменён'); warm.kill(); warm = null; }
  const wasWarm = !!(warm && !warm.dead && Date.now() - warm.born > 400);
  if (warm && (warm.dead || Date.now() - warm.born > WARM_MAX_AGE)) { warm.kill(); warm = null; }
  if (!warm) { const p = new ClaudeProc(); p.onExit = () => { if (warm === p) warm = null; }; warm = p; }
  const p = warm;
  warm = null;
  // замену поднимает сам ответ — после первого кадра (см. handleAsk): запуск CLI не отнимает процессор в критические секунды
  return { proc: p, wasWarm };
}
setInterval(() => {
  const idle = Date.now() - lastActivity;
  if (idle > WARM_IDLE_STOP) {
    for (const p of [warm, warmShow, warmBackup]) p?.kill();
    warm = warmShow = warmBackup = null;
    return;
  }
  // обновление по возрасту — в фоне, пока никто не спрашивает: к вопросу процесс уже свежий
  if (!activeJob) {
    if (warm && Date.now() - warm.born > WARM_MAX_AGE - 90e3) { warm.kill(); warm = null; ensureWarm(); }
    if (warmBackup && Date.now() - warmBackup.born > WARM_MAX_AGE - 90e3) { warmBackup.kill(); warmBackup = null; ensureWarmBackup(); }
  }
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

async function synth(text, prevText, signal) {
  await ttsSlots.acquire();
  try {
    if (signal?.aborted) throw new Error('отменено');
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
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(20000)]) : AbortSignal.timeout(20000),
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

// Разбор потока модели (ObjectStream, SvgStream) и починка сценария (ScriptNormalizer) — в lib/.

// ───────────────────────── диалог ─────────────────────────

let history = [];      // [{ q, title, says: [] }]
let activeJob = null;

const FRESH = /(сегодня|сейчас|вчера|на этой неделе|в этом году|новост|последн|свеж|актуальн|текущ|курс |цен[аыу]|стоит сколько|сколько стоит|прогноз|погод|20(2[6-9]|3\d)|вышел|вышла|релиз|верси[яи] \d|news|latest|price|today)/i;
// Ответ с поиском — в две части: вводная (сразу, из того, что модель знает сама) и продолжение по найденному.
const STAGE_NOTE = {
  intro: '[Вводная часть. Пока ищутся свежие данные, расскажи один вводный слайд: 2–3 кадра — что это и почему важно, из того, что знаешь сам. Свежих фактов, дат, цен, версий и чисел, которые могли устареть, не называй. Строку next не пиши.]\n',
  cont: '[Продолжение. Зрителю уже показан вводный слайд общими словами. Строку плана не пиши. Начни сразу с найденного — новый слайд с layout: свежие факты, числа, даты из поиска, 3–4 кадра. Затем sources и next.]\n',
};
function buildPrompt(question, search, stage = null) {
  if (search === 'auto' && !FRESH.test(question)) search = 'off';
  const mode = { auto: 'авто', on: 'всегда', off: 'нет' }[search] || 'авто';
  let p = `[поиск: ${mode}]\n` + (STAGE_NOTE[stage] || '');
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

  // Тот же вопрос уже объясняли (в начале разговора, без поиска) — показываем сохранённый ответ мгновенно.
  // «Заново …» — человек просит новый.
  const fresh = answers.wantsFresh(question);
  const needSearch = search === 'on' || (search === 'auto' && FRESH.test(question));
  if (!history.length && !needSearch && !fresh) {
    const saved = answers.get(question, promptHash());
    if (saved) return replayAnswer(res, question, saved);
  }

  const t0 = Date.now();
  const T = () => Date.now() - t0;
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  res.flushHeaders?.();

  // Нужен поиск в сети — ответ в две части: пока зритель смотрит отсчёт 3-2-1 и вводный слайд (его пишет
  // прогретая модель без поиска), вторая модель ищет и пишет продолжение по найденному.
  const twoStage = (search === 'on' || (search === 'auto' && FRESH.test(question))) && cfg.claude.searchIntro !== false;
  const searchA = twoStage ? 'off' : search, stageA = twoStage ? 'intro' : null;
  const { proc, wasWarm } = takeProc();
  const job = { says: [], beats: [], audio: [], next: null, title: null, searched: false, firstText: 0, thinkMs: 0, done: false, aborted: false, id: t0.toString(36), marks: {} };
  const firstInDialog = !history.length;
  const mark = k => { if (job.marks[k] == null) job.marks[k] = T(); };
  const ttsAbort = new AbortController();
  const norm = new ScriptNormalizer();
  const preloaded = new Set();
  activeJob = job;
  let beatIndex = 0;
  let thinkFrom = 0;
  const tts = new Map(); // текст фразы → обещание озвучки (по тексту, а не по номеру: битая строка не сбивает очередь)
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
    for (const p of [...artProcs]) p.kill();
    if (B) { clearTimeout(B.timer); B.proc.onEvent = null; B.proc.onExit = null; B.proc.kill(); }
    if (activeJob === job) activeJob = null;
    if (job.aborted) ttsAbort.abort();                          // новый вопрос — недоговорённая озвучка не нужна
    remember();
    if (!res.writableEnded) res.end();
  };
  job.abort = () => { job.aborted = true; close(); };
  const fail = message => { log('ошибка:', message); emit({ type: 'error', message }); close(); };
  const timer = setTimeout(() => fail('Модель не ответила за 90 секунд'), 90e3);
  res.on('close', () => { if (!job.done) { job.aborted = true; close(); } });

  const startTts = say => {
    if (tts.has(say)) return tts.get(say);
    const prev = job.says.at(-1) || '';
    const promise = EL
      ? synth(voiceSay(say, cfg.tts.pause ?? 0.5), prev, ttsAbort.signal).then(r => (mark('tts0'), r)).catch(e => ({ error: String(e.message || e) }))
      : Promise.resolve({ error: 'Ключ ElevenLabs не найден — показываю без голоса' });
    tts.set(say, promise);
    return promise;
  };
  // Рисунки по описанию «что видно» (see): из библиотеки — сразу, иначе их рисует художник в фоне (не больше artMax на ответ).
  const arts = new Set(), artProcs = new Set();
  let artCount = 0;
  const requestArt = e => {
    if (!e || String(e.t ?? e.type ?? '').toLowerCase() !== 'scene' || typeof e.svg === 'string' || Array.isArray(e.parts)) return;
    const see = typeof e.see === 'string' ? cleanSay(e.see).slice(0, 160) : '';   // описание картины для художника
    const id = String(e.id);
    if (!see || arts.has(id)) return;
    arts.add(id);
    // готовый рисунок кладём и в сам кадр — сохранённый ответ потом покажется сразу с ним
    const keep = art => { for (const b of job.beats) for (const x of b.add || []) if (String(x.id) === id) Object.assign(x, art); };
    const known = library.find(see);
    if (known) { const art = known.svg ? { svg: known.svg } : { parts: known.parts }; keep(art); emit({ type: 'art', id, ...art }); return; }
    if (++artCount > (cfg.show?.artMax ?? 4)) { emit({ type: 'art', id, error: 'лимит рисунков на ответ' }); return; }
    const t = T();
    pending.push(drawArt(see, artProcs).then(svg => {
      if (svg) { library.save(see, { title: see, svg, art: true }); keep({ svg }); emit({ type: 'art', id, svg }); log(`художник: «${see.slice(0, 60)}» за ${T() - t}мс`); }
      else emit({ type: 'art', id, error: 'рисунок не получился' });
    }));
  };

  // Режиссёр: фраза должна показывать то, о чём говорит. Если ни одно её слово не совпадает с тем, на что смотрит
  // зритель («немой» кадр), — заказываем художнику рисунок по описанию see (или по самой фразе) и ставим его в кадр:
  // в свободную ячейку слайда, а нет места — новым слайдом. Работает для любой темы, без примеров в инструкции.
  const slideEls = new Map();
  const LINK_T = ['arrow', 'line', 'flow'];
  const direct = (o, i) => {
    const add = Array.isArray(o.add) ? o.add.filter(e => e && typeof e === 'object') : [];
    // один слайд — одна фраза: фраза со своими элементами всегда начинает новый слайд
    if (i > 0 && add.length && !(typeof o.layout === 'string' && layoutOf(o.layout) !== norm.layout)) o.clear = true;
    if (add.length) { slideEls.clear(); for (const e of add) if (e.id != null) slideEls.set(String(e.id), e); }
    if (i === 0 || artCount >= (cfg.show?.artMax ?? 4) || cfg.show?.director === false) return;
    const say = plainSay(cleanSay(o.say || ''));
    const objs = [...slideEls.values()].filter(e => !LINK_T.includes(String(e.t ?? e.type).toLowerCase()));
    if (objs.length && shares(say, objs.map(elementText).join(' '))) return;
    // see, описывающий сам слайд («карточка в свете»), художнику не годится — тогда рисуем по фразе
    const ui = /карточк|столбик|в свете|слайд|подпис|стрелк|ячейк|график|таблиц/i;
    const id = '_v' + i, see = cleanSay(typeof o.see === 'string' && o.see.trim() && !ui.test(o.see) ? o.see : say).slice(0, 160);
    const art = { id, t: 'scene', see };
    if (!add.length) { o.add = [{ ...art, slot: 'main' }]; o.layout = 'focus'; o.clear = true; }      // фраза без своего слайда — рисунок и есть слайд
    else {
      const lay = SLOT_LAYOUTS[layoutOf(o.layout || '') || norm.layout || 'focus'] || SLOT_LAYOUTS.focus;
      const used = new Set(add.map(e => String(e.slot ?? '').toLowerCase()));
      const free = Object.keys(lay).filter(k => !used.has(k) && !/^[dn]d$/.test(k));
      if (free.length) o.add = [...add, { ...art, slot: free[0] }];
      else { o.add = [{ ...art, slot: 'main' }, ...add.filter(e => String(e.t ?? e.type).toLowerCase() === 'card').slice(0, 1).map(e => ({ ...e, slot: '1' }))]; o.layout = 'focus'; }
    }
    slideEls.set(id, art);
    norm.fixes.push({ i, msg: 'фраза о том, чего нет на слайде, → рисунок по see' });
  };

  // Готовый кадр: починка, отправка на страницу, озвучка. partial — первый кадр, у которого пришла только часть элементов.
  const acceptBeat = (o, salvaged = false, partial = false) => {
    direct(o, beatIndex);                                         // первый кадр (и частями) — только запоминаем элементы
    const b = norm.beat({ ...o, add: Array.isArray(o.add) ? o.add.map(inlineScene) : [] }, { partial });
    if (!b) return;
    if (salvaged) norm.fixes.push({ i: norm.n - 1, msg: 'кадр спасён из битой строки' });
    const i = beatIndex++;
    mark('beat0');
    job.onFirstBeat?.(); job.onFirstBeat = null;
    job.says[i] = plainSay(b.say);
    job.beats.push(b);
    emit({ type: 'beat', i, ...b, say: plainSay(b.say) });
    for (const e of b.add) requestArt(e);
    pending.push(startTts(b.say).then(r => {
      job.audio[i] = r.error ? null : { b64: r.b64, words: r.words, dur: r.dur };
      if (r.error) emit({ type: 'audio', i, error: r.error });
      else emit({ type: 'audio', i, b64: r.b64, words: r.words, dur: r.dur });
    }));
  };

  // Первый слайд — по мере прихода: кадр уходит на страницу, как только есть фраза и первый объект,
  // остальные элементы досылаются по одному (событие add). Стрелка ждёт, пока придут оба её конца.
  const isLinkEl = e => ['arrow', 'line', 'flow'].includes(String(e?.t ?? e?.type ?? '').toLowerCase());
  const linkEnds = e => [e.from, e.to].map(v => (typeof v === 'string' || typeof v === 'number' ? String(v).split('.')[0] : null)).filter(Boolean);
  const early = { on: false, done: false, sent: 0, held: [] };
  const sendLate = (list, final = false) => {
    const out = [];
    for (const e of norm.late(list.map(inlineScene), 0)) (isLinkEl(e) ? early.held : out).push(e);
    early.held = early.held.filter(l => (final || linkEnds(l).every(id => norm.has(id) || out.some(o => String(o.id) === id))) ? (out.push(l), false) : true);
    if (!out.length) return;
    job.beats[0]?.add.push(...out);
    for (const e of out) slideEls.set(String(e.id), e);
    emit({ type: 'add', i: 0, add: out });
    for (const e of out) requestArt(e);
  };
  const earlyPartial = buf => {
    const p = partialBeat(buf);
    if (!early.on) {
      const objs = p.elements.filter(e => !isLinkEl(e));
      if (!p.fields.say || !cleanSay(p.fields.say) || !objs.length) return;
      const ids = new Set(objs.map(e => String(e.id)));
      const ready = p.elements.filter(e => !isLinkEl(e) || linkEnds(e).every(id => ids.has(id)));
      early.held = p.elements.filter(e => !ready.includes(e));
      early.on = true; early.sent = p.elements.length;
      mark('early');
      acceptBeat({ ...p.fields, add: ready }, false, true);
      early.held = norm.late(early.held.map(inlineScene), 0);
    } else if (p.elements.length > early.sent) {
      const fresh = p.elements.slice(early.sent);
      early.sent = p.elements.length;
      sendLate(fresh);
    }
  };
  const earlyFinish = o => {
    early.done = true;
    sendLate(Array.isArray(o?.add) ? o.add.slice(early.sent) : [], true);
  };

  const parser = new ObjectStream({
    // Озвучку кадра запускаем, как только дописана реплика, — не дожидаясь элементов слайда.
    // И силуэты предметов начинаем грузить, как только модель назвала их словом.
    onPartial(buf) {
      if (beatIndex === 0 || (early.on && !early.done)) earlyPartial(buf);
      const say = partialSay(buf);
      if (say && cleanSay(say)) { mark('say0'); startTts(cleanSay(say)); }
      for (const q of partialQueries(buf)) if (!preloaded.has(q)) { preloaded.add(q); emit({ type: 'preload', q }); }
      for (const raw of partialNames(buf)) {
        const q = raw.toLowerCase().replace(/[-_]+/g, ' ').trim();
        if (q && !knownIcon(q) && !knownSolid(q) && !preloaded.has(q)) { preloaded.add(q); emit({ type: 'preload', q }); }
      }
    },
    onObject(raw) {
      const o = parseLoose(raw);
      if (early.on && !early.done) return earlyFinish(o || salvageBeat(raw));    // дописался первый кадр — досылаем остаток
      if (!o) { const s = salvageBeat(raw); if (s) acceptBeat(s, true); else log('строка от модели не разобрана:', raw.slice(0, 120)); return; }
      handleObj(o);
    },
    // недописанная строка (модель забыла кавычку или ответ оборвался) — спасаем, что можно
    onBroken(raw) {
      if (early.on && !early.done) return earlyFinish(salvageBeat(raw));
      const s = salvageBeat(raw); if (s) acceptBeat(s, true);
    },
  });

  // Строка ответа: кадр, план, источники, продолжения.
  function handleObj(o) {
    {
      if (typeof o.say === 'string' && cleanSay(o.say)) {
        if (o._cont && !o.layout && !o.clear) o.clear = true;     // продолжение с поиском начинается с нового слайда
        acceptBeat(o);
      }
      else if (Array.isArray(o.next)) {
        // последняя строка — что спросить дальше: кнопки под ответом
        const items = o.next.filter(s => typeof s === 'string').map(s => cleanSay(s).slice(0, 80)).filter(Boolean).slice(0, 3);
        if (items.length) { job.next = items; emit({ type: 'next', items }); }
      }
      else if (typeof o.title === 'string' && o.title.trim()) {
        if (job.title) return;                                     // план продолжения — второй раз не нужен
        mark('meta');
        job.title = o.title.trim().slice(0, 60);
        emit({ type: 'meta', title: job.title });
      } else if (Array.isArray(o.sources)) {
        const items = o.sources
          .filter(s => s && typeof s.url === 'string' && /^https?:\/\//i.test(s.url))
          .slice(0, 5)
          .map(s => ({ title: String(s.title || s.url).slice(0, 120), url: s.url }));
        if (items.length) emit({ type: 'sources', items });
      }
    }
  }

  // Вторая часть ответа с поиском: свой процесс модели с WebSearch. Её строки копятся, пока не договорена
  // вводная часть, и идут следом. Озвучку готовим заранее — к своей очереди фраза уже со звуком.
  const B = twoStage ? { proc: new ClaudeProc(), queue: [], done: false, aDone: false, ev: null, timer: null } : null;
  if (B) {
    const takeB = o => {
      if (!o || job.done) return;
      o._cont = !B.started; if (typeof o.say === 'string' && cleanSay(o.say)) { B.started = true; startTts(cleanSay(o.say)); }
      if (B.aDone) handleObj(o); else B.queue.push(o);
    };
    const parserB = new ObjectStream({ onObject: raw => takeB(parseLoose(raw) || salvageBeat(raw)), onBroken: raw => takeB(salvageBeat(raw)) });
    const doneB = ev => {
      if (B.done) return;
      B.done = true; B.ev = ev; clearTimeout(B.timer); parserB.end();
      log(`продолжение с поиском: ${ev ? 'готово' : 'не пришло'} за ${T()}мс`);
      if (B.aDone) finish(B.evA);
    };
    B.proc.onEvent = ev => {
      if (job.done) return;
      if (ev.type === 'stream_event') {
        const e = ev.event;
        if (e.type === 'content_block_start' && e.content_block?.type === 'tool_use') { job.searched = true; emit({ type: 'status', stage: 'searching' }); }
        else if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta') parserB.feed(e.delta.text);
      } else if (ev.type === 'assistant') {
        for (const b of ev.message?.content || []) if (b.type === 'tool_use' && b.input?.query) emit({ type: 'status', stage: 'searching', query: String(b.input.query).slice(0, 120) });
      } else if (ev.type === 'result') doneB(ev);
    };
    B.proc.onExit = () => doneB(null);
    B.timer = setTimeout(() => { B.proc.kill(); doneB(null); }, 45e3);      // поиск завис — договариваем то, что есть
    B.proc.send(buildPrompt(question, 'on', 'cont'));
  }

  const finish = async ev => {
    if (job.finishing || job.done) return;
    if (B && !B.aDone) {                                           // вводная часть договорена — теперь очередь продолжения
      B.aDone = true; B.evA = ev; parser.end();
      for (const o of B.queue.splice(0)) handleObj(o);
      if (!B.done) return;
    }
    job.finishing = true;
    parser.end();
    const bad = ev.is_error || (ev.subtype && ev.subtype !== 'success');
    if (beatIndex === 0) {
      const raw = String(ev.result || '').trim();
      let hint = raw ? raw.slice(0, 240) : 'пустой ответ';
      if (/login|api key|authenticat|credential/i.test(raw)) hint += ' — откройте терминал, запустите `claude` и выполните /login';
      return fail(bad ? `Claude: ${hint}` : `Модель ответила не сценарием: ${hint}`);
    }
    await Promise.allSettled(pending);
    const u = { ...(ev?.usage || {}) };                            // расход — обеих частей ответа
    for (const [k, v] of Object.entries(B?.ev?.usage || {})) if (typeof v === 'number') u[k] = (u[k] || 0) + v;
    mark('done');
    const check = validateScript(job.beats);
    const timing = { ...job.marks, firstText: job.firstText };
    emit({
      type: 'done', id: job.id, beats: beatIndex, searched: job.searched, firstText: job.firstText, thinkMs: job.thinkMs, warm: wasWarm,
      backup: !!winner?.backup, hedge: job.hedge || null, timing, fixes: norm.fixes.length, issues: check.issues.map(x => x.kind),
      tokens: { in: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0), out: u.output_tokens || 0 },
      usage: { input: u.input_tokens || 0, cacheCreate: u.cache_creation_input_tokens || 0, cacheRead: u.cache_read_input_tokens || 0, out: u.output_tokens || 0 },
    });
    writeMetric({ kind: 'ask', id: job.id, model: winner?.backup ? cfg.claude.fallbackModel : cfg.claude.model, backup: !!winner?.backup, searched: job.searched, warm: wasWarm,
      timing, thinkMs: job.thinkMs, beats: check.beats, slides: check.slides, words: check.words, types: check.types,
      fixes: norm.fixes.map(f => f.msg.replace(/«[^»]*»/g, '«…»')), issues: check.issues.map(x => x.kind), qLen: question.length,
      tokens: { cacheRead: u.cache_read_input_tokens || 0, cacheCreate: u.cache_creation_input_tokens || 0, out: u.output_tokens || 0 } });
    // законченный ответ в начале разговора, без поиска и со звуком — в сохранённые: повторный вопрос покажется мгновенно
    if (firstInDialog && !B && !job.searched && !job.aborted && beatIndex >= 4 && job.audio.filter(Boolean).length >= beatIndex - 1) {
      answers.put(question, promptHash(), { title: job.title, beats: job.beats, audio: job.audio, next: job.next });
    }
    if (norm.fixes.length) log(`исправлено в сценарии: ${norm.fixes.map(f => `#${f.i + 1} ${f.msg}`).join('; ')}`);
    log(`готово: «${question.slice(0, 50)}» кадров=${beatIndex} первый текст=${job.firstText}мс всего=${T()}мс размышления=${job.thinkMs}мс поиск=${job.searched} прогрет=${wasWarm} запасная=${!!winner?.backup}`);
    close();
  };

  // Подстраховка: основная модель изредка уходит в размышления на 5–10 секунд, и отключить это нельзя.
  // Если она задумалась дольше hedgeAfterMs — параллельно спрашиваем запасную; показываем того, кто начал писать первым.
  const startBackup = why => {
    if (job.done || winner || [...procs].some(p => p.backup)) return;
    const b = takeBackupProc() || new ClaudeProc({ backup: true });
    job.hedge = why;
    procs.add(b);
    wire(b);
    b.send(buildPrompt(question, 'off', stageA));
    log(`подстраховка на ${T()}мс (${why}): запущена запасная (${cfg.claude.fallbackModel})`);
    setTimeout(ensureWarmBackup, 3000);
  };
  const armBackup = () => {
    if (hedgeTimer || !cfg.claude.fallbackModel || searchA === 'on') return;
    hedgeTimer = setTimeout(() => { if (thinkFrom) startBackup('думает'); }, cfg.claude.hedgeAfterMs ?? 700);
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

  emit({ type: 'start', id: job.id, warm: wasWarm });
  if (B) emit({ type: 'countdown', n: 3 });                       // страница: песочный отсчёт, пока ищем
  if (proc.dead) return fail(`Claude CLI не запустился. ${proc.stderr.trim().slice(-300)}`);
  wire(proc);
  if (process.env.EXPLAIN_FORCE_BACKUP) { drop(proc); startBackup('отладка'); }   // отладка: отвечать только запасной моделью
  else {
    proc.send(buildPrompt(question, searchA, stageA)); mark('sent');
    // основная модель молчит дольше обычного (её первый текст — ≈0,75 с) — не ждём, подключаем запасную
    const deadline = cfg.claude.hedgeTextMs ?? 1300;
    if (cfg.claude.fallbackModel && searchA !== 'on' && deadline > 0) setTimeout(() => { if (!job.firstText && !job.done) startBackup('молчит'); }, deadline);
  }
  // свежий прогретый процесс для следующего вопроса — после первого кадра или через 3 с, что раньше
  let refilled = false;
  const refill = () => { if (!refilled) { refilled = true; ensureWarm(); } };
  job.onFirstBeat = refill;
  setTimeout(refill, 3000);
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

// Потоковый разбор SVG (SvgStream) — в lib/stream.mjs.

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
        library.save(subject, { title, svg, refined: true });
        log(`сценка доработана в фоне: «${subject}» поиск=${searched} за ${Date.now() - t0}мс`);
      }
      stop();
    }
  };
  p.onExit = () => stop();
  p.send(`Покажи: ${subject}\n[Доработка. У тебя есть WebSearch: сначала сделай ровно один запрос — «${query || subject}», — и нарисуй по найденному точнее: устройство, пропорции, как движутся части. data-unsure не ставь.]`);
}

// Художник: рисунок для фразы объяснения по описанию «что видно» (see). Работает в фоне, пока звучат первые кадры:
// первый — прогретым процессом сценок, остальные — новыми. Возвращает SVG или null.
function drawArt(see, procs) {
  return new Promise(resolve => {
    const p = warmShow && !warmShow.dead ? takeShowProc() : new ClaudeProc({ show: true });
    procs.add(p);
    let text = '', done = false;
    const end = svg => { if (done) return; done = true; clearTimeout(timer); procs.delete(p); p.onEvent = null; p.onExit = null; p.kill(); resolve(svg); };
    const timer = setTimeout(() => end(null), 30e3);
    p.onEvent = ev => {
      if (ev.type === 'stream_event' && ev.event.type === 'content_block_delta' && ev.event.delta?.type === 'text_delta') text += ev.event.delta.text;
      else if (ev.type === 'result') { const a = text.indexOf('<svg'), b = text.lastIndexOf('</svg>'); end(a >= 0 && b > a ? text.slice(a, b + 6) : null); }
    };
    p.onExit = () => end(null);
    p.send(`Покажи: ${see}\n[Это рисунок для слайда объяснения: диктор как раз говорит об этом. Главное — сразу узнаваемо и понятно; движение — только то, что объясняет (дрожит, течёт, расходятся волны). Без подписей и текста. До 1000 символов. data-unsure не ставь.]`);
  });
}

/** Сохранённый ответ: все кадры и голос сразу — проигрыватель покажет их в своём темпе. */
function replayAnswer(res, question, saved) {
  res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' });
  const t0 = Date.now(), id = t0.toString(36), n = saved.beats.length;
  const emit = o => { if (!res.writableEnded) res.write(JSON.stringify({ ...o, t: Date.now() - t0 }) + '\n'); };
  emit({ type: 'start', id, warm: true, saved: true });
  if (saved.title) emit({ type: 'meta', title: saved.title });
  saved.beats.forEach((b, i) => {
    emit({ type: 'beat', i, ...b, say: plainSay(b.say) });
    const a = saved.audio?.[i];
    emit(a ? { type: 'audio', i, b64: a.b64, words: a.words, dur: a.dur } : { type: 'audio', i, error: 'голос не сохранился — субтитры' });
  });
  if (saved.next?.length) emit({ type: 'next', items: saved.next });
  emit({ type: 'done', id, beats: n, saved: true, searched: false, timing: { done: Date.now() - t0 } });
  history.push({ q: question, title: saved.title || question.slice(0, 40), says: saved.beats.map(b => plainSay(b.say)) });
  if (history.length > 12) history = history.slice(-12);
  writeMetric({ kind: 'ask', id, saved: true, beats: n, qLen: question.length });
  log(`ответ из сохранённых: «${question.slice(0, 50)}» кадров=${n} за ${Date.now() - t0}мс`);
  res.end();
}

// Проверка глазами: кадр новой сценки (снимок со страницы) смотрит модель и, если что-то не так, присылает исправленный
// рисунок — следующий показ уже лучше. По одной за раз; отмеченные «хорошо» и уже проверенные не трогаем.
let reviewing = false;
function reviewScene(subject, imageB64) {
  if (reviewing || !CLAUDE_BIN || cfg.show?.review === false) return 'выключено или занято';
  const sc = library.find(subject);
  if (!sc || !sc.auto || sc.good || sc.reviewed || typeof sc.svg !== 'string') return 'нечего проверять';
  reviewing = true;
  const t0 = Date.now(), p = new ClaudeProc({ show: true });
  let text = '';
  const stop = () => { reviewing = false; p.onEvent = null; p.onExit = null; p.kill(); clearTimeout(timer); };
  const timer = setTimeout(stop, 90e3);
  p.onEvent = ev => {
    if (ev.type === 'stream_event' && ev.event.type === 'content_block_delta' && ev.event.delta?.type === 'text_delta') text += ev.event.delta.text;
    else if (ev.type === 'result') {
      const a = text.indexOf('<svg'), b = text.lastIndexOf('</svg>');
      if (ev.is_error || (ev.subtype && ev.subtype !== 'success')) log(`проверка глазами не удалась: «${subject}» ${String(ev.result || '').slice(0, 160)}`);
      else if (a >= 0 && b > a) { library.save(subject, { title: sc.title, keys: sc.keys, svg: text.slice(a, b + 6), refined: true, reviewed: true }); log(`сценка исправлена после проверки глазами: «${subject}» за ${Date.now() - t0}мс`); }
      else { library.mark(subject, { reviewed: true }); log(`сценка проверена глазами — без замечаний: «${subject}»`); }
      stop();
    }
  };
  p.onExit = () => stop();
  p.sendContent([
    { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: imageB64 } },
    { type: 'text', text: `Это кадр твоей сценки «${subject}», собранной из песка по этому SVG:\n${sc.svg}\n\n[Проверка глазами. Узнаётся ли предмет с первого взгляда? Верны ли пропорции и расположение частей, не слиплись ли они, не обрезано ли что-то краем? Если всё хорошо — ответь одним словом OK. Если нет — пришли исправленный SVG целиком, по тем же правилам, без пояснений.]` },
  ]);
  return 'проверка запущена';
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
  const known = fresh ? null : library.find(subject);
  if (known) {
    emit({ type: 'meta', title: known.title || subject });
    emit({ type: 'scene', spec: { title: known.title || subject, ...(known.svg ? { svg: known.svg } : { parts: known.parts }) }, source: known.auto ? 'library-auto' : 'library' });
    emit({ type: 'done', show: true, searched: false, source: 'library', subject, good: !!known.good });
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
        library.save(subject, { ...spec, title });
        emit({ type: 'meta', title });
        emit({ type: 'scene', spec: { title, parts: spec.parts }, source: 'model' });
      } else {
        const a = text.indexOf('<svg'), b = text.lastIndexOf('</svg>');
        const svg = a >= 0 ? (b > a ? text.slice(a, b + 6) : text.slice(a) + '</svg>') : '';
        const title = (/data-title=['"]([^'"]+)/.exec(rootTag) || [])[1] || subject;
        if (svg) library.save(subject, { title, svg }, svgs.done);
        const unsure = /data-unsure=['"]true/.test(rootTag), query = (/data-query=['"]([^'"]+)/.exec(rootTag) || [])[1];
        if (unsure) setTimeout(() => refineScene(subject, query), 300);
      }
      emit({ type: 'done', show: true, source: 'model', subject });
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

function readBody(req, max = 1e5) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.setEncoding('utf8');
    req.on('data', d => { s += d; if (s.length > max) { reject(new Error('слишком большой запрос')); req.destroy(); } });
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
    // страницу нельзя встроить в чужой сайт (кликджекинг)
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store',
      'Content-Security-Policy': "frame-ancestors 'none'", 'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const problem = requestProblem(req, PORT, { post: req.method !== 'GET' && req.method !== 'HEAD' });
  if (problem) { log(`отклонён запрос ${req.method} ${url.pathname}: ${problem}`); return sendJson(res, 403, { error: problem }); }
  try {
    if (req.method === 'GET' && url.pathname === '/api/state') {
      // GET без побочных действий: чужая страница может дёрнуть его картинкой. Прогрев — только защищённым POST /api/warm.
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
    // оценка сценки человеком: «хорошо» закрепляет, «перерисуй» удаляет собранное моделью
    if (req.method === 'POST' && url.pathname === '/api/scene-rate') {
      const b = await readBody(req);
      const ok = typeof b.subject === 'string' && library.rate(b.subject.slice(0, 120), !!b.good);
      return sendJson(res, 200, { ok });
    }
    // кадр новой сценки для проверки глазами (снимок до ~1,5 МБ)
    if (req.method === 'POST' && url.pathname === '/api/scene-review') {
      const b = await readBody(req, 2e6);
      const img = typeof b.image === 'string' && /^[A-Za-z0-9+/=]+$/.test(b.image) ? b.image : null;
      return sendJson(res, 200, { status: img && typeof b.subject === 'string' ? reviewScene(b.subject.slice(0, 120), img) : 'нет кадра' });
    }
    if (req.method === 'POST' && url.pathname === '/api/metrics') {
      // замеры со страницы: когда началось движение и зазвучал голос, сколько ждали силуэты и т. п. — только числа
      const b = await readBody(req);
      const pick = {};
      for (const [k, v] of Object.entries(b || {})) if (/^[a-z][a-zA-Z0-9]{0,30}$/.test(k) && (typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && v.length < 40))) pick[k] = v;
      writeMetric({ kind: 'client', ...pick });
      res.writeHead(204).end();
      return;
    }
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
  reapOrphans();
  ensureWarm();
});

const shutdown = () => { for (const p of [warm, warmShow, warmBackup]) p?.kill(); activeJob?.abort(); setTimeout(() => process.exit(0), 300); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
