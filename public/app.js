// Интерфейс и проигрыватель: вопрос → поток кадров с сервера → точки, надписи, голос, субтитры.
import { DotEngine } from './engine.js';
import { Scene } from './shapes.js';
import { ICONS } from './icons.js';
import { preloadForm, isLoading } from './forms.js';
import { loadIconByWord, iconLoading } from './packs.js';

// Формы предметов догружаются, пока звучит предыдущий кадр; перед показом ждём их не дольше 0,6 с.
const beatPics = b => (b.add || []).filter(e => e && String(e.t || e.type).toLowerCase() === 'pic');
const emojiOf = e => e.emoji ?? e.name ?? e.icon;
// рисунки, которые модель нарисовала сама (SVG на слайде), — растр заранее, пока звучит предыдущий кадр
const beatDrawings = b => (b.add || []).filter(e => e && String(e.t || e.type).toLowerCase() === 'scene' && typeof e.svg === 'string');
const preloadBeat = b => Promise.all([...beatPics(b).map(e => (e.q ? loadIconByWord(e.q) : preloadForm(emojiOf(e)))), ...beatDrawings(b).map(e => scene.preloadScene(e))]);
// рисунок по описанию «что видно» ещё рисует художник
const isScene = e => e && String(e.t || e.type).toLowerCase() === 'scene';
const artPending = b => (b.add || []).some(e => isScene(e) && e.see && typeof e.svg !== 'string' && !Array.isArray(e.parts) && !e._artFail);
const formsPending = b => beatPics(b).some(e => (e.q ? iconLoading(e.q) : isLoading(emojiOf(e)))) || beatDrawings(b).some(e => !scene.sceneReady(e));

const $ = id => document.getElementById(id);
const post = (url, body = {}, opts = {}) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), ...opts });
const stageEl = $('stage'), statusEl = $('status'), subsEl = $('subs'), railEl = $('rail'), labelsEl = $('labels');
const crumbsEl = $('crumbs'), timingEl = $('timing'), sourcesEl = $('sources');
const form = $('askForm'), input = $('q');
const btnNew = $('btnNew'), btnSearch = $('btnSearch'), btnReplay = $('btnReplay'), btnMute = $('btnMute'), btnTheme = $('btnTheme');
const btnPause = $('btnPause'), btnBoard = $('btnBoard'), btnRate = $('btnRate'), btnSubs = $('btnSubs'), boardEl = $('board');

const store = {
  get(k, d) { try { return localStorage.getItem('dots.' + k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('dots.' + k, v); } catch {} },
};

// Тема: светлая или тёмная. Песок остаётся песком, меняется его тон и небо.
let theme = store.get('theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
document.documentElement.dataset.theme = theme;

let engine, scene;
try {
  engine = new DotEngine($('gl'), { theme });
  scene = new Scene(engine, labelsEl);
} catch (e) {
  showStatus(String(e.message || e), { error: true });
  throw e;
}

// «Меньше движения» в настройках системы — камера по умолчанию неподвижна, без покачиваний, слайды сменяются растворением.
// Настройку можно поменять, не перезагружая страницу: следим за ней.
const motionMq = matchMedia('(prefers-reduced-motion: reduce)');
let reduceMotion = motionMq.matches;
motionMq.addEventListener?.('change', e => {
  reduceMotion = e.matches;
  if (store.get('cam', null) == null) S.cam = reduceMotion ? 'light' : 'soft';   // камеру, выбранную вручную, не трогаем
  renderCam();
});
const S = {
  rate: +store.get('rate', '1') || 1,              // темп речи: 0.85 / 1 / 1.25
  subs: store.get('subs', '1') === '1',            // субтитры под сценой
  cam: store.get('cam', reduceMotion ? 'light' : 'soft'),
  search: store.get('search', 'auto'),
  muted: store.get('muted', '0') === '1',
  crumbs: [],
  ctrl: null,        // AbortController текущего запроса
  askedAt: 0,
  firstFrame: 0,
  marks: {},         // замеры текущего ответа: move, voice, formsWait… (мс от вопроса)
  jobId: null,
};
const markOnce = k => { if (S.marks[k] == null && S.askedAt) S.marks[k] = Math.round(performance.now() - S.askedAt); };
function sendMetrics(extra = {}) {
  if (!S.jobId || S.marks.sent) return;
  S.marks.sent = true;
  const { sent, ...m } = S.marks;
  post('/api/metrics', { id: S.jobId, ...m, ...extra }).catch(() => {});
}

// ───────── мелкие части интерфейса ─────────

function showStatus(text, { error = false, query = '', dots = false } = {}) {
  statusEl.className = 'status show' + (error ? ' error' : '');
  statusEl.textContent = '';
  const main = document.createElement('span');
  main.textContent = text;
  if (dots) main.className = 'dots';
  statusEl.append(main);
  if (query) { const q = document.createElement('span'); q.className = 'q'; q.textContent = '«' + query + '»'; statusEl.append(q); }
}
function hideStatus() { statusEl.classList.remove('show'); }

function renderCrumbs() {
  crumbsEl.textContent = '';
  for (const c of S.crumbs.slice(-4)) { const s = document.createElement('span'); s.textContent = c; crumbsEl.append(s); }
  btnNew.hidden = S.crumbs.length === 0;
}

// Камера закреплена в центре (режим «свет»): внимание ведут свет и появление, кадр не ездит.
function renderCam() { scene.setCamMode('light'); engine.still = reduceMotion; }
const SEARCH_LABEL = { auto: 'Поиск: авто', on: 'Поиск: всегда', off: 'Поиск: выкл' };
function renderSearch() {
  btnSearch.textContent = SEARCH_LABEL[S.search];
  btnSearch.classList.toggle('on', S.search === 'on');
}
function renderMute() {
  btnMute.classList.toggle('muted', S.muted);
  btnMute.title = S.muted ? 'Звук выключен' : 'Звук включён';
}

const sec = ms => (ms / 1000).toFixed(1).replace('.', ',') + ' с';
function renderTiming(extra = '') {
  timingEl.textContent = '';
  if (!S.firstFrame) return;
  timingEl.append('первый кадр ');
  const b = document.createElement('b'); b.textContent = sec(S.firstFrame);
  timingEl.append(b, '   ', extra);
}

// Пауза: кнопка и пробел.
function renderPause(p) { btnPause.classList.toggle('paused', p.holds.has('user')); btnPause.title = p.holds.has('user') ? 'Продолжить (пробел)' : 'Пауза (пробел)'; }
function togglePause() {
  if (player.finished || (!player.active && player.cur < 0)) return;
  if (player.holds.has('user')) player.resume('user'); else player.pause('user');
  renderPause(player);
}
function renderRate() { btnRate.textContent = (S.rate === 1 ? '1' : String(S.rate).replace('.', ',')) + '×'; if (player.active?.el) player.active.el.playbackRate = S.rate; }
function renderSubs() { btnSubs.classList.toggle('off', !S.subs); subsEl.classList.toggle('off', !S.subs); btnSubs.title = S.subs ? 'Субтитры: показаны' : 'Субтитры: скрыты'; }

// Конспект: слайды ответа и тезисы шагов (h). Клик по тезису — показ с этого шага.
function renderBoard(beats) {
  boardEl.textContent = '';
  if (!beats?.length) return;
  const head = document.createElement('h3'), close = document.createElement('button');
  head.textContent = 'Конспект'; close.type = 'button'; close.textContent = '✕'; close.title = 'Скрыть';
  close.addEventListener('click', () => { boardEl.hidden = true; store.set('board', '0'); });   // закрыл — больше сам не открываем
  head.append(close); boardEl.append(head);
  let sec = null, ol = null, k = 0;
  beats.forEach((b, i) => {
    const fresh = i === 0 || b.clear || (b.layout && b.layout !== beats[i - 1]?.layout);
    if (fresh || !sec) {
      sec = document.createElement('section'); ol = document.createElement('ol');
      const t = document.createElement('b'); t.textContent = 'Слайд ' + (++k);
      sec.append(t, ol); boardEl.append(sec);
    }
    const li = document.createElement('li');
    li.textContent = b.h || b.say.split(/\s+/).slice(0, 5).join(' ') + '…';
    li.title = b.say;
    li.addEventListener('click', () => player.seek(i));
    ol.append(li);
  });
}

// Сценка «покажи»: «Хорошо» — закрепить в библиотеке; «Перерисуй» — удалить и нарисовать заново.
function renderSceneRate(subject, good) {
  nextEl.textContent = '';
  if (good) { nextEl.hidden = true; return; }
  const add = (label, fn, title) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'chip'; b.textContent = label; b.title = title; b.addEventListener('click', fn); nextEl.append(b); };
  add('Хорошо', async () => { nextEl.hidden = true; try { await post('/api/scene-rate', { subject, good: true }); } catch {} }, 'Оставить эту сценку в библиотеке как есть');
  add('Перерисуй', async () => { nextEl.hidden = true; try { await post('/api/scene-rate', { subject, good: false }); } catch {} ask('перерисуй ' + subject); }, 'Удалить из библиотеки и нарисовать заново');
  nextEl.hidden = false;
}

// Снимок кадра сценки (уменьшенный) — модели на проверку глазами.
async function reviewScene(subject) {
  try {
    engine._draw();
    const c = document.createElement('canvas');
    c.width = 800; c.height = Math.round(800 * engine.canvas.height / engine.canvas.width);
    c.getContext('2d').drawImage(engine.canvas, 0, 0, c.width, c.height);
    const image = c.toDataURL('image/jpeg', 0.78).split(',')[1];
    await post('/api/scene-review', { subject, image });
  } catch {}
}

// Под ответом — что дальше: три постоянных хода и вопросы, которые модель предложила последней строкой.
const nextEl = $('next');
const NEXT_FIXED = [
  ['Проще', 'Объясни то же самое проще — через бытовой пример'],
  ['Глубже', 'Глубже: что происходит внутри, на уровень подробнее'],
  ['Пример', 'Покажи это на конкретном примере с числами'],
];
function renderNext(items) {
  nextEl.textContent = '';
  nextEl.hidden = items === null;
  if (items === null) return;
  const add = (label, q, extra) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip' + (extra ? ' q' : ''); b.textContent = label; b.title = q;
    b.addEventListener('click', () => { renderNext(null); ask(q); });
    nextEl.append(b);
  };
  for (const [label, q] of NEXT_FIXED) add(label, q);
  for (const q of items || []) add(q, q, true);
  nextEl.hidden = false;
}

function renderSources(items) {
  sourcesEl.textContent = '';
  if (!items?.length) return;
  sourcesEl.append('источники: ');
  for (const it of items) {
    const a = document.createElement('a');
    a.href = it.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
    let host = it.url; try { host = new URL(it.url).hostname.replace(/^www\./, ''); } catch {}
    a.textContent = host; a.title = it.title;
    sourcesEl.append(a);
  }
}

// ───────── проигрыватель ─────────

class Player {
  constructor() { this.gen = 0; this.holds = new Set(); this.reset(); }

  /** Отложенное действие проигрывателя — одно на всех; его можно поставить на паузу и продолжить. */
  later(fn, ms) {
    clearTimeout(this.timer);
    this.timerFn = fn; this.timerDue = performance.now() + ms;
    this.timer = setTimeout(() => { this.timerFn = null; fn(); }, ms);
  }

  /** Пауза: голос и таймеры замирают (reason — кто попросил: скрытая вкладка, кнопка). */
  pause(reason = 'user') {
    const was = this.holds.size > 0;
    this.holds.add(reason);
    if (was) return;
    this.pausedAt = performance.now();
    const act = this.active;
    if (act?.el && !act.el.paused) { act.el.pause(); act.resumeAudio = true; }
    if (this.timerFn) { clearTimeout(this.timer); this.timerLeft = Math.max(0, this.timerDue - this.pausedAt); }
  }
  resume(reason = 'user') {
    if (!this.holds.delete(reason) || this.holds.size) return;
    const act = this.active, dt = performance.now() - (this.pausedAt || performance.now());
    if (act) act.started += dt;                                  // субтитры по таймеру не убегают вперёд
    if (act?.resumeAudio) { act.resumeAudio = false; act.el.play().catch(() => {}); }
    if (this.timerFn) { const fn = this.timerFn; this.later(fn, this.timerLeft || 0); }
    this.pump();
  }
  get paused() { return this.holds.size > 0; }

  reset() {
    this.gen++;
    this.stopAudio();
    clearTimeout(this.timer);
    this.timerFn = null;
    this.beats = [];      // кадры сценария
    this.audio = [];      // по номеру кадра: { el, words, dur } | { failed: true }
    this.cur = -1;        // последний доигранный кадр
    this.precued = -1;    // к какому кадру камера уже выехала заранее
    this.active = null;   // играющий сейчас
    this.streamDone = false;
    this.finished = false;
    this.waiting = false;
    this.waitShown = false;
    this.resume('user'); renderPause(this);
    boardEl.hidden = true; btnBoard.hidden = true;
    subsEl.classList.remove('show');
    railEl.classList.remove('show');
    railEl.textContent = '';
    btnReplay.hidden = true;
  }

  stopAudio() {
    const a = this.active?.el;
    if (a) { a.onended = null; a.onerror = null; try { a.pause(); } catch {} }
  }

  onBeat(b) { b._at = performance.now(); this.beats[b.i] = b; preloadBeat(b); this.renderRail(); this.pump(); }

  onAudio(a) {
    if (a.error) { this.audio[a.i] = { failed: true, error: a.error }; }
    else {
      const el = new Audio('data:audio/mpeg;base64,' + a.b64);
      el.preload = 'auto';
      this.audio[a.i] = { el, words: a.words, dur: a.dur };
    }
    this.pump();
  }

  onStreamDone() { this.streamDone = true; this.pump(); }

  // Художник прислал рисунок (или не смог): кладём его в кадр; если кадр уже на экране — дорисовываем в слайд.
  onArt(ev) {
    this.beats.forEach((b, i) => {
      for (const e of b?.add || []) {
        if (String(e.id) !== String(ev.id)) continue;
        if (ev.error) { e._artFail = true; continue; }
        if (ev.svg) e.svg = ev.svg; else if (ev.parts) e.parts = ev.parts;
        const shown = this.cur >= i || this.active?.n === i;
        scene.preloadScene(e).then(() => {
          if (shown && scene.specs.has(String(e.id)) && !scene.els.has(String(e.id)) && !scene.groups.has(String(e.id))) scene.addLate([e]);
        });
      }
    });
  }

  // Первый слайд приходит частями: элементы, дописанные моделью к уже пришедшему кадру.
  onAdd(ev) {
    const b = this.beats[ev.i];
    if (!b || !Array.isArray(ev.add) || !ev.add.length) return;
    b.add = [...(b.add || []), ...ev.add];
    preloadBeat({ add: ev.add });
    if (this.cur >= ev.i || this.active?.n === ev.i) scene.addLate(ev.add);   // кадр уже на экране — собираем сразу
  }

  // Оглавление сверху: название каждого шага и полоска хода под ним.
  renderRail() {
    for (let i = railEl.children.length; i < this.beats.length; i++) {
      const li = document.createElement('li'), s = document.createElement('span');
      s.textContent = this.beats[i]?.h || '';
      li.append(s, document.createElement('i'));
      railEl.append(li);
    }
  }
  markRail(n, p) {
    [...railEl.children].forEach((li, i) => {
      li.classList.toggle('on', i === n);
      li.classList.toggle('done', i < n);
      li.lastChild.style.setProperty('--p', i < n ? 1 : i === n ? p : 0);
    });
  }

  // Запускает следующий кадр, как только готовы и он сам, и его озвучка.
  pump() {
    if (this.active || this.finished || this.waiting || this.paused) return;
    const n = this.cur + 1;
    const b = this.beats[n];
    // поток закончился, а звука для кадра нет (сбой озвучки или обрыв ответа) — показываем с субтитрами по таймеру
    if (b && !this.audio[n] && this.streamDone) this.audio[n] = { failed: true };
    if (b) {
      // кадр с рисунком художника: ждём рисунок (обычно он готов, пока звучали прошлые кадры), но не дольше 8 с
      if (n > 0 && !b._artWaited && artPending(b)) {        // первый кадр не ждёт: бюджет 5 с, рисунок дорисуется
        b._artWaited = true; this.waiting = true;
        const gen = this.gen, t0 = performance.now();
        let shown = false;
        const check = () => {
          if (gen !== this.gen) return;
          const left = artPending(b) && performance.now() - t0 < 8000;
          if (left) { if (!shown && performance.now() - t0 > 1000) { shown = true; showStatus('Рисую', { dots: true }); } setTimeout(check, 150); return; }
          if (shown) hideStatus();
          this.waiting = false; this.pump();
        };
        check();
        return;
      }
      if (!b._formsWaited && formsPending(b)) {
        b._formsWaited = true; this.waiting = true;
        const gen = this.gen, t0 = performance.now();
        const go = () => { if (gen === this.gen) { S.marks.formsWait = (S.marks.formsWait || 0) + Math.round(performance.now() - t0); this.waiting = false; this.pump(); } };
        Promise.race([preloadBeat(b), new Promise(r => setTimeout(r, 600))]).then(go, go);
        return;
      }
      return this.play(n);
    }
    if (this.streamDone && n >= this.beats.length && n > 0) this.finish();
    // вводный слайд договорён, а продолжение с поиском ещё пишется — говорим, чего ждём
    else if (S.twoStage && n > 0 && !this.streamDone && !this.waitShown) { this.waitShown = true; showStatus('Ищу свежие данные', { dots: true }); }
  }

  play(n) {
    const gen = this.gen, beat = this.beats[n], au = this.audio[n] || null;
    let words = au?.words, dur = au?.dur;
    if (!words?.length) {
      // без озвучки — прикидываем темп речи сами
      const ws = beat.say.split(/\s+/).filter(Boolean);
      dur = Math.max(1.8, beat.say.length * 0.066);
      const total = ws.reduce((s, w) => s + w.length + 1, 0);
      let t = 0;
      words = ws.map(w => { const d = (w.length + 1) / total * dur; const r = [w, t, t + d]; t += d; return r; });
    }
    const act = { n, el: au?.el || null, words, dur, started: performance.now(), spans: [], pendingAudio: !au };
    let lead = 0;
    this.active = act;
    if (this.waitShown) { this.waitShown = false; hideStatus(); }

    if (n === 0) {
      engine.setThinking(false);
      hideStatus();
      S.firstFrame = performance.now() - S.askedAt;
      markOnce('move');
      renderTiming();
      railEl.classList.add('show');
    }
    // темп речи: звук играет быстрее или медленнее — сцене даём время в реальных секундах
    const rate = S.rate || 1, real = rate === 1 ? words : words.map(w => [w[0], w[1] / rate, (w[2] ?? w[1]) / rate]);
    lead = scene.applyBeat(beat, dur / rate, real, this.precued === n) || 0;     // смысловая пауза: камера успевает к первому объекту фразы
    btnPause.hidden = false;
    this.markRail(n, 0);

    this.renderSubs(act);

    const end = () => { if (gen === this.gen && this.active === act) this.endBeat(act); };
    const timed = () => { act.el = null; act.started = performance.now(); if (n === 0) { markOnce('voice'); S.marks.timed = true; } this.later(end, act.dur * 1000 / (S.rate || 1) + 150); };
    act.started = performance.now() + lead * 1000;
    const voice = () => {
      if (gen !== this.gen || this.active !== act) return;
      if (act.pendingAudio) {
        const late = this.audio[n];
        if (late) {
          act.pendingAudio = false;
          if (late.el) { act.el = late.el; if (late.words?.length) { act.words = late.words; act.dur = late.dur; this.renderSubs(act); } }
        } else if (performance.now() - (beat._at || 0) < 1500) { this.later(voice, 120); return; }   // голос вот-вот будет
        else act.pendingAudio = false;                                                                // не дождались — субтитры по таймеру
      }
      if (act.el) {
        act.el.muted = S.muted;
        act.el.currentTime = 0;
        act.el.playbackRate = S.rate || 1;                                     // высота голоса сохраняется (preservesPitch)
        act.el.onended = end;
        act.el.onerror = () => { if (gen === this.gen && this.active === act) timed(); };
        if (n === 0) act.el.onplaying = () => markOnce('voice');
        act.el.play().catch(() => { if (gen === this.gen && this.active === act) timed(); });  // звук заблокирован — идём по таймеру
      } else {
        timed();
      }
    };
    if (lead > 0.02) this.later(voice, lead * 1000); else voice();
  }

  renderSubs(act) {
    subsEl.textContent = '';
    act.spans = [];
    for (const w of act.words) { const s = document.createElement('span'); s.textContent = w[0] + ' '; subsEl.append(s); act.spans.push(s); }
    subsEl.classList.add('show');
  }

  endBeat(act) {
    for (const s of act.spans) s.classList.add('on');
    this.markRail(act.n + 1, 0);
    this.cur = act.n;
    this.active = null;
    this.later(() => this.pump(), 180);
  }

  finish() {
    this.finished = true;
    btnReplay.hidden = false;
    renderNext(S.next || []);
    btnPause.hidden = true;
    renderBoard(this.beats); btnBoard.hidden = this.beats.length < 3;
    boardEl.hidden = btnBoard.hidden || store.get('board', '1') !== '1';   // итоговая доска вместо застывшего последнего слайда
    scene.overview();    // в конце камера отъезжает на общий план, схема светится ровно — её можно спокойно рассмотреть
    sendMetrics({ beats: this.beats.length });
    this.later(() => { if (this.finished) subsEl.classList.remove('show'); }, 2600);
  }

  /**
   * Перейти к кадру n: слайд, на котором он стоит, собирается заново (уже рассказанное на нём — видно),
   * и показ идёт с этого кадра. Шаг назад и вперёд, клик по оглавлению и по конспекту.
   */
  seek(n) {
    if (!this.beats[n] || (!this.streamDone && n > this.beats.length - 1)) return;
    this.gen++;
    this.stopAudio(); clearTimeout(this.timer); this.timerFn = null;
    this.active = null; this.finished = false; this.waiting = false; this.precued = -1;
    this.resume('user'); renderPause(this);
    boardEl.hidden = true; btnReplay.hidden = true; renderNext(null);
    const starts = n => !!(this.beats[n].clear || (this.beats[n].layout && this.beats[n].layout !== this.beats[n - 1]?.layout && n > 0) || n === 0);
    let s = n; while (s > 0 && !starts(s)) s--;
    scene.clear();
    for (let i = 0; i < n; i++) scene.applyBeat(this.beats[i], 0.01, null);     // состояние слайда к кадру n
    scene.markRevealed(this.beats.slice(s, n).flatMap(b => b.focus || []));
    this.cur = n - 1;
    this.markRail(n, 0);
    this.pump();
  }
  /** Номер кадра, который сейчас звучит (или следующий). */
  get at() { return this.active ? this.active.n : this.cur + 1; }

  replay() {
    if (!this.beats.length) return;
    const beats = this.beats, audio = this.audio;
    this.reset();
    this.beats = beats; this.audio = audio; this.streamDone = true;
    this.renderRail();
    scene.clear();
    railEl.classList.add('show');
    this.pump();
  }

  // вызывается каждый кадр отрисовки: подсветка слов и полоска шага
  tick() {
    const act = this.active;
    if (!act) return;
    const t = act.el ? act.el.currentTime : (performance.now() - act.started) / 1000 * (S.rate || 1);   // время речи, а не часов
    for (let i = 0; i < act.words.length; i++) act.spans[i].classList.toggle('on', t >= act.words[i][1] - 0.04);
    const total = act.el && Number.isFinite(act.el.duration) && act.el.duration > 0 ? act.el.duration : act.dur;
    railEl.children[act.n]?.lastChild.style.setProperty('--p', Math.min(1, t / Math.max(total, 0.1)).toFixed(3));
    // за полсекунды до конца фразы камера уже трогается к объекту следующей
    if (!act.pre && t > 0.3 && total - t < 0.5) {
      act.pre = true;
      const nb = this.beats[act.n + 1], na = this.audio[act.n + 1];
      if (nb && na && scene.precue(nb, na.words)) this.precued = act.n + 1;
    }
  }
}

const player = new Player();

// Надписи поворачиваются вместе с точками — тем же взглядом камеры.
const spaceEl = labelsEl.parentElement;
function syncCamera() {
  const C = engine.cam, L = labelsEl.style;
  L.setProperty('--ry', engine.yaw.toFixed(4) + 'rad');
  L.setProperty('--rx', (-engine.pitch).toFixed(4) + 'rad');
  // мир y вверх, страница y вниз; точка взгляда уезжает в центр кадра
  L.setProperty('--tx', (-C.x).toFixed(3) + 'cqw');
  L.setProperty('--ty', C.y.toFixed(3) + 'cqw');
  L.setProperty('--tz', (-C.z).toFixed(3) + 'cqw');
  spaceEl.style.setProperty('--persp', engine.camD.toFixed(2) + 'cqw');
  spaceEl.style.setProperty('--zoom', C.zoom.toFixed(4));
}
let loopErr = 0;
(function loop() {
  try { player.tick(); syncCamera(); scene.sync(); }
  catch (err) { if (loopErr++ < 3) console.error('сбой в кадре интерфейса', err); }
  requestAnimationFrame(loop);
})();

// ───────── запрос ─────────

async function ask(question) {
  S.ctrl?.abort();
  const ctrl = new AbortController();
  S.ctrl = ctrl;
  player.reset();
  scene.clear();
  scene.forget();
  engine.setThinking(true, S.search === 'on' ? 'search' : 'think');
  showStatus(S.search === 'on' ? 'Ищу в сети' : 'Думаю', { dots: true });
  S.askedAt = performance.now();
  S.firstFrame = 0;
  S.marks = {}; S.jobId = null;
  S.next = null; renderNext(null);
  S.twoStage = false; player.resume('countdown');                 // прерванный отсчёт не должен держать новый ответ
  renderTiming();
  renderSources(null);

  let gotBeat = false;
  S.events = [];
  const onEvent = ev => {
    if (ev.type !== 'audio' || !ev.error) S.events.push(ev);
    switch (ev.type) {
      case 'status':
        if (gotBeat || S.twoStage) break;                       // во время отсчёта и показа поиск идёт молча
        if (ev.stage === 'searching') { engine.setThinking(true, 'search'); showStatus('Ищу в сети', { dots: true, query: ev.query || '' }); }
        else if (ev.stage === 'writing') { engine.setThinking(true, 'think'); showStatus(S.showing ? 'Придумываю сценку' : 'Собираю ответ', { dots: true }); }
        break;
      case 'start': S.showing = !!ev.show; S.jobId = ev.id || null; break;
      case 'countdown':
        // ответ с поиском: песок отсчитывает 3-2-1, пока пишется вводный слайд, и показ ждёт конца отсчёта
        S.twoStage = true;
        engine.setThinking(false); markOnce('move');
        showStatus('Ищу свежие данные', { dots: true });
        player.pause('countdown');
        scene.countdown(ev.n || 3, 1, () => { if (S.ctrl === ctrl) hideStatus(); player.resume('countdown'); });
        break;
      case 'preload': loadIconByWord(ev.q); break;            // модель только назвала предмет — силуэт уже грузится
      case 'meta':
        S.crumbs.push(ev.title); renderCrumbs();
        // раскадровка пришла (≈0,9 с) — песок взлетает стаей сразу: зритель видит движение, пока пишется первый кадр
        if (!S.showing) { engine.setThinking(false); scene.beginAnswer(); markOnce('move'); }
        break;
      case 'beat': gotBeat = true; player.onBeat(ev); break;
      case 'add': player.onAdd(ev); break;
      case 'art': player.onArt(ev); break;
      case 'next': S.next = ev.items; break;
      case 'scene-start':
        // сценка приходит по частям: шар взлетает стаей, каждая готовая часть рисунка сразу собирается из песка
        gotBeat = true;
        engine.setThinking(false); hideStatus();
        scene.showSceneStart();
        break;
      case 'scene-part':
        scene.addScenePart(ev.svg).then(() => { if (S.ctrl === ctrl && !S.firstFrame) { S.firstFrame = performance.now() - S.askedAt; renderTiming('сценку рисует модель'); } });
        break;
      case 'scene':
        // режим «покажи»: одна анимированная сценка во весь экран, без голоса и подписей
        gotBeat = true;
        scene.preloadScene(ev.spec).then(() => {
          if (S.ctrl !== ctrl) return;
          engine.setThinking(false); hideStatus();
          S.firstFrame = performance.now() - S.askedAt;
          renderTiming(ev.source === 'model' ? 'сценку собрала модель' : 'сценка из библиотеки');
          if (!scene.showScene(ev.spec)) showStatus('Сценка получилась пустой — попробуйте «перерисуй …»', { error: true });
        });
        break;
      case 'audio': player.onAudio(ev); break;
      case 'sources': renderSources(ev.items); break;
      case 'done':
        if (ev.show) {
          // сценка: человек оценивает её; новую (нарисованную моделью) через пару секунд смотрит и модель — по снимку кадра
          if (ev.subject) renderSceneRate(ev.subject, ev.good);
          if (ev.source === 'model' && ev.subject) setTimeout(() => { if (S.ctrl === ctrl) reviewScene(ev.subject); }, 3500);
          break;
        }
        player.onStreamDone();
        if (ev.saved) { renderTiming('ответ из сохранённых — «заново …», чтобы объяснить по-новому'); break; }
        renderTiming(`сценарий целиком ${sec(ev.t)}   ${ev.searched ? 'с поиском' : 'без поиска'}`
          + (ev.backup ? `   основная модель задумалась на ${sec(ev.thinkMs)} — ответила запасная`
            : ev.thinkMs > 800 ? `   модель думала ${sec(ev.thinkMs)}` : ''));
        break;
      case 'error':
        if (!gotBeat) { engine.setThinking(false); showStatus(ev.message, { error: true }); }
        else { showStatus('Ответ оборвался: ' + ev.message, { error: true }); setTimeout(hideStatus, 6000); }
        player.onStreamDone();
        break;
    }
  };

  try {
    const r = await fetch('/api/ask', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question, search: S.search }), signal: ctrl.signal,
    });
    if (!r.ok || !r.body) {
      let msg = 'Сервер ответил ошибкой ' + r.status;
      try { msg = (await r.json()).error || msg; } catch {}
      throw new Error(msg);
    }
    const reader = r.body.getReader(), dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (line.trim()) { try { onEvent(JSON.parse(line)); } catch (e) { console.warn('Событие не разобрано', e); } }
      }
    }
    if (S.ctrl === ctrl) player.onStreamDone();
  } catch (e) {
    if (ctrl.signal.aborted) return;
    engine.setThinking(false);
    showStatus(/Failed to fetch|NetworkError/i.test(String(e)) ? 'Сервер не отвечает. Запущен ли он?' : String(e.message || e), { error: true });
  }
}

// ───────── события ─────────

form.addEventListener('submit', e => {
  e.preventDefault();
  const q = input.value.trim();
  if (!q) return;
  input.value = '';
  ask(q);
});

btnNew.addEventListener('click', async () => {
  S.ctrl?.abort();
  player.reset();
  scene.clear();
  engine.setThinking(false);
  hideStatus();
  S.crumbs = []; renderCrumbs();
  S.firstFrame = 0; renderTiming(); renderSources(null);
  try { await post('/api/reset'); } catch {}
  input.focus();
});

btnPause.addEventListener('click', togglePause);
btnBoard.addEventListener('click', () => { boardEl.hidden = !boardEl.hidden; store.set('board', boardEl.hidden ? '0' : '1'); });
btnRate.addEventListener('click', () => {
  S.rate = { 1: 1.25, 1.25: 0.85, 0.85: 1 }[S.rate] || 1;
  store.set('rate', String(S.rate));
  renderRate();
});
btnSubs.addEventListener('click', () => { S.subs = !S.subs; store.set('subs', S.subs ? '1' : '0'); renderSubs(); });
railEl.addEventListener('click', e => {
  const li = e.target.closest('li');
  if (li) player.seek([...railEl.children].indexOf(li));
});
// Пробел — пауза, стрелки — шаг назад и вперёд (когда курсор не в строке вопроса)
document.addEventListener('keydown', e => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.altKey || e.ctrlKey || e.metaKey) return;
  if (e.code === 'Space') { e.preventDefault(); togglePause(); }
  else if (e.code === 'ArrowRight' && player.beats.length) { e.preventDefault(); player.seek(Math.min(player.beats.length - 1, player.at + 1)); }
  else if (e.code === 'ArrowLeft' && player.beats.length) { e.preventDefault(); player.seek(Math.max(0, player.at - (player.active ? 1 : 2))); }
});


btnSearch.addEventListener('click', () => {
  S.search = { auto: 'on', on: 'off', off: 'auto' }[S.search];
  store.set('search', S.search);
  renderSearch();
});

btnMute.addEventListener('click', () => {
  S.muted = !S.muted;
  store.set('muted', S.muted ? '1' : '0');
  if (player.active?.el) player.active.el.muted = S.muted;
  renderMute();
});

btnReplay.addEventListener('click', () => player.replay());

btnTheme.addEventListener('click', () => {
  theme = theme === 'dark' ? 'light' : 'dark';
  store.set('theme', theme);
  document.documentElement.dataset.theme = theme;
  engine.setTheme(theme);
});

stageEl.addEventListener('pointermove', e => {
  const r = stageEl.getBoundingClientRect();
  engine.setPointer((e.clientX - r.left) / r.width * 2 - 1, (e.clientY - r.top) / r.height * 2 - 1);
});
stageEl.addEventListener('pointerleave', () => engine.setPointer(0, 0));

// Держим процесс модели прогретым, пока человек у страницы.
let lastWarm = 0;
function warm() {
  if (Date.now() - lastWarm < 20000) return;
  lastWarm = Date.now();
  post('/api/warm').catch(() => {});
}
input.addEventListener('focus', warm);
input.addEventListener('input', warm);
if (document.hidden) player.pause('hidden');                 // страница открылась уже скрытой — события смены видимости не будет
document.addEventListener('visibilitychange', () => {
  if (document.hidden) player.pause('hidden');
  else { player.resume('hidden'); warm(); }
});

document.addEventListener('keydown', e => {
  if (e.key === '/' && document.activeElement !== input) { e.preventDefault(); input.focus(); }
});

renderCam(); renderSearch(); renderMute(); renderCrumbs(); renderRate(); renderSubs();

warm();                                                       // страница открылась — модель прогревается (защищённым запросом)
fetch('/api/state').then(r => r.json()).then(st => {
  S.crumbs = (st.history || []).map(h => h.title);
  renderCrumbs();
  if (!st.claude?.found) showStatus('Не найден Claude Code CLI — см. README', { error: true });
}).catch(() => {});

// ───────── отладка: ?demo=scene | ?demo=icons ─────────

// Проиграть готовый сценарий без сервера и голоса (кадры идут по таймеру).
function runDemo(beats) {
  player.reset(); scene.clear();
  S.askedAt = performance.now();
  beats.forEach((b, i) => { player.onBeat({ del: [], add: [], ...b, i }); player.onAudio({ i, error: 'demo' }); });
  player.onStreamDone();
}

// Лист значков для проверки глазами: по 30 на страницу, в порядке объявления в icons.js.
function iconSheet(page = 0) {
  player.reset(); scene.clear();
  const names = Object.keys(ICONS).slice(page * 30, page * 30 + 30), cols = 10;
  names.forEach((name, k) => {
    scene._build({ id: 'i' + k, t: 'icon', name, s: 7, label: name, x: 7.7 + (k % cols) * 9.4, y: 8 + Math.floor(k / cols) * 16 }, 'i' + k, k * 0.01);
  });
  scene.focus([]);
  return names;
}

// Фоновая вкладка не показывает новые кадры WebGL. Для проверки там: прокручиваем время вручную
// и копируем кадр в обычный холст поверх. zoom: [x, y, ширина] в единицах холста — показать фрагмент крупно.
function snap(seconds = 0, zoom = null) {
  for (let i = 0, n = Math.round(seconds * 60); i < n; i++) { engine.time += 1 / 60; engine._step(1 / 60, engine.time); }
  engine._draw();
  let cv = document.getElementById('snap');
  if (!cv) { cv = document.createElement('canvas'); cv.id = 'snap'; engine.canvas.after(cv); }
  const W = engine.canvas.width, H = engine.canvas.height;
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  if (zoom) {
    const k = W / 100, [zx, zy, zw] = zoom;
    g.imageSmoothingEnabled = false;
    g.drawImage(engine.canvas, zx * k, zy * k, zw * k, zw * k * H / W, 0, 0, W, H);
  } else {
    g.drawImage(engine.canvas, 0, 0);
  }
  player.tick(); syncCamera(); scene.sync();
  document.getAnimations().forEach(a => { try { a.finish(); } catch {} });   // в фоне плавные появления стоят на месте
  return { time: +engine.time.toFixed(2), free: engine.freeCount, elements: [...scene.els.keys()] };
}

// Показать сразу итоговую схему уже полученного ответа (или её состояние после кадра upTo).
function showAll(upTo = Infinity) {
  const beats = player.beats.slice();
  player.stopAudio(); clearTimeout(player.timer); player.active = null; player.finished = true;
  scene.clear();
  beats.forEach((b, i) => { if (i <= upTo) scene.applyBeat(b, 4); });
  return snap(5);
}

// Плёнка: последний ответ прогоняется на виртуальных часах — для проверки в фоновой вкладке, где нет кадров анимации.
// Таймеры сцены (планы камеры) идут по времени движка. film.start() → film.beat(0) → film.adv(1.5) → … → film.stop()
const film = {
  q: [], now: 0, real: null,
  start() {
    player.reset(); scene.clear(); scene.forget(); this.q = []; this.now = 0;
    if (!this.real) { this.real = window.setTimeout; window.setTimeout = (fn, ms = 0) => { this.q.push({ at: this.now + ms / 1000, fn }); return 0; }; }
    return (S.events || []).filter(e => e.type === 'beat').length + ' кадров';
  },
  beat(i) {
    const b = S.events.find(e => e.type === 'beat' && e.i === i), a = S.events.find(e => e.type === 'audio' && e.i === i);
    if (!b) return null;
    engine.setThinking(false);
    scene.applyBeat(b, a?.dur || 4, a?.words);
    return { i, dur: a?.dur, focus: b.focus, layout: b.layout, say: b.say };
  },
  adv(sec) {
    for (let k = 0, n = Math.round(sec * 60); k < n; k++) {
      this.now += 1 / 60; engine.time += 1 / 60; engine._step(1 / 60, engine.time);
      for (let j = 0; j < this.q.length; j++) if (this.q[j] && this.q[j].at <= this.now) { const f = this.q[j].fn; this.q[j] = null; try { f(); } catch (e) { console.warn(e); } }
    }
    snap(0);
    const C = engine.cam;
    return `t=${this.now.toFixed(1)} камера x=${C.x.toFixed(1)} y=${C.y.toFixed(1)} наезд=${C.zoom.toFixed(2)} поворот=${engine.yaw.toFixed(2)}`;
  },
  stop() { if (this.real) { window.setTimeout = this.real; this.real = null; } this.q = []; },
};

window.__dots = { engine, scene, player, runDemo, iconSheet, snap, showAll, film, state: S };
const params = new URLSearchParams(location.search);
if (params.get('demo') === 'icons') setTimeout(() => iconSheet(+params.get('page') || 0), 300);
else if (params.get('demo') === 'scene') fetch('demo.json').then(r => r.json()).then(b => setTimeout(() => runDemo(b), 300)).catch(() => {});
