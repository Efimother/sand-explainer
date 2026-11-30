// Движок песка. В пространстве летает конечный запас песчинок; всё, что появляется на экране,
// собирается из них же и, разобравшись, возвращается в пространство. Собранные фигуры не застывают:
// их несёт общее медленное поле — песок живёт как единое целое.
// Мир: плоскость схемы z = 0, ширина −50…50, высота −28…28 (y вверх), камера смотрит по −z.
// Устройство взято у систем частиц игровых движков (атрибуты частицы + поле сил + притяжение к цели),
// но без эмиттеров и времени жизни: запас песка постоянный. Расчёт — один проход по типизированным массивам.

const CAM_D = 130;          // расстояние камеры до плоскости схемы
const CY = 28.125;          // центр холста по вертикали (холст 100×56,25, y вниз)
const STRIDE = 8;           // точка геометрии: x, y, плотность, задержка, вид, u, размер, z
const DOT_UNITS = 0.29;     // поперечник песчинки в единицах холста (одинаковый у всех)
const Z_FAR = -105;         // глубина пространства за плоскостью схемы

export const THEMES = {
  light: {
    // небо светлее, песок фигур темнее: контраст к небу ≈4:1 вместо ≈2:1; подсветка — ещё темнее и насыщеннее (≈5:1),
    // раньше она была темнее обычного лишь на 13% и почти не выделялась
    top: [0.56, 0.72, 0.90], mid: [0.72, 0.84, 0.95], low: [0.84, 0.91, 0.97], glow: 0.05, stars: 0, ball: 0.95, back: 1,
    sandA: [0.97, 0.86, 0.58], sandB: [0.86, 0.63, 0.29], sandC: [0.52, 0.33, 0.13],
    fig: [0.52, 0.42, 0.30], hot: [0.40, 0.17, 0.03], haze: [0.72, 0.84, 0.95],
  },
  dark: {
    top: [0.035, 0.07, 0.15], mid: [0.055, 0.10, 0.20], low: [0.075, 0.12, 0.22], glow: 0.06, stars: 1, ball: 0.55,
    sandA: [1.0, 0.92, 0.70], sandB: [0.95, 0.76, 0.44], sandC: [0.78, 0.55, 0.28],
    fig: [1.12, 1.08, 1.0], hot: [1.0, 0.93, 0.74], haze: [0.07, 0.11, 0.2],
  },
};

// Таблица синусов на 8192 шага (точность ≈0,0004 — глазу незаметно): в горячем цикле по 24 000 песчинок
// на Math.sin/cos уходило 60–77 % расчёта кадра. Отрицательные углы и большие времена — через маску.
const TAB = 8192, TK = TAB / (Math.PI * 2), SIN = new Float32Array(TAB);
for (let i = 0; i < TAB; i++) SIN[i] = Math.sin(i / TK);
export const fsin = x => SIN[(x * TK) & (TAB - 1)];
export const fcos = x => SIN[(x * TK + TAB / 4) & (TAB - 1)];

/** Общее поле, которое несёт все собранные фигуры: медленная волна + дыхание. Пишет смещение в out[0..2]. */
export function field(x, y, t, out) {
  const breathe = 0.014 * fsin(t * 0.85);
  out[0] = fsin(y * 0.11 + t * 0.55) * 0.55 + fsin(x * 0.045 + t * 0.31) * 0.5 + x * breathe;
  out[1] = fcos(x * 0.09 + t * 0.47) * 0.6 + fsin(t * 0.83 + x * 0.03) * 0.4 + y * breathe;
  out[2] = fsin(x * 0.07 + y * 0.05 + t * 0.6) * 1.7;
  return out;
}

const VERT = `
attribute vec3 aPos;
attribute vec4 aAttr;            // размер, непрозрачность, роль (0 свободна · 1 в фигуре · 2 подсвечена), оттенок
uniform vec2 uRot;
uniform vec2 uScale;
uniform float uCamD;             // фокусное расстояние (при обычном плане камера стоит ровно на нём)
uniform float uD;                // где сейчас камера: ближе — крупнее план и сильнее перспектива
uniform vec3 uTgt;               // куда смотрит камера
uniform float uBase;
uniform float uFade;             // 1 — видно; при «меньше движения» смена слайда идёт растворением через 0
uniform vec3 uSandA, uSandB, uSandC, uFig, uHot, uHaze;
varying vec4 vCol;
varying float vSoft;
void main() {
  vec3 p = aPos - uTgt;
  float cy = cos(uRot.x), sy = sin(uRot.x);
  p = vec3(p.x * cy + p.z * sy, p.y, -p.x * sy + p.z * cy);
  float cx = cos(uRot.y), sx = sin(uRot.y);
  p = vec3(p.x, p.y * cx - p.z * sx, p.y * sx + p.z * cx);
  float s = uCamD / max(uD - p.z, 6.0);
  gl_Position = vec4(p.x * s * uScale.x, p.y * s * uScale.y, 0.0, 1.0);
  // Без «боке»: песчинка у камеры остаётся чётким зерном и почти не растёт — только дальние мельчают.
  float blur = 0.0;
  float far = clamp(-p.z / 115.0, 0.0, 1.0);
  float size = uBase * min(s, 1.4 * uCamD / uD);                         // одинаковые песчинки; разница только от перспективы — ближние крупнее
  float small = min(size, 1.0);
  gl_PointSize = max(size, 1.0);
  float sh = 0.38 + aAttr.w * 0.24;                          // узкий разброс оттенков: песок однородный, без пестроты
  vec3 sand = sh < 0.5 ? mix(uSandA, uSandB, sh * 2.0) : mix(uSandB, uSandC, sh * 2.0 - 1.0);
  vec3 deep = min(sand * uFig, vec3(1.0));                   // в фигуре песок плотнее — отчётливее на фоне
  vec3 hot = uHot * (0.82 + 0.36 * sh);
  float role = aAttr.z;
  vec3 c = role <= 1.0 ? mix(sand, deep, role) : mix(deep, hot, role - 1.0);
  c = mix(c, uHaze, far * 0.62);                             // дальние тонут в дымке
  vCol = vec4(c, uFade * aAttr.y * small * small / (1.0 + blur * blur * 5.0));
  vSoft = aAttr.w;                                           // зерно: своя форма и поворот
}`;

const FRAG = `
precision mediump float;
varying vec4 vCol;
varying float vSoft;                // здесь — «зерно» песчинки: своя форма и поворот
void main() {
  vec2 q = gl_PointCoord * 2.0 - 1.0;
  float a0 = vSoft * 6.2832, c0 = cos(a0), s0 = sin(a0);
  q = vec2(c0 * q.x - s0 * q.y, s0 * q.x + c0 * q.y);
  float r = length(q), ang = atan(q.y, q.x);
  // неровный угловатый контур: у каждой песчинки свой
  float edge = 0.76 + 0.13 * sin(3.0 * ang + vSoft * 40.0) + 0.08 * sin(5.0 * ang + vSoft * 71.0) + 0.05 * sin(7.0 * ang + vSoft * 13.0);
  if (r > edge) discard;
  // грани: одна сторона на свету, другая в тени — ощущается объём и сколы зерна
  vec2 n = q / max(r, 0.001);
  float facet = 0.8 + 0.34 * dot(n, vec2(-0.6, 0.8)) * smoothstep(0.1, edge, r);
  float a = (1.0 - smoothstep(edge - 0.14, edge, r)) * vCol.a;
  gl_FragColor = vec4(vCol.rgb * facet * a, a);
}`;

const BG_VERT = `
attribute vec2 aP;
void main() { gl_Position = vec4(aP, 0.0, 1.0); }`;

const BG_FRAG = `
precision mediump float;
uniform vec2 uRes;
uniform vec3 uTop, uMid, uLow;
uniform float uGlow;
uniform float uStars;
void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec3 c = uv.y > 0.45 ? mix(uMid, uTop, smoothstep(0.45, 1.0, uv.y)) : mix(uLow, uMid, smoothstep(0.0, 0.45, uv.y));
  float d = length((uv - vec2(0.5, 0.55)) * vec2(1.0, uRes.y / uRes.x * 1.25));
  c += uGlow * (1.0 - smoothstep(0.0, 0.6, d));
  float halo = length((uv - vec2(0.5, 0.53)) * vec2(1.0, uRes.y / uRes.x));
  c += uGlow * 0.9 * vec3(1.0, 0.86, 0.6) * (1.0 - smoothstep(0.0, 0.28, halo));   // тёплое свечение за шаром
  vec2 cell = floor(gl_FragCoord.xy / 2.5);
  float hs = fract(sin(dot(cell, vec2(41.31, 289.97))) * 51217.13);
  c += uStars * step(0.9966, hs) * (0.25 + 0.75 * fract(hs * 97.0)) * 0.16 * vec3(1.0, 0.93, 0.8);
  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  c += (n - 0.5) / 220.0;
  gl_FragColor = vec4(c, 1.0);
}`;

function compile(gl, type, src) {
  const sh = gl.createShader(type);
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error('Шейдер: ' + gl.getShaderInfoLog(sh));
  return sh;
}
function program(gl, vs, fs, attribs) {
  const p = gl.createProgram();
  gl.attachShader(p, compile(gl, gl.VERTEX_SHADER, vs));
  gl.attachShader(p, compile(gl, gl.FRAGMENT_SHADER, fs));
  attribs.forEach((name, i) => gl.bindAttribLocation(p, i, name));
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('Программа: ' + gl.getProgramInfoLog(p));
  return p;
}

const SHADOW = 0.26;           // яркость «тени»: слайд уже собран, но о предмете ещё не говорили

const CAM_HOME = { x: 0, y: 0, z: 0, zoom: 1, yaw: 0, pitch: 0 };

export class DotEngine {
  constructor(canvas, { count = 24000, theme = 'light' } = {}) {
    this.canvas = canvas;
    this.N = count;
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('WebGL недоступен в этом браузере');
    this.gl = gl;
    this.lost = false;
    // видеодрайвер может отобрать контекст (сон, обновление драйвера, нехватка памяти) — ждём и пересоздаём ресурсы
    canvas.addEventListener('webglcontextlost', ev => { ev.preventDefault(); this.lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { this._initGL(); this.lost = false; this.resize(); });

    this.slots = [];            // элементы схемы по номеру слота
    this.byId = new Map();
    this.thinkOn = false; this.thinkMode = 'think'; this.thinkLv = 0; this.searchLv = 0; this.flowA = 0;          // шар из песка, пока ждём ответ
    this.busy = 0;              // 0 — покой, 1 — на экране схема (свободный песок отходит на второй план)
    this.theme = THEMES[theme] || THEMES.light;
    this.mouse = { x: 0, y: 0, tx: 0, ty: 0 };
    this.yaw = 0; this.pitch = 0; this.calm = 1; this.orbitK = 1;
    // Камера: точка взгляда (мир), наезд (zoom), поворот. Цель задаёт сцена, движение — пружина без рывков.
    this.cam = { x: 0, y: 0, z: 0, zoom: 1, yaw: 0, pitch: 0 };
    this.camT = { ...this.cam };
    this.camV = { x: 0, y: 0, z: 0, zoom: 0, yaw: 0, pitch: 0 };
    this.camK = 1.6;
    this.drift = 0;             // 1 — камера медленно облетает сценку
    this.camLock = true;        // камера всегда в центре, без наездов, поворотов и покачиваний (его решение 01.12.2026)
    this.still = false;         // «меньше движения» (настройка системы): без покачиваний и облётов, смена слайда растворением
    this.fadeK = 1; this.fadeT0 = null;
    // стая: пока она в воздухе (до flockEnd), свободный песок летит не в шар, а в её меняющуюся форму
    this.flockT0 = 0; this.flockEnd = 0; this.flockLv = 0; this.flockSeed = 0; this.flockDir = [1, 0];
    this.time = 0;
    this.last = performance.now();
    this.fps = 60;
    this.quality = Math.min(2.5, Math.max(1.5, (window.devicePixelRatio || 1) * 1.5));   // запас разрешения
    this.quality0 = this.quality;                                                         // к нему регулятор возвращается
    this.slow = 0;
    this._f = new Float32Array(3);

    this._initGL();
    this._initGrains();
    this._ro = new ResizeObserver(() => this.resize());
    this._ro.observe(canvas);
    this.resize();
    this._tick = this._tick.bind(this);
    this._raf = requestAnimationFrame(this._tick);
  }

  setTheme(name) { this.theme = THEMES[name] || THEMES.light; }

  // ───────── инициализация ─────────

  _initGL() {
    const gl = this.gl;
    this.bgProg = program(gl, BG_VERT, BG_FRAG, ['aP']);
    this.bgBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bgBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const B = n => gl.getUniformLocation(this.bgProg, n);
    this.bgU = { res: B('uRes'), top: B('uTop'), mid: B('uMid'), low: B('uLow'), glow: B('uGlow'), stars: B('uStars') };

    this.prog = program(gl, VERT, FRAG, ['aPos', 'aAttr']);
    this.out = new Float32Array(this.N * 7);
    this.buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferData(gl.ARRAY_BUFFER, this.out.byteLength, gl.DYNAMIC_DRAW);
    const U = n => gl.getUniformLocation(this.prog, n);
    this.uni = { rot: U('uRot'), scale: U('uScale'), camD: U('uCamD'), D: U('uD'), tgt: U('uTgt'), base: U('uBase'), fade: U('uFade'), haze: U('uHaze'),
      sandA: U('uSandA'), sandB: U('uSandB'), sandC: U('uSandC'), fig: U('uFig'), hot: U('uHot') };
  }

  _initGrains() {
    const N = this.N;
    const f = () => new Float32Array(N);
    Object.assign(this, {
      px: f(), py: f(), pz: f(), vx: f(), vy: f(), vz: f(),
      ax: f(), ay: f(), az: f(), br: f(),              // своё место в шаре: направление и глубина
      tx: f(), ty: f(), tz: f(),                       // место в фигуре (в мире либо в осях самого тела)
      u: f(), ts: f(), bb: f(), kk: f(),               // параметры кривой, время старта, плотность, жёсткость
      sz: f(), szA: f(), sd: f(), shade: f(),
      al: f(), rl: f(),                                // непрозрачность, роль цвета
      kind: new Uint8Array(N),                         // 0 свободна · 1 в фигуре · 2 поток · 4 рой · 5 излучатель
      jx: f(), jy: f(), jz: f(),                       // сдвиг от своей точки фигуры (слои песка)
      pt: new Int32Array(N),                           // какая точка фигуры досталась песчинке
      ap: new Uint8Array(N),                           // как подлетает: 0 прямо · 1 сверху · 2 закручиваясь
      slot: new Int32Array(N).fill(-1),
    });
    for (let i = 0; i < N; i++) {
      // Большая часть песка — в глубине, меньшая — перед плоскостью схемы (крупные размытые песчинки).
      // своё место в шаре: направление (равномерно по сфере) и глубина — к поверхности гуще
      const yy = 1 - 2 * (i + 0.5) / N, qq = Math.sqrt(1 - yy * yy), th = i * 2.399963;
      this.ax[i] = Math.cos(th) * qq; this.ay[i] = yy; this.az[i] = Math.sin(th) * qq;
      this.br[i] = i % 3 === 0 ? 0.35 + 0.55 * Math.pow(Math.random(), 0.7) : 0.9 + 0.1 * Math.pow(Math.random(), 2);   // чёткая оболочка + треть песка внутри: шар цельный
      this.px[i] = this.ax[i] * 11 * this.br[i]; this.py[i] = 1.5 + this.ay[i] * 11 * this.br[i]; this.pz[i] = this.az[i] * 11 * this.br[i];
      this.sd[i] = Math.random() * 1000;
      this.shade[i] = Math.pow(Math.random(), 1.2);              // светлых песчинок больше, тёмные — вкраплениями
      this.szA[i] = 0.75 + Math.random() * 0.75 + (Math.random() < 0.05 ? 0.7 : 0);
      this.sz[i] = this.szA[i];
      this.ts[i] = -1e9;
    }
  }

  resize() {
    const c = this.canvas;
    let w = Math.max(2, Math.round(c.clientWidth * this.quality)), h = Math.max(2, Math.round(c.clientHeight * this.quality));
    // предел — около 8 мегапикселей (4K): больше глаз не видит, а видеокарта на 4K-экране с запасом ×2,5 тянула бы 13–15
    const MAXPX = 8.3e6;
    if (w * h > MAXPX) { const k = Math.sqrt(MAXPX / (w * h)); w = Math.round(w * k); h = Math.round(h * k); }
    const changed = c.width !== w || c.height !== h;
    if (changed) { c.width = w; c.height = h; }
    this.pxPerUnit = w / 100;
    this.base = Math.max(1.5 * this.quality, DOT_UNITS * this.pxPerUnit);
    if (changed && this.out && !this.lost) { try { this._draw(); } catch {} }
  }

  get freeCount() { let n = 0; for (let i = 0; i < this.N; i++) if (this.kind[i] === 0) n++; return n; }

  // ───────── весь песок — в фигурах ─────────
  // Пока на экране есть хоть одна фигура, свободного песка не остаётся: весь запас делится между фигурами
  // пропорционально их размеру. Лишние песчинки ложатся вокруг своих точек — линии становятся толще.
  // Появилась новая фигура — песок перетекает к ней из уже стоящих.

  // style: burst — взрыв от центра · blow — сдувает ветром · melt — тихо отпускает · none — просто отпустить
  _release(idx, style = 'burst', cx = 0, cy = 0, wind = 1) {
    const now = this.time;
    for (let j = 0; j < idx.length; j++) {
      const i = idx[j];
      this.kind[i] = 0; this.slot[i] = -1; this.ap[i] = 0;
      this.sz[i] = this.szA[i];
      this.ts[i] = now;
      if (style === 'burst') {
        const dx = this.px[i] - cx, dy = this.py[i] - cy, d = Math.hypot(dx, dy) + 0.6, p = 14 + Math.random() * 28;
        this.ts[i] = now + Math.min(0.12, d * 0.003);            // волна идёт от центра наружу
        this.vx[i] = dx / d * p + (Math.random() - 0.5) * 16; this.vy[i] = dy / d * p + (Math.random() - 0.5) * 16; this.vz[i] = -(6 + Math.random() * 22);   // коротко лопается вглубь и стягивается обратно в шар
      } else if (style === 'blow') {
        this.ts[i] = now + (wind > 0 ? this.px[i] + 50 : 50 - this.px[i]) / 100 * 0.45 + Math.random() * 0.12;
        this.vx[i] = wind * (35 + Math.random() * 55); this.vy[i] = (Math.random() - 0.4) * 22; this.vz[i] = (Math.random() - 0.5) * 30;
      } else if (style === 'melt') {
        this.vx[i] = (Math.random() - 0.5) * 8; this.vy[i] = (Math.random() - 0.5) * 8; this.vz[i] = (Math.random() - 0.5) * 8;
      }
    }
  }

  /** Поставить песчинку i j-й по счёту в элемент rec. Первые n — по одной на точку фигуры, остальные — слоями вокруг. */
  _attach(rec, i, j, quick = false) {
    const P = rec.P, n = rec.n;
    const p = rec.quota < n ? Math.min(n - 1, Math.floor(j * n / rec.quota)) : (j < n ? j : (j * 7919) % n);
    const layer = j / n | 0, o = p * STRIDE;
    const X = P[o], Y = P[o + 1], k = P[o + 4];
    this.pt[i] = p; this.slot[i] = rec.slot;
    this.bb[i] = P[o + 2]; this.sz[i] = P[o + 6] * (layer ? 0.8 + Math.random() * 0.35 : 1);
    this.kk[i] = 16 + Math.random() * 20;
    // слой песка вокруг точки: чем больше песка в фигуре, тем толще её линии
    const r = layer ? Math.min(0.3, 0.06 * Math.sqrt(layer)) * (0.35 + 0.65 * Math.random()) : 0, a = Math.random() * 6.2832;
    this.jx[i] = r * Math.cos(a); this.jy[i] = r * Math.sin(a); this.jz[i] = (Math.random() - 0.5) * r * (rec.xf ? 2 : 1);
    // когда трогаться: первая сборка фигуры идёт в своей манере, дальнейшие перетекания — сразу
    let d = Math.random() * 0.3;
    this.ap[i] = 0;
    if (rec.filling && !quick) {
      d = P[o + 3] + (layer ? Math.random() * 0.25 : 0);
      const st = rec.style;
      if (st === 'rise') d += (rec.y1 - Y) / rec.spanY * 0.4;
      else if (st === 'pour') { d += (rec.y1 - Y) / rec.spanY * 0.5; this.ap[i] = 1; }
      else if (st === 'swirl') { d += Math.random() * 0.25; this.ap[i] = 2; }
      else if (st === 'sweep') d += (rec.dir > 0 ? X - rec.x0 : rec.x1 - X) / rec.spanX * 0.5;
    }
    this.ts[i] = this.time + d;
    // стая ещё в воздухе: песчинка отрывается от неё под конец полёта — край за краем, лентой
    if (!quick && this.flockEnd > this.time) {
      // стрелки, линии, графики прорисовываются по ходу и после стаи: лента почти не сдвигает их очередь вдоль линии
      const s = 0.5 + 0.5 * (this.ax[i] * this.flockDir[0] + this.az[i] * this.flockDir[1]), trace = rec.style === 'trace';
      this.ts[i] = this.flockEnd - 0.45 + s * (trace ? 0.12 : 0.45) + d * (trace ? 1.5 : 1) + Math.random() * 0.1;
    }
    if (k === 3 && rec.emit) {
      this.kind[i] = 5;
      this.u[i] = Math.random();                                  // своя фаза: поток непрерывный
      this.tx[i] = Math.random(); this.ty[i] = Math.random() * 2 - 1; this.tz[i] = Math.random() * 2 - 1;   // место на истоке и свой разброс скорости
      this.jz[i] = Math.random() - 0.5;
    } else if (k === 2 && rec.swarm) {
      this.kind[i] = 4;
      this.u[i] = layer ? Math.sqrt(Math.random()) * rec.swarm.R : P[o + 5];
      this.tx[i] = layer ? Math.random() * 6.2832 : Math.atan2((CY - Y) - rec.swarm.cy, (X - 50) - rec.swarm.cx);
    } else if (k === 1 && rec.flow) {
      this.kind[i] = 2;
      this.u[i] = layer ? Math.floor(P[o + 5]) + Math.random() : P[o + 5];
    } else {
      this.kind[i] = 1;
      this.u[i] = P[o + 5];
      if (rec.xf) { this.tx[i] = X - rec.gx; this.ty[i] = rec.gy - Y; this.tz[i] = rec.live ? 0 : P[o + 7]; }
      else { this.tx[i] = X - 50; this.ty[i] = CY - Y; this.tz[i] = P[o + 7] + (Math.random() - 0.5) * 0.5; }
    }
  }

  /** Раздать весь песок начавшимся фигурам пропорционально их размеру. */
  _rebalance() {
    const live = [];
    let W = 0;
    let points = 0;
    for (const rec of this.byId.values()) if (rec.started) { live.push(rec); points += rec.n; }
    if (!points) return;
    const weight = rec => rec.n * (points < this.N * 0.6 && !this.still ? rec.boost || 1 : 1);   // при «меньше движения» песок между фигурами не перетекает
    for (const rec of live) W += weight(rec);
    let left = this.N;
    live.forEach((rec, k) => { rec.quota = k === live.length - 1 ? left : Math.floor(this.N * weight(rec) / W); left -= rec.quota; });
    const now = this.time, { kind } = this;
    for (const rec of live) {                          // у кого песка больше доли — отдаёт верхние слои
      while (rec.idx.length > rec.quota) { const i = rec.idx.pop(); kind[i] = 0; this.slot[i] = -1; this.ts[i] = now; }
      // песка меньше, чем точек (плотная сценка): оставшимся песчинкам — точки по всей фигуре, а не только начало,
      // иначе у прежней фигуры пропадал «хвост» — например, низ заливки
      if (rec.quota < rec.n && rec.idx.length) for (let j = 0; j < rec.idx.length; j++) this._attach(rec, rec.idx[j], j, true);
    }
    const free = [];
    for (let i = 0; i < this.N; i++) if (kind[i] === 0) free.push(i);
    for (let j = free.length - 1; j > 0; j--) { const r = Math.random() * (j + 1) | 0, t = free[j]; free[j] = free[r]; free[r] = t; }
    for (const rec of live) {
      // превращение: сначала забираем песчинки прежней фигуры — они летят прямо на новые места
      if (rec.prefer) {
        for (const i of rec.prefer) { if (rec.idx.length >= rec.quota) break; if (kind[i] === 0) { this._attach(rec, i, rec.idx.length, true); rec.idx.push(i); } }
        rec.prefer = null;
      }
      while (rec.idx.length < rec.quota && free.length) { const i = free.pop(); if (kind[i] !== 0) continue; this._attach(rec, i, rec.idx.length); rec.idx.push(i); }
      rec.filling = false;
    }
  }

  // ───────── сцена ─────────

  /**
   * geo: { pts: Float32Array (STRIDE на точку, координаты холста + z), n, flow?, swarm?, xf?, live? }
   * delay — через сколько секунд фигура начнёт собираться (до этого её песок остаётся в прежних фигурах).
   * style: rise — снизу вверх · pour — сверху · swirl — закручиваясь · sweep — фронтом сбоку · trace — вдоль линии
   */
  add(id, geo, delay = 0, style = 'rise', prefer = null) {
    this.remove(id, 'none', 1, null, null, true);
    if (!geo || !geo.n) return null;
    const P = geo.pts, n = geo.n;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let o = 0; o < P.length; o += STRIDE) { if (P[o] < x0) x0 = P[o]; if (P[o] > x1) x1 = P[o]; if (P[o + 1] < y0) y0 = P[o + 1]; if (P[o + 1] > y1) y1 = P[o + 1]; }
    const ccx = (x0 + x1) / 2, ccy = (y0 + y1) / 2;
    const rec = {
      id, idx: [], P, n, quota: n, style, started: false, filling: true, prefer,
      x0, x1, y1, spanX: Math.max(1, x1 - x0), spanY: Math.max(1, y1 - y0),
      level: 0, levelT: 0.94, role: 1, roleT: 1, flow: null, swarm: null, emit: null, xf: null, live: geo.live || null, warpX: 0, warpY: 0,
      t0: this.time + delay, cx: ccx - 50, cy: CY - ccy, dir: Math.random() < 0.5 ? 1 : -1, gx: 0, gy: 0, popAt: -9, popS: 1, lit: false,
    };
    if (geo.xf) {
      const X = geo.xf;
      rec.gx = X.cx; rec.gy = X.cy;
      rec.xf = {
        cx: X.cx - 50, cy: CY - X.cy, cz: X.cz || 0, px: X.cx - 50, py: CY - X.cy, pz: X.cz || 0,
        spin: X.spin || 0, turn: X.turn || 0, tiltX: X.tiltX || 0, tiltZ: X.tiltZ || 0, pulse: X.pulse || 0,
        orbit: X.orbit || null, R: X.R || 1, shade: !!X.shade, lit: X.lit || 0, yaw: X.yaw || 0, sway: X.sway || 0, bob: X.bob || 0, rock: X.rock || 0, sc: 1, m: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]),
        fdx: X.fdx || null, fdy: X.fdy || null, frot: X.frot || null, fsc: X.fsc || null, fsx: X.fsx || null, fsy: X.fsy || null, kx: 1, ky: 1,     // движение по формулам от времени (сценки)
      };
    }
    if (geo.flow) {
      const src = geo.flow.tab, tab = new Float32Array(src.length);
      for (let k = 0; k < src.length; k += 3) {
        if (rec.xf) { tab[k] = src[k] - geo.xf.cx; tab[k + 1] = geo.xf.cy - src[k + 1]; tab[k + 2] = src[k + 2]; }
        else { tab[k] = src[k] - 50; tab[k + 1] = CY - src[k + 1]; tab[k + 2] = src[k + 2]; }
      }
      // np — точек в одной дорожке; дорожек может быть несколько (орбиты электронов), номер дорожки — целая часть u
      rec.flow = { tab, np: geo.flow.np || src.length / 3, segs: geo.flow.segs || 1, rate: geo.flow.rate, waves: geo.flow.waves, steady: !!geo.flow.steady, mode: geo.flow.mode || 0 };
    }
    if (geo.swarm) rec.swarm = { cx: geo.swarm.cx - 50, cy: CY - geo.swarm.cy, R: geo.swarm.R, orbit: !!geo.swarm.orbit };
    if (geo.emit) {
      // Излучатель: песчинки рождаются на отрезке, летят со своей скоростью под действием тяжести и через life секунд
      // возвращаются к истоку. Координаты и скорости — в единицах холста (y вниз), здесь переводятся в мир (y вверх).
      const E = geo.emit;
      rec.emit = { x0: E.x0 - 50, y0: CY - E.y0, x1: E.x1 - 50, y1: CY - E.y1, vx: E.vx || 0, vy: -(E.vy || 0), sp: E.spread || 0, g: E.g || 0,
        life: Math.max(0.2, E.life || 1.5), floor: E.floor == null ? null : CY - E.floor, depth: E.depth ?? 0.5, fade: Math.max(0.03, E.fade ?? 0.15) };
    }
    let s = this.slots.indexOf(null);
    if (s < 0) { s = this.slots.length; this.slots.push(null); }
    this.slots[s] = rec; rec.slot = s;
    this.byId.set(id, rec);
    if (delay <= 0) { rec.started = true; this._rebalance(); }
    return rec;
  }

  remove(id, style = 'melt', wind = 1, cx = null, cy = null, quiet = false) {
    const rec = this.byId.get(id);
    if (!rec) return;
    this.byId.delete(id);
    this.slots[rec.slot] = null;
    this._release(rec.idx, style, cx ?? (rec.xf ? rec.xf.px : rec.cx), cy ?? (rec.xf ? rec.xf.py : rec.cy), wind);
    if (!quiet) this._rebalance();                     // освободившийся песок сразу уходит в оставшиеся фигуры
  }

  /** Разобрать всё. burst — единый взрыв от середины схемы. */
  clear(style = 'burst', keep = null) {
    const wind = Math.random() < 0.5 ? 1 : -1;
    let sx = 0, sy = 0, n = 0;
    for (const rec of this.byId.values()) { sx += rec.cx; sy += rec.cy; n++; }
    // keep — фигуры, которые перетекут в следующий слайд: их песок не взрывается, а остаётся на месте
    for (const id of [...this.byId.keys()]) this.remove(id, keep && keep.has(id) ? 'none' : style, wind, n ? sx / n : 0, n ? sy / n : 0, true);
  }

  /** План камеры: { x, y, z, zoom, yaw, pitch } в координатах мира; speed — насколько резво (1 — спокойно, 3 — быстро). */
  shot(t, speed = 1.6) {
    if (this.camLock) t = CAM_HOME;                              // камера закреплена в центре: планы сцены её не двигают
    for (const k in this.camT) if (Number.isFinite(t[k])) this.camT[k] = t[k]; this.camK = speed;
  }
  get camD() { return CAM_D / this.cam.zoom; }

  /**
   * Песок взлетает стаей на dur секунд. Новые фигуры начинают забирать песок только под конец полёта —
   * лентами, с одного края стаи к другому. Уже летящую стаю продлевает, не меняя её рисунка.
   */
  flock(dur = 1.5) {
    const now = this.time;
    if (this.flockEnd > now) { this.flockEnd = Math.max(this.flockEnd, now + dur); return; }
    this.flockT0 = now; this.flockEnd = now + dur; this.flockSeed = Math.random() * 60;
    const a = Math.random() * 6.2832; this.flockDir = [Math.cos(a), Math.sin(a)];
    if (this.still) this.fadeT0 = now;          // «меньше движения»: стаю не видно — кадр гаснет, песок встаёт на места, кадр проявляется
  }

  /**
   * Растворение вместо полёта (только при «меньше движения»): 0,25 с гаснет, пока стая летит и песок стекает
   * в фигуры — темно, и песок сразу ставится на место; потом за 0,45 с проявляется уже собранный кадр.
   */
  _darkUntil() {
    let tEnd = this.flockEnd + 0.5;                // темно, пока стая «летит» и пока не начались все фигуры слайда
    for (const rec of this.byId.values()) if (!rec.started) tEnd = Math.max(tEnd, rec.t0 + 0.1);
    return tEnd;
  }
  /** Через сколько секунд растворение закончится и кадр будет виден целиком (0 — растворения нет). */
  fadeLeft() { return this.still && this.fadeT0 != null ? Math.max(0, this._darkUntil() + 0.45 - this.time) : 0; }

  _fade(now) {
    if (!this.still || this.fadeT0 == null) { this.fadeK = 1; return null; }
    const out = Math.min(1, (now - this.fadeT0) / 0.25), back = (now - this._darkUntil()) / 0.45;
    this.fadeK = back > 0 ? Math.min(1, back) : 1 - out;
    if (back >= 1) this.fadeT0 = null;
    if (this.fadeK < 0.02) return 'dark';       // темно: песок ставится на место без зрителя
    return back > 0 ? null : 'hold';             // гаснет: песок стоит, пока его видно
  }

  /** Подсветить элементы; остальные чуть приглушить. Пустой список — все ровно. */
  /**
   * Подсветка: hot — о ком фраза (в свете, коротко «вздыхает», к нему перетекает песок); shown — уже показанные
   * (видны спокойно); остальные — в тени (слайд собран, но ещё не рассказан). Пустой hot — всё ровно, без теней.
   */
  focus(ids, shown = null) {
    const set = new Set((ids || []).filter(id => this.byId.has(id)));
    const seen = shown ? new Set(shown) : null;
    let boostChanged = false;
    for (const [id, rec] of this.byId) {
      let boost = 1;
      if (!set.size) { rec.levelT = 0.94; rec.roleT = 1; rec.lit = false; }
      else if (set.has(id)) { if (!rec.lit) rec.popAt = this.time; rec.lit = true; rec.levelT = 1; rec.roleT = 2; boost = 1.6; }
      else if (!seen || seen.has(id)) { rec.levelT = 0.6; rec.roleT = 1; rec.lit = false; }
      else { rec.levelT = SHADOW; rec.roleT = 1; rec.lit = false; boost = 0.7; }
      if ((rec.boost || 1) !== boost) { rec.boost = boost; boostChanged = true; }
    }
    if (boostChanged) this._rebalance();                         // песок перетекает туда, о чём говорят
  }

  /** Где сейчас центр движущегося тела (в координатах холста) — чтобы подпись шла за ним. */
  centerOf(id) {
    const X = this.byId.get(id)?.xf;
    return X ? { x: X.px + 50, y: CY - X.py, z: X.pz } : null;
  }

  /** Модель думает: шар вращается быстрее и сильнее пульсирует. mode: 'think' | 'search' */
  setThinking(on, mode = 'think') { this.thinkOn = !!on; this.thinkMode = mode; }

  setPointer(nx, ny) { this.mouse.tx = nx; this.mouse.ty = ny; }

  // ───────── кадр ─────────

  _tick(tNow) {
    const dt = Math.min(0.05, Math.max(0.001, (tNow - this.last) / 1000));
    this.last = tNow;
    this.time += dt;
    this.fps += (1 / dt - this.fps) * 0.05;
    // На слабой машине снижаем запас разрешения — песчинки чуть мягче, зато плавно.
    // Машина снова успевает (закрыли тяжёлую программу) — постепенно возвращаем запас, но не раньше чем через минуту после снижения.
    if (!document.hidden) {
      this.slow = this.fps < 40 ? this.slow + dt : 0;
      this.fast = this.fps > 57 ? (this.fast || 0) + dt : 0;
      if (this.slow > 2.5 && this.quality > 1) { this.quality = Math.max(1, this.quality - 0.5); this.slow = 0; this.noUpUntil = this.time + 60; this.resize(); }
      else if (this.fast > 8 && this.quality < this.quality0 && this.time > (this.noUpUntil || 0)) { this.quality = Math.min(this.quality0, this.quality + 0.25); this.fast = 0; this.resize(); }
    }
    try {
      this._step(dt, this.time);
      if (!this.lost) this._draw();
    } catch (err) {
      if ((this._errs = (this._errs || 0) + 1) <= 3) console.error('сбой в кадре движка', err);
    }
    this._raf = requestAnimationFrame(this._tick);
  }

  // Положение, поворот и масштаб объёмного тела в этот миг.
  _xform(rec, now) {
    const X = rec.xf, t = now - rec.t0;
    if (X.orbit) {
      const o = X.orbit, c = this.byId.get(o.around)?.xf;
      const ox = c ? c.px : o.cx - 50, oy = c ? c.py : CY - o.cy, oz = c ? c.pz : 0;
      const a = (o.phase || 0) + t * (o.speed || 0.6);
      X.px = ox + Math.cos(a) * o.r; X.py = oy + Math.sin(a) * o.r * 0.3; X.pz = oz + Math.sin(a) * o.r * 0.92;
    } else if (X.bob) {
      X.py = X.cy + X.bob * Math.abs(Math.sin(t * 3.4));          // подпрыгивает, как при ходьбе
    }
    if (X.fdx || X.fdy) {
      const nx = X.cx + (X.fdx ? X.fdx(t) : 0), ny = X.cy - (X.fdy ? X.fdy(t) : 0);
      // часть перескочила через кадр (бегущий повтор): песок переносится вместе с ней, а не летит через весь экран
      if (Math.abs(nx - X.px) > 14 || Math.abs(ny - X.py) > 14) { rec.warpX = nx - X.px; rec.warpY = ny - X.py; this._warped = true; }
      X.px = nx; X.py = ny;
    }
    X.kx = X.fsx ? X.fsx(t) : 1; X.ky = X.fsy ? X.fsy(t) : 1;          // сжатие по одной оси: крылья машут, створки закрываются
    X.sc = (1 + (X.pulse ? X.pulse * (0.5 + 0.5 * Math.sin(t * 5.2)) ** 3 : 0)) * rec.popS * (X.fsc ? Math.max(0.02, X.fsc(t)) : 1);
    const a = X.spin * t + X.yaw + X.sway * Math.sin(t * 0.8), b = X.turn * t + X.rock * Math.sin(t * 1.3) - (X.frot ? X.frot(t) : 0);   // покачивание, раскачивание и поворот по формуле (по часовой)
    const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
    const cxx = Math.cos(X.tiltX), sxx = Math.sin(X.tiltX), cz = Math.cos(X.tiltZ), sz = Math.sin(X.tiltZ);
    // M = Rz(tiltZ) · Rx(tiltX) · Ry(spin) · Rz(turn)
    const r00 = ca * cb, r01 = -ca * sb, r02 = sa, r10 = sb, r11 = cb, r12 = 0, r20 = -sa * cb, r21 = sa * sb, r22 = ca;
    const q10 = cxx * r10 - sxx * r20, q11 = cxx * r11 - sxx * r21, q12 = cxx * r12 - sxx * r22;
    const q20 = sxx * r10 + cxx * r20, q21 = sxx * r11 + cxx * r21, q22 = sxx * r12 + cxx * r22;
    const m = X.m;
    m[0] = cz * r00 - sz * q10; m[1] = cz * r01 - sz * q11; m[2] = cz * r02 - sz * q12;
    m[3] = sz * r00 + cz * q10; m[4] = sz * r01 + cz * q11; m[5] = sz * r02 + cz * q12;
    m[6] = q20; m[7] = q21; m[8] = q22;
  }

  _step(dt, now) {
    const { N, px, py, pz, vx, vy, vz, ax, ay, az, br, tx, ty, tz, jx, jy, jz, u, w, ts, bb, kk, sz, sd, shade, al, rl, kind, ap, slot, slots, out, _f } = this;

    let begun = false;
    for (const rec of slots) if (rec && !rec.started && now >= rec.t0) { rec.started = true; begun = true; }
    if (begun) this._rebalance();                      // пришло время новой фигуры — песок перетекает к ней
    for (const rec of slots) {
      if (!rec) continue;
      rec.level += (rec.levelT - rec.level) * Math.min(1, dt * 5);
      rec.role += (rec.roleT - rec.role) * Math.min(1, dt * 4);
      const pq = now - rec.popAt;
      rec.popS = pq >= 0 && pq < 0.8 && !this.still ? 1 + 0.07 * Math.sin(pq / 0.8 * Math.PI) : 1;        // вышел на сцену — на миг подался к зрителю
      if (rec.xf) this._xform(rec, now);
      if (rec.live) {                                            // форма, меняющаяся во времени: формула или фигура на костях
        const L = rec.live, t = Math.max(0, now - rec.t0), ix = rec.idx, pt = this.pt;
        if (L.frame) L.frame(t);
        // формулу считаем один раз на точку, а не на каждую песчинку: на одной точке их бывает несколько (слои)
        const n = rec.n | 0;
        if (!rec._lc || rec._lc.length !== n * 3) { rec._lc = new Float32Array(n * 3); rec._ls = new Float64Array(n); }
        const lc = rec._lc, ls = rec._ls;
        for (let j = 0; j < ix.length; j++) {
          const i = ix[j];
          if (kind[i] !== 1 || slot[i] !== rec.slot) continue;
          const p = pt[i], q = p * 3;
          if (p >= 0 && p < n) {
            if (ls[p] !== now) { L.eval(p, t, _f); lc[q] = _f[0]; lc[q + 1] = _f[1]; lc[q + 2] = _f[2]; ls[p] = now; }
            tx[i] = lc[q]; ty[i] = lc[q + 1]; tz[i] = lc[q + 2];
          } else { L.eval(p, t, _f); tx[i] = _f[0]; ty[i] = _f[1]; tz[i] = _f[2]; }
        }
      }
    }
    const busyT = this.byId.size > 0 ? 1 : 0;
    this.busy += (busyT - this.busy) * Math.min(1, dt * 2.2);

    // Шар — дом всего песка: в покое и пока модель думает, весь свободный песок живёт в нём,
    // из него рождаются фигуры и в него же возвращаются.
    this.thinkLv += ((this.thinkOn ? 1 : 0) - this.thinkLv) * Math.min(1, dt * 2.5);
    this.searchLv += ((this.thinkOn && this.thinkMode === 'search' ? 1 : 0) - this.searchLv) * Math.min(1, dt * 3);
    const tl = this.thinkLv;
    const R = 10 * (1 + 0.022 * Math.sin(now * 1.2) + 0.03 * tl * Math.sin(now * 3.1));     // спокойное дыхание
    this.flowA += dt * (0.16 + 0.55 * tl);                                                   // течение по поверхности
    // Жидкая поверхность, как у парящей капли: четыре медленных волны-вздутия, их направления плавно поворачиваются.
    const lq = 1 + 0.6 * tl, lw = 1 + 1.2 * tl;
    const W = this._lq || (this._lq = new Float32Array(20));
    for (let k = 0; k < 4; k++) {
      const a1 = now * (0.11 + 0.05 * k) + k * 1.7, a2 = now * (0.07 + 0.04 * k) + k * 2.3, f = 1.6 + 0.55 * k;
      W[k * 5] = Math.cos(a1) * Math.cos(a2) * f; W[k * 5 + 1] = Math.sin(a2) * f; W[k * 5 + 2] = Math.sin(a1) * Math.cos(a2) * f;
      W[k * 5 + 3] = (0.075 - 0.014 * k) * lq; W[k * 5 + 4] = now * (0.55 + 0.17 * k) * lw + k * 0.9;
    }
    // парение: шар медленно дрейфует в воздухе
    const fx = 1.5 * Math.sin(now * 0.23) + 0.6 * Math.sin(now * 0.51 + 1.3), fy = 1.5 + 1.1 * Math.sin(now * 0.31 + 1), fz = 2.2 * Math.sin(now * 0.19 + 0.4);
    // ── стая: общая форма на этот кадр ──
    this.flockLv += ((this.flockEnd > now ? 1 : 0) - this.flockLv) * Math.min(1, dt * (this.flockEnd > now ? 6 : 1.4));
    const FL = this.flockLv;
    let Fsx = 0, Fsy = 0, Fsz = 0, Ftw = 0, Fbend = 0, Fbk = 0, Fbw = 0, Fcy = 1, Fsy2 = 0, Fcp = 1, Fsp = 0, Fcx = 0, Fcyy = 0, Fcz = 0, Ft = 0;
    if (FL > 0.004) {
      const t = (now - this.flockT0) * 1.7 + this.flockSeed, S = 15;      // форма меняется быстро: за полёт стая успевает несколько раз перестроиться
      Ft = t;
      Fsx = S * (2.1 + 0.9 * Math.sin(t * 0.83));               // тянется в ленту и сжимается
      Fsy = S * (0.26 + 0.18 * Math.sin(t * 1.21 + 1.3));         // то тонкий лист, то плотный ком
      Fsz = S * (0.75 + 0.5 * Math.sin(t * 0.67 + 2.1));
      Ftw = 1.9 * Math.sin(t * 0.55 + 0.4);                      // закручивается вдоль длины
      Fbend = S * (0.5 + 0.3 * Math.sin(t * 0.9)); Fbk = 2.1 + 0.6 * Math.sin(t * 0.37); Fbw = 1.7 * t;   // по стае идёт изгиб
      const yw = 0.25 * t + 0.6 * Math.sin(t * 0.31), pt = 0.55 + 0.75 * Math.sin(t * 0.47);   // лист то разворачивается к зрителю, то встаёт ребром
      Fcy = Math.cos(yw); Fsy2 = Math.sin(yw); Fcp = Math.cos(pt); Fsp = Math.sin(pt);
      Fcx = 11 * Math.sin(t * 0.52); Fcyy = 1.5 + 4 * Math.sin(t * 0.71 + 0.6); Fcz = 6 * Math.sin(t * 0.43 + 1);   // парит по кривой
    }
    const rip = 0, rct = Math.cos(1.18), rst = Math.sin(1.18), rzc = Math.cos(0.32), rzs = Math.sin(0.32);
    const rct2 = Math.cos(-1.02), rst2 = Math.sin(-1.02), rzc2 = Math.cos(-0.62), rzs2 = Math.sin(-0.62);
    const amp = 0.07 + 0.08 * tl, bRole = (this.theme.ball ?? 0.55) + 0.3 * tl + 0.15 * this.searchLv, backA = this.theme.back ?? 0.45, thTint = 0;
    const ct = Math.cos(0.38), st = Math.sin(0.38), top = CY - 2;
    const aK = Math.min(1, dt * 7), rK = Math.min(1, dt * 5);

    const fade = this._fade(now);                                // «меньше движения»: смена слайда растворением
    for (let i = 0; i < N; i++) {
      let k = kind[i];
      const waiting = k !== 0 && now < ts[i] && fade !== 'dark';  // назначена в фигуру, но её очередь ещё не пришла (в темноте очереди нет)
      if (waiting) k = 0;
      let gx = 0, gy = 0, gz = 0, ks = 0, cs = 0, aT = 0, rT = 0, move = true;

      if (k === 0) {
        if (!waiting && now < ts[i]) {
          move = false; aT = al[i]; rT = rl[i];                  // только что отпущена — ещё миг держит форму
        } else {
          {
            // оболочка: песок течёт полосами — у экватора быстрее, у полюсов медленнее, как атмосфера планеты
            const lat = ay[i], fl = this.flowA * (0.55 + 0.9 * (1 - lat * lat)), cf = fcos(fl), sf = fsin(fl);
            const xb = ax[i] * cf + az[i] * sf, dz = az[i] * cf - ax[i] * sf;
            const yb = lat * ct - dz * st, zb = lat * st + dz * ct;
            const def = W[3] * fsin(xb * W[0] + yb * W[1] + zb * W[2] + W[4]) + W[8] * fsin(xb * W[5] + yb * W[6] + zb * W[7] + W[9])
              + W[13] * fsin(xb * W[10] + yb * W[11] + zb * W[12] + W[14]) + W[18] * fsin(xb * W[15] + yb * W[16] + zb * W[17] + W[19]);
            const rr = R * br[i] * (1 + def);                     // вязкие вздутия плывут по шару — он перетекает, как жидкость
            gx = fx + xb * rr; gy = fy + yb * rr; gz = fz + zb * rr;
            ks = 9; cs = 5.2;
            // свет сверху-слева-спереди и тонкий светящийся ободок по краю
            const lam = Math.max(0, -0.48 * xb + 0.62 * yb + 0.62 * zb), rim = (1 - Math.abs(zb)) ** 3 * 0.28;
            aT = (0.22 + 0.78 * lam + rim) * (zb < -0.15 ? backA : 1);
            rT = bRole;
            if (FL > 0.004) {
              // место песчинки в стае: её точка в шаре, растянутая, закрученная и изогнутая общей формой стаи
              const rb = 0.3 + 0.7 * br[i];
              let lx = ax[i] * rb, ly = ay[i] * rb, lz = az[i] * rb;
              lx += 0.15 * fsin(lx * 7 - Ft * 4.2); lz += 0.12 * fsin(lz * 6 + Ft * 3.1);   // волны плотности бегут по стае — в ней видны сгустки и разрежения
              const ta = Ftw * lx, tc = fcos(ta), tsn = fsin(ta);
              const ly2 = ly * tc - lz * tsn, lz2 = ly * tsn + lz * tc;
              const X = lx * Fsx, Y = ly2 * Fsy + Fbend * fsin(lx * Fbk + Fbw), Z = lz2 * Fsz + Fbend * 0.7 * fsin(lx * 1.7 - Fbw * 0.8);   // лист изгибается и складывается
              const X2 = X * Fcy + Z * Fsy2, Z2 = Z * Fcy - X * Fsy2;
              const Y2 = Y * Fcp - Z2 * Fsp, Z3 = Y * Fsp + Z2 * Fcp;
              const s = sd[i], wb = 1.1;                                 // каждая «птица» рыскает сама по себе — края стаи мягкие
              const qx = Fcx + X2 + fsin(now * 2.3 + s) * wb, qy = Fcyy + Y2 + fcos(now * 1.9 + s * 1.3) * wb, qz = Fcz + Z3 + fsin(now * 1.6 + s * 0.7) * wb;
              gx += (qx - gx) * FL; gy += (qy - gy) * FL; gz += (qz - gz) * FL;
              ks += (6 - ks) * FL; cs += (3.6 - cs) * FL;              // мягкая пружина: песчинки догоняют стаю с запаздыванием
              aT += (0.55 + 0.25 * fsin(s * 7.1) - aT) * FL;      // полупрозрачнее: где «птиц» гуще, стая темнее и плотнее
            }
          }
        }
      } else if (k === 1) {
        const e = slots[slot[i]], X = e.xf;
        ks = kk[i];
        aT = bb[i] * e.level; rT = e.role;
        if (X) {
          if (e.warpX || e.warpY) { px[i] += e.warpX; py[i] += e.warpY; }
          const m = X.m, lx = (tx[i] + jx[i]) * X.sc * X.kx, ly = (ty[i] + jy[i]) * X.sc * X.ky, lz = (tz[i] + jz[i]) * X.sc;
          gx = X.px + m[0] * lx + m[1] * ly + m[2] * lz;
          gy = X.py + m[3] * lx + m[4] * ly + m[5] * lz;
          gz = X.pz + m[6] * lx + m[7] * ly + m[8] * lz;
          if (X.lit) {
            // Свет сверху-слева-спереди: грани, повёрнутые к нему, плотные, отвернувшиеся — прозрачные. Так читается объём.
            let nx = tx[i], ny = ty[i], nz = tz[i];
            if (X.lit === 2) {                                   // гранёное тело: нормаль — по ближайшей грани
              const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
              if (ax >= ay && ax >= az) { ny = 0; nz = 0; } else if (ay >= az) { nx = 0; nz = 0; } else { nx = 0; ny = 0; }
            }
            const nl = Math.hypot(nx, ny, nz) || 1;
            const wx = (m[0] * nx + m[1] * ny + m[2] * nz) / nl, wy = (m[3] * nx + m[4] * ny + m[5] * nz) / nl, wz = (m[6] * nx + m[7] * ny + m[8] * nz) / nl;
            const lam = Math.max(0, wx * -0.45 + wy * 0.55 + wz * 0.7);
            aT *= (0.2 + 0.8 * lam) * (wz < -0.15 ? 0.55 : 1);
          } else if (X.shade) aT *= 0.42 + 0.58 * Math.min(1, Math.max(0, 0.5 + 0.5 * (gz - X.pz) / X.R));   // дальняя сторона прозрачнее
          ks += 22;
        } else {
          const s = sd[i];
          gx = tx[i] + jx[i] + fsin(now * 1.3 + s * 3.1) * 0.07;     // каждая песчинка чуть дрожит на месте
          gy = ty[i] + jy[i] + fcos(now * 1.1 + s * 2.3) * 0.07;
          gz = tz[i] + jz[i];
          if (e.popS !== 1) { gx = e.cx + (gx - e.cx) * e.popS; gy = e.cy + (gy - e.cy) * e.popS; }
          const a = ap[i];
          if (a) {
            const q = now - ts[i];
            if (a === 1) { if (q < 0.3) { gy = top; gx += fsin(s) * 1.5; ks = 26; } else ap[i] = 0; }
            else if (q < 0.9) {
              const f = 1 - q / 0.9, ang = f * f * 2.8 * e.dir, rr = 1 + f * 0.9;
              const dx = gx - e.cx, dy = gy - e.cy, c = fcos(ang), sn = fsin(ang);
              gx = e.cx + (dx * c - dy * sn) * rr; gy = e.cy + (dx * sn + dy * c) * rr;
            } else ap[i] = 0;
          }
        }
        field(gx, gy, now, _f); gx += _f[0]; gy += _f[1]; gz += _f[2];
        cs = Math.sqrt(ks) * 1.66;
      } else if (k === 2) {
        const e = slots[slot[i]], f = e.flow, tab = f.tab;
        const age = now - e.t0, sg = Math.floor(u[i]);
        let uu = u[i] - sg + age * f.rate;                       // положение вдоль своей дорожки, 0…1
        uu -= Math.floor(uu);
        const fi = sg * f.np + uu * (f.np - 1), i0 = fi | 0, fr = fi - i0, o = i0 * 3;
        const lx = tab[o] + (tab[o + 3] - tab[o]) * fr, ly = tab[o + 1] + (tab[o + 4] - tab[o + 1]) * fr, lz = tab[o + 2] + (tab[o + 5] - tab[o + 2]) * fr;
        const X = e.xf;
        if (X) {
          const m = X.m;
          gx = X.px + m[0] * lx + m[1] * ly + m[2] * lz; gy = X.py + m[3] * lx + m[4] * ly + m[5] * lz; gz = X.pz + m[6] * lx + m[7] * ly + m[8] * lz;
        } else { gx = lx + jx[i]; gy = ly + jy[i]; gz = lz + jz[i]; }
        field(gx, gy, now, _f); gx += _f[0]; gy += _f[1]; gz += _f[2];
        ks = 80; cs = 15;
        rT = e.role;
        if (f.steady) aT = e.level;
        else {
          const edge = Math.min(1, uu * 14, (1 - uu) * 14);
          const wv = 0.5 + 0.5 * fcos(6.2832 * (uu * f.waves - age * 0.9));   // бегущий сгусток
          if (f.mode === 1) aT = edge * e.level * (0.8 + 0.2 * wv);                     // поток: ровная лента
          else if (f.mode === 2) {                                                    // капли: сгустки едут вместе с песком
            const dr = 0.5 + 0.5 * fcos(6.2832 * (uu - age * f.rate) * f.waves);
            aT = edge * e.level * (0.06 + 0.94 * dr ** 10);
          } else aT = edge * (0.45 + 0.55 * wv * wv) * e.level;
          if (uu < f.rate * dt * 1.05) { px[i] = gx; py[i] = gy; pz[i] = gz; vx[i] = vy[i] = vz[i] = 0; al[i] = 0; }
        }
      } else if (k === 5) {
        // излучатель: место песчинки считается по формуле полёта — без накопления ошибок и почти даром
        const e = slots[slot[i]], E = e.emit, X = e.xf;
        let ph = u[i] + (now - e.t0) / E.life; ph -= Math.floor(ph);
        const a = ph * E.life, sp = tx[i];
        gx = E.x0 + (E.x1 - E.x0) * sp + (E.vx + ty[i] * E.sp) * a + (X ? X.px - X.cx : 0);
        gy = E.y0 + (E.y1 - E.y0) * sp + (E.vy + tz[i] * E.sp) * a - 0.5 * E.g * a * a + (X ? X.py - X.cy : 0);
        gz = jz[i] * E.depth * (1 + a);
        let vis = Math.min(1, ph * 14, (1 - ph) / E.fade);
        if (E.floor != null && gy < E.floor) { gy = E.floor; vis = 0; }      // долетела до преграды — исчезает до нового рождения
        ks = 90; cs = 16;
        aT = vis * bb[i] * e.level; rT = e.role;
        if (ph < dt / E.life * 1.05) { px[i] = gx; py[i] = gy; pz[i] = gz; vx[i] = vy[i] = vz[i] = 0; al[i] = 0; }
      } else if (k === 4) {
        const e = slots[slot[i]], sw = e.swarm, rr = u[i], s = sd[i];
        if (sw.orbit) {
          const a = tx[i] + (now - e.t0) * 1.5 / (0.4 + rr / sw.R * 1.6);
          gx = sw.cx + rr * fcos(a); gy = sw.cy + rr * fsin(a); gz = fsin(a + s) * rr * 0.12;
        } else {
          const wob = 0.35 + sw.R * 0.07;
          gx = sw.cx + rr * fcos(tx[i]) + fsin(now * 1.1 + s) * wob + fsin(now * 0.37 + s * 1.9) * wob;
          gy = sw.cy + rr * fsin(tx[i]) + fcos(now * 0.9 + s * 1.7) * wob + fcos(now * 0.41 + s * 0.6) * wob;
          gz = fsin(now * 0.6 + s) * 0.9;
        }
        field(gx, gy, now, _f); gx += _f[0]; gy += _f[1]; gz += _f[2];
        ks = 12; cs = 5.5;
        aT = bb[i] * e.level; rT = e.role;
      } else {
        move = false; aT = al[i]; rT = rl[i];                    // неизвестный вид — песчинка просто стоит
      }

      if (fade === 'hold') { vx[i] = vy[i] = vz[i] = 0; move = false; }
      else if (fade === 'dark' && k !== 0 && move) { px[i] = gx; py[i] = gy; pz[i] = gz; vx[i] = vy[i] = vz[i] = 0; ap[i] = 0; al[i] = aT; move = false; }
      if (move) {
        vx[i] += ((gx - px[i]) * ks - vx[i] * cs) * dt;
        vy[i] += ((gy - py[i]) * ks - vy[i] * cs) * dt;
        vz[i] += ((gz - pz[i]) * ks - vz[i] * cs) * dt;
        px[i] += vx[i] * dt; py[i] += vy[i] * dt; pz[i] += vz[i] * dt;
        if (px[i] !== px[i] || py[i] !== py[i] || pz[i] !== pz[i]) {
          px[i] = gx === gx ? gx : 0; py[i] = gy === gy ? gy : 0; pz[i] = gz === gz ? gz : 0; vx[i] = vy[i] = vz[i] = 0;
        }
      }
      al[i] += (aT - al[i]) * aK;
      rl[i] += (rT - rl[i]) * rK;

      const o = i * 7;
      out[o] = px[i]; out[o + 1] = py[i]; out[o + 2] = pz[i];
      out[o + 3] = sz[i]; out[o + 4] = al[i]; out[o + 5] = rl[i]; out[o + 6] = shade[i];
    }

    if (this._warped) { this._warped = false; for (const rec of slots) if (rec) { rec.warpX = 0; rec.warpY = 0; } }
    const m = this.mouse;
    m.x += (m.tx - m.x) * Math.min(1, dt * 2.5);
    m.y += (m.ty - m.y) * Math.min(1, dt * 2.5);
    // Камера чуть покачивается и следует за указателем; те же углы получает слой надписей.
    this.calm += ((this.byId.size > 0 ? 0.5 : 1) - this.calm) * Math.min(1, dt * 2);
    this.orbitK += ((this.byId.size > 0 ? 0 : 1) - this.orbitK) * Math.min(1, dt * 0.8);
    const C = this.cam, CT = this.camT, CV = this.camV, kc = this.camK, h = Math.min(dt, 0.033);
    for (const key in C) {                                       // критически задемпфированная пружина: плавный разгон и мягкая остановка
      CV[key] += ((CT[key] - C[key]) * kc * kc - 2 * kc * CV[key]) * h;
      C[key] += CV[key] * h;
    }
    const hand = this.still || this.camLock ? 0 : 1 / Math.sqrt(C.zoom);         // на крупном плане «ручная камера» спокойнее; «меньше движения» — совсем без неё
    this.yaw = C.yaw + (this.still || this.camLock ? 0 : this.drift * 0.13 * Math.sin(now * 0.33)) + ((Math.sin(now * 0.11) * 0.04 + m.x * 0.06) * this.calm + this.orbitK * 0.22 * Math.sin(now * 0.07)) * hand;
    this.pitch = C.pitch + ((Math.cos(now * 0.09) * 0.018 - m.y * 0.035) * this.calm + this.orbitK * 0.08 * Math.sin(now * 0.053)) * hand;
    if (fade === 'dark') for (const key in C) { C[key] = CT[key]; CV[key] = 0; }   // кадр погас — камера сразу на новом плане
  }

  _draw() {
    const gl = this.gl, c = this.canvas, T = this.theme;
    gl.viewport(0, 0, gl.drawingBufferWidth || c.width, gl.drawingBufferHeight || c.height);   // буфер бывает меньше запрошенного холста

    gl.disable(gl.BLEND);
    gl.useProgram(this.bgProg);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.bgBuf);
    gl.enableVertexAttribArray(0);
    gl.disableVertexAttribArray(1);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.uniform2f(this.bgU.res, c.width, c.height);
    gl.uniform3fv(this.bgU.top, T.top); gl.uniform3fv(this.bgU.mid, T.mid); gl.uniform3fv(this.bgU.low, T.low);
    gl.uniform1f(this.bgU.glow, T.glow);
    gl.uniform1f(this.bgU.stars, T.stars || 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buf);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.out);
    gl.enableVertexAttribArray(0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 28, 12);
    const U = this.uni;
    gl.uniform2f(U.rot, this.yaw, this.pitch);
    gl.uniform2f(U.scale, 2 / 100, 2 / 56.25);
    gl.uniform1f(U.camD, CAM_D);
    gl.uniform1f(U.D, CAM_D / this.cam.zoom);
    gl.uniform3f(U.tgt, this.cam.x, this.cam.y, this.cam.z);
    gl.uniform1f(U.base, this.base);
    gl.uniform1f(U.fade, this.fadeK);
    gl.uniform3fv(U.haze, T.haze);
    gl.uniform3fv(U.sandA, T.sandA); gl.uniform3fv(U.sandB, T.sandB); gl.uniform3fv(U.sandC, T.sandC);
    gl.uniform3fv(U.fig, T.fig); gl.uniform3fv(U.hot, T.hot);
    gl.drawArrays(gl.POINTS, 0, this.N);
  }
}
