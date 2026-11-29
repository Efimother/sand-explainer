// Анимированные фигуры из песка на «костях». Каждая песчинка привязана к кости (бедро, голень, крыло, колесо…)
// и хранит своё место относительно неё; каждый кадр по простым формулам движения считается положение костей,
// а песчинки идут за ними. Оси фигуры: x — вперёд, y — вверх, z — к зрителю; размер нормирован (рост человека ≈ 2).
// rig: { n, dens: Float32Array, frame(t), eval(p, out), yaw }

const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);

/** Набор точек, привязанных к костям: [кость, вдоль кости, поперёк, глубина, плотность]. */
class Cloud {
  constructor(k) { this.k = k; this.b = []; this.a = []; this.p = []; this.z = []; this.d = []; }
  add(bone, a, p, z, d = 1) { this.b.push(bone); this.a.push(a); this.p.push(p); this.z.push(z); this.d.push(d); }
  /** Объёмная конечность: точки на поверхности сужающегося цилиндра вдоль кости. rz — во сколько раз шире в глубину. */
  limb(bone, len, r0, r1, n, zc = 0, d = 1, rz = 1) {
    for (let i = 0, m = Math.round(n * this.k); i < m; i++) {
      const u = Math.random(), al = rnd(0, TAU), r = r0 + (r1 - r0) * u;
      this.add(bone, u * len, r * Math.cos(al), zc + r * Math.sin(al) * rz, d);
    }
  }
  ball(bone, r, n, a0 = 0, zc = 0, d = 1, sx = 1, sy = 1) {
    for (let i = 0, m = Math.round(n * this.k); i < m; i++) {
      const y = 1 - 2 * (i + 0.5) / m, q = Math.sqrt(1 - y * y), al = i * 2.399963;
      this.add(bone, a0 + r * y * sy, r * q * Math.cos(al) * sx, zc + r * q * Math.sin(al), d);
    }
  }
  get n() { return this.b.length; }
}

// ───────── человек: идёт, бежит, стоит, машет ─────────

function human(action, k) {
  const C = new Cloud(k);
  const [TORSO, HEAD, THL, SHL, FTL, THR, SHR, FTR, UAL, FAL, UAR, FAR, GROUND] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const TH = 0.46, SH = 0.46, UA = 0.33, FA = 0.31, TR = 0.56, ZL = 0.115, ZA = 0.21;
  C.limb(TORSO, TR, 0.105, 0.125, 330, 0, 1, 1.65);          // туловище: узкое сбоку, широкое в плечах (по глубине)
  C.ball(TORSO, 0.13, 70, 0.0, 0, 1, 0.95, 0.7);            // таз
  C.ball(HEAD, 0.17, 230);
  for (const [th, sh, ft, z, d] of [[THL, SHL, FTL, ZL, 1], [THR, SHR, FTR, -ZL, 0.72]]) {
    C.limb(th, TH, 0.088, 0.066, 150, z, d);
    C.limb(sh, SH, 0.064, 0.044, 125, z, d);
    C.limb(ft, 0.2, 0.045, 0.03, 45, z, d);
  }
  for (const [ua, fa, z, d] of [[UAL, FAL, ZA, 1], [UAR, FAR, -ZA, 0.72]]) {
    C.limb(ua, UA, 0.056, 0.046, 90, z, d);
    C.limb(fa, FA, 0.045, 0.034, 80, z, d);
    C.ball(fa, 0.05, 22, FA + 0.03, z, d);                   // кисть
  }
  const groundX = [];
  for (let i = 0, m = Math.round(110 * k); i < m; i++) { groundX.push(rnd(-1.5, 1.5)); C.add(GROUND, 0, rnd(-0.02, 0.02), rnd(-0.28, 0.28), 0.7); }

  // Положение каждой кости в этот миг: начало (ox, oy) и единичное направление (dx, dy).
  const O = new Float32Array(13 * 4);
  const set = (bone, x, y, dx, dy) => { const o = bone * 4; O[o] = x; O[o + 1] = y; O[o + 2] = dx; O[o + 3] = dy; };
  const down = a => [Math.sin(a), -Math.cos(a)];             // направление «вниз», отклонённое вперёд на угол a
  const run = action === 'run', still = action === 'stand' || action === 'wave';
  const W = run ? 9.5 : 5.4;                                 // темп шага
  const A = still ? 0 : run ? 0.85 : 0.5, F0 = run ? 0.35 : 0.12, F1 = still ? 0 : run ? 1.55 : 0.95;
  const B = still ? 0.04 : run ? 0.95 : 0.55, E0 = run ? 1.35 : 0.22, lean = still ? 0.02 : run ? 0.24 : 0.07;
  let groundShift = 0;
  const speed = still ? 0 : run ? 3.4 : 1.35;

  function frame(t) {
    const ph = t * W;
    const bob = still ? 0.012 * Math.sin(t * 1.6) : (run ? 0.07 : 0.035) * Math.cos(2 * ph);
    const tx = Math.sin(lean), ty = Math.cos(lean);
    const hx = 0, hy = -0.05 + bob;
    set(TORSO, hx, hy, tx, ty);
    set(HEAD, hx + tx * (TR + 0.2), hy + ty * (TR + 0.2), tx, ty);
    [[THL, SHL, FTL, 0], [THR, SHR, FTR, Math.PI]].forEach(([th, sh, ft, off]) => {
      const p = ph + off;
      const a1 = A * Math.sin(p), flex = F0 + F1 * Math.max(0, Math.cos(p)) ** 1.3;   // колено сгибается в переносе
      const [d1x, d1y] = down(a1), [d2x, d2y] = down(a1 - flex);
      const kx = hx + d1x * TH, ky = hy + d1y * TH, ax = kx + d2x * SH, ay = ky + d2y * SH;
      set(th, hx, hy, d1x, d1y); set(sh, kx, ky, d2x, d2y);
      const fa = (a1 - flex) * 0.55;                         // стопа почти горизонтальна, чуть следует за голенью
      set(ft, ax, ay, Math.cos(fa), Math.sin(fa) - 0.05);
    });
    const sx = hx + tx * (TR - 0.06), sy = hy + ty * (TR - 0.06);
    [[UAL, FAL, 0], [UAR, FAR, Math.PI]].forEach(([ua, fa, off], side) => {
      const p = ph + off;
      let b1 = -B * Math.sin(p) + (still ? Math.sin(t * 1.3 + side) * 0.03 : 0), e = E0 + (still ? 0.1 : 0.32 * Math.max(0, -Math.sin(p)));
      if (action === 'wave' && side === 0) { b1 = 2.55 + Math.sin(t * 1.1) * 0.06; e = 0.55 + Math.sin(t * 7) * 0.5; }   // ближняя рука машет
      const [d1x, d1y] = down(b1), [d2x, d2y] = down(b1 + e);
      set(ua, sx, sy, d1x, d1y); set(fa, sx + d1x * UA, sy + d1y * UA, d2x, d2y);
    });
    groundShift = t * speed;
  }

  function evalAt(p, out) {
    const b = C.b[p];
    if (b === GROUND) {                                      // земля бежит назад под ногами
      let gx = groundX[p - (C.n - groundX.length)] - groundShift;
      gx = ((gx + 1.5) % 3 + 3) % 3 - 1.5;
      out[0] = gx; out[1] = -1.02 + C.p[p]; out[2] = C.z[p] + 0.0;
      return;
    }
    const o = b * 4, a = C.a[p], q = C.p[p];
    out[0] = O[o] + a * O[o + 2] + q * O[o + 3];
    out[1] = O[o + 1] + a * O[o + 3] - q * O[o + 2];
    out[2] = C.z[p];
  }
  return { n: C.n, dens: Float32Array.from(C.d), frame, eval: evalAt, yaw: 0.42 };
}

// ───────── птица: машет крыльями ─────────

function bird(action, k) {
  const C = new Cloud(k);
  const [BODY, WL, WR] = [0, 1, 2];
  C.ball(BODY, 0.2, 260, 0, 0, 1, 1, 2.6);                   // тело-веретено вдоль x (вдоль кости)
  C.ball(BODY, 0.13, 110, 0.55, 0, 1);                       // голова
  C.limb(BODY, 0.2, 0.035, 0.005, 26, 0, 1);                 // клюв — дальше подвинем
  for (let i = C.n - Math.round(26 * k); i < C.n; i++) C.a[i] += 0.66;
  for (let i = 0, m = Math.round(70 * k); i < m; i++) { const u = Math.random(); C.add(BODY, -0.5 - u * 0.4, rnd(-0.02, 0.02), rnd(-1, 1) * (0.04 + u * 0.16), 0.9); }   // хвост
  for (const [w, d] of [[WL, 1], [WR, 0.8]]) {
    for (let i = 0, m = Math.round(330 * k); i < m; i++) {
      const s = Math.sqrt(Math.random()), chord = (1 - s * 0.82) * 0.34;     // крыло сужается к концу
      C.add(w, s * 0.95, rnd(-0.5, 0.5) * chord + 0.05 - s * 0.16, 0, d);
    }
  }
  let ang = 0, bob = 0;
  const frame = t => { const f = Math.sin(t * 7.2); ang = 0.15 + f * 0.85; bob = -f * 0.07; };
  function evalAt(p, out) {
    const b = C.b[p], a = C.a[p], q = C.p[p];
    if (b === BODY) { out[0] = a; out[1] = q + bob; out[2] = C.z[p]; return; }
    const side = b === WL ? 1 : -1, bend = ang * (0.6 + 0.55 * a);          // конец крыла отстаёт — оно гнётся
    out[0] = q; out[1] = Math.sin(bend) * a + bob + 0.05; out[2] = side * (0.12 + Math.cos(bend) * a);
  }
  return { n: C.n, dens: Float32Array.from(C.d), frame, eval: evalAt, yaw: 0.75, tiltX: 0.2 };
}

// ───────── машина: едет, колёса крутятся ─────────

function car(action, k) {
  const C = new Cloud(k);
  const [BODY, WHEEL, GROUND] = [0, 1, 2];
  const HW = 0.44, R = 0.2;
  const side = [[-1, -0.1], [-1, 0.14], [-0.62, 0.2], [-0.36, 0.5], [0.3, 0.5], [0.62, 0.22], [0.98, 0.14], [1, -0.1], [-1, -0.1]];
  const seg = (x0, y0, z0, x1, y1, z1, n, d = 1) => { for (let i = 0, m = Math.round(n * k); i <= m; i++) { const t = i / m; C.add(BODY, x0 + (x1 - x0) * t + rnd(-0.008, 0.008), y0 + (y1 - y0) * t + rnd(-0.008, 0.008), z0 + (z1 - z0) * t, d); } };
  for (let i = 1; i < side.length; i++) {
    const [x0, y0] = side[i - 1], [x1, y1] = side[i], len = Math.hypot(x1 - x0, y1 - y0);
    for (const z of [HW, -HW]) seg(x0, y0, z, x1, y1, z, len * 60, z > 0 ? 1 : 0.7);
    seg(x1, y1, HW, x1, y1, -HW, 34, 0.75);                  // поперечные рёбра кузова
    for (let j = 0, m = Math.round(len * 150 * k); j < m; j++) { const t = Math.random(); C.add(BODY, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, rnd(-HW, HW), 0.4); }   // крыша и борта «пылью»
  }
  const wheels = [];
  for (const wx of [-0.6, 0.62]) for (const wz of [HW, -HW]) {
    const d = wz > 0 ? 1 : 0.7, start = C.n;
    for (let i = 0, m = Math.round(70 * k); i < m; i++) { const a = (i / m) * TAU; C.add(WHEEL, a, R + rnd(-0.012, 0.012), wz, d); }
    for (let s = 0; s < 5; s++) for (let i = 0, m = Math.round(9 * k); i < m; i++) C.add(WHEEL, (s / 5) * TAU, (i / m) * R, wz, d * 0.9);   // спицы
    wheels.push({ start, end: C.n, wx });
  }
  const groundX = [], g0 = C.n;
  for (let i = 0, m = Math.round(120 * k); i < m; i++) { groundX.push(rnd(-1.7, 1.7)); C.add(GROUND, 0, rnd(-0.015, 0.015), rnd(-0.6, 0.6), 0.7); }
  const wheelOf = new Int8Array(C.n).fill(-1);
  wheels.forEach((w, i) => { for (let p = w.start; p < w.end; p++) wheelOf[p] = i; });
  let roll = 0, shift = 0, bob = 0;
  const frame = t => { shift = t * 2.6; roll = -shift / R; bob = Math.sin(t * 9) * 0.012; };
  function evalAt(p, out) {
    const b = C.b[p];
    if (b === BODY) { out[0] = C.a[p]; out[1] = C.p[p] + bob; out[2] = C.z[p]; }
    else if (b === WHEEL) { const a = C.a[p] + roll, r = C.p[p]; out[0] = wheels[wheelOf[p]].wx + r * Math.cos(a); out[1] = -0.12 + r * Math.sin(a); out[2] = C.z[p]; }
    else { let gx = groundX[p - g0] - shift; gx = ((gx + 1.7) % 3.4 + 3.4) % 3.4 - 1.7; out[0] = gx; out[1] = -0.335 + C.p[p]; out[2] = C.z[p]; }
  }
  return { n: C.n, dens: Float32Array.from(C.d), frame, eval: evalAt, yaw: 0.5, tiltX: 0.16, lift: 0.1 };
}

// ───────── собака (и любое четвероногое): бежит галопом, идёт рысью, стоит ─────────

function dog(action, k) {
  const C = new Cloud(k);
  const [BODY, NECK, HEAD, TAIL, GROUND] = [0, 1, 2, 3, 16];
  // ноги: [бедро/плечо, голень/предплечье, лапа, где крепится вдоль тела, глубина, плотность, сдвиг фазы в галопе, в рыси]
  const LEGS = [
    [4, 5, 6, 0.04, 0.15, 1, 0, 0],                 // задняя ближняя
    [7, 8, 9, 0.04, -0.15, 0.7, 0.5, Math.PI],      // задняя дальняя
    [10, 11, 12, 0.9, 0.15, 1, Math.PI - 0.35, Math.PI],   // передняя ближняя
    [13, 14, 15, 0.9, -0.15, 0.7, Math.PI + 0.3, 0],       // передняя дальняя
  ];
  const BL = 0.94, UP = 0.46, LOW = 0.46, NK = 0.36;
  C.limb(BODY, BL, 0.15, 0.225, 430, 0, 1, 0.85);      // поджарый: талия уже груди
  C.ball(BODY, 0.17, 90, 0.03, 0, 1, 0.9, 0.9);              // круп
  C.ball(BODY, 0.235, 130, BL - 0.04, 0, 1, 0.9, 0.9);       // грудь
  C.limb(NECK, NK, 0.15, 0.105, 120, 0, 1, 0.8);
  C.ball(HEAD, 0.155, 150, 0.02);
  C.limb(HEAD, 0.27, 0.09, 0.05, 80, 0, 1, 0.8);             // морда — сдвигаем вперёд
  for (let i = C.n - Math.round(80 * k); i < C.n; i++) C.a[i] += 0.1;
  for (const z of [0.1, -0.1]) for (let i = 0, m = Math.round(34 * k); i < m; i++) { const u = Math.random(); C.add(HEAD, -0.06 - u * 0.1, 0.1 + u * 0.17, z + rnd(-0.02, 0.02), z > 0 ? 1 : 0.7); }   // уши, откинутые назад
  C.limb(TAIL, 0.5, 0.05, 0.015, 60);
  for (const [up, low, paw, , z, d] of LEGS) {
    C.limb(up, UP, 0.078, 0.05, 115, z, d);
    C.limb(low, LOW, 0.046, 0.032, 85, z, d);
    C.limb(paw, 0.13, 0.042, 0.03, 30, z, d);
  }
  const groundX = [], g0 = C.n;
  for (let i = 0, m = Math.round(130 * k); i < m; i++) { groundX.push(rnd(-1.7, 1.7)); C.add(GROUND, 0, rnd(-0.02, 0.02), rnd(-0.3, 0.3), 0.7); }

  const O = new Float32Array(17 * 4);
  const set = (bone, x, y, dx, dy) => { const o = bone * 4; O[o] = x; O[o + 1] = y; O[o + 2] = dx; O[o + 3] = dy; };
  const down = a => [Math.sin(a), -Math.cos(a)];
  const still = action === 'stand' || action === 'sit', run = !still && action !== 'walk' && action !== 'trot';
  const W = run ? 11.5 : 6.2, A = still ? 0 : run ? 1.02 : 0.42, F0 = run ? 0.22 : 0.1, F1 = still ? 0 : run ? 1.5 : 0.7;   // в галопе шаг широкий, лапы летят далеко вперёд и назад
  const speed = still ? 0 : run ? 4.4 : 1.5;
  let shift = 0;

  function frame(t) {
    const ph = t * W;
    // в галопе тело качается: толкаются задние — поднимается перёд; у рыси качка слабая
    const pitch = still ? 0.01 * Math.sin(t * 1.4) : (run ? 0.16 : 0.03) * Math.sin(ph + 0.4);
    const by = still ? 0.01 * Math.sin(t * 1.7) : (run ? 0.075 : 0.025) * Math.cos(ph * (run ? 1 : 2));
    const dx = Math.cos(pitch), dy = Math.sin(pitch);
    const hx = -BL / 2 * dx, hy = by - BL / 2 * dy;          // круп
    set(BODY, hx, hy, dx, dy);
    const sx = hx + dx * (BL - 0.06), sy = hy + dy * (BL - 0.06) + 0.07;      // холка
    const na = 0.72 + pitch * 0.5 - (run ? 0.16 : 0.05) * Math.sin(ph + 0.9);  // шея вытягивается вперёд в толчке
    set(NECK, sx, sy, Math.cos(na), Math.sin(na));
    const ha = -0.22 + pitch * 0.4;
    set(HEAD, sx + Math.cos(na) * (NK + 0.05), sy + Math.sin(na) * (NK + 0.05), Math.cos(ha), Math.sin(ha));
    const ta = Math.PI - 0.55 + (still ? 0.35 * Math.sin(t * 9) : 0.22 * Math.sin(ph + 1.2));    // хвост: на бегу — балансир, стоя — виляет
    set(TAIL, hx - dx * 0.02, hy + 0.1, Math.cos(ta), Math.sin(ta));
    for (const [up, low, paw, at, , , offRun, offTrot] of LEGS) {
      const p = ph + (run ? offRun : offTrot);
      const a1 = A * Math.sin(p) + (at > 0.5 ? 0.06 : -0.04), flex = F0 + F1 * Math.max(0, Math.cos(p)) ** 1.3;   // в переносе лапа поджата
      const [d1x, d1y] = down(a1), [d2x, d2y] = down(a1 - flex);
      const ox = hx + dx * at * BL, oy = hy + dy * at * BL - 0.06;
      const kx = ox + d1x * UP, ky = oy + d1y * UP;
      set(up, ox, oy, d1x, d1y); set(low, kx, ky, d2x, d2y);
      const fa = (a1 - flex) * 0.5;
      set(paw, kx + d2x * LOW, ky + d2y * LOW, Math.cos(fa), Math.sin(fa) - 0.05);
    }
    shift = t * speed;
  }

  function evalAt(p, out) {
    const b = C.b[p];
    if (b === GROUND) {
      let gx = groundX[p - g0] - shift;
      gx = ((gx + 1.7) % 3.4 + 3.4) % 3.4 - 1.7;
      out[0] = gx; out[1] = -1.0 + C.p[p]; out[2] = C.z[p];
      return;
    }
    const o = b * 4, a = C.a[p], q = C.p[p];
    out[0] = O[o] + a * O[o + 2] + q * O[o + 3];
    out[1] = O[o + 1] + a * O[o + 3] - q * O[o + 2];
    out[2] = C.z[p];
  }
  return { n: C.n, dens: Float32Array.from(C.d), frame, eval: evalAt, yaw: 0.38, lift: -0.1 };
}

const RIGS = { human, bird, car, dog };
export const RIG_NAMES = Object.keys(RIGS);
export const RIG_ALIASES = {
  person: 'human', man: 'human', walker: 'human', people: 'human', runner: 'human', auto: 'car', vehicle: 'car', plane: 'bird',
  quadruped: 'dog', puppy: 'dog', wolf: 'dog', fox: 'dog', cat: 'dog', horse: 'dog', deer: 'dog', cow: 'dog',
};

/** Собрать фигуру. k — плотность песка (чем крупнее фигура на экране, тем больше). */
export function makeRig(name, action, k = 1) {
  const f = RIGS[name] || RIGS[RIG_ALIASES[name]];
  return f ? f(String(action || '').toLowerCase(), k) : null;
}
