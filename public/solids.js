// Объёмные тела из песка и формы по формулам. Всё — в осях самого тела: x вправо, y вверх, z к зрителю,
// размер нормирован (радиус ≈ 1). Точка: [x, y, z, плотность].

const TAU = Math.PI * 2;
const rnd = (a, b) => a + Math.random() * (b - a);

function ringPts(out, r, y, n, b = 1, jitter = 0.012) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    out.push([r * Math.cos(a) + rnd(-jitter, jitter), y + rnd(-jitter, jitter), r * Math.sin(a) + rnd(-jitter, jitter), b]);
  }
}
function linePts(out, a, b, n, dens = 1, jitter = 0.012) {
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out.push([a[0] + (b[0] - a[0]) * t + rnd(-jitter, jitter), a[1] + (b[1] - a[1]) * t + rnd(-jitter, jitter), a[2] + (b[2] - a[2]) * t + rnd(-jitter, jitter), dens]);
  }
}
function fibSphere(out, r, n, b = 0.9, c = [0, 0, 0]) {
  for (let i = 0; i < n; i++) {
    const y = 1 - 2 * (i + 0.5) / n, q = Math.sqrt(1 - y * y), a = i * 2.399963;
    out.push([c[0] + r * q * Math.cos(a), c[1] + r * y, c[2] + r * q * Math.sin(a), b]);
  }
}

// Каждое тело: { pts, spin (рад/с по умолчанию), tiltX, tiltZ, pulse, flows? }
export const SOLIDS = {
  sphere(k) {
    const pts = []; fibSphere(pts, 1, Math.round(420 * k));
    return { pts, spin: 0.5, tiltX: 0.25, lit: 1 };
  },
  globe(k) {
    const pts = [];
    for (const lat of [-60, -30, 0, 30, 60]) {
      const a = lat * Math.PI / 180;
      ringPts(pts, Math.cos(a), Math.sin(a), Math.round(120 * Math.cos(a) * k) + 12, lat === 0 ? 1 : 0.85);
    }
    for (let m = 0; m < 6; m++) {
      const a = m * Math.PI / 6, n = Math.round(150 * k);
      for (let i = 0; i < n; i++) { const t = (i / n) * TAU; pts.push([Math.cos(t) * Math.cos(a), Math.sin(t), Math.cos(t) * Math.sin(a), 0.85]); }
    }
    return { pts, spin: 0.45, tiltX: 0.3, tiltZ: -0.4 };
  },
  cube(k) {
    // Рёбра плотные, грани засыпаны ровной сеткой песка — при повороте каждая грань освещена по-своему.
    const pts = [], h = 0.66, n = Math.round(30 * k), g = Math.round(13 * k);
    const V = [[-h, -h, -h], [h, -h, -h], [h, h, -h], [-h, h, -h], [-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h]];
    for (const [a, b] of [[0, 1], [1, 2], [2, 3], [3, 0], [4, 5], [5, 6], [6, 7], [7, 4], [0, 4], [1, 5], [2, 6], [3, 7]]) { linePts(pts, V[a], V[b], n); linePts(pts, V[a], V[b], n, 1, 0.025); }
    for (let f = 0; f < 3; f++) for (const s of [-h, h]) for (let i = 0; i < g; i++) for (let j = 0; j < g; j++) {
      const a = (-1 + (2 * i + 1) / g) * h * 0.93 + rnd(-0.02, 0.02), b = (-1 + (2 * j + 1) / g) * h * 0.93 + rnd(-0.02, 0.02);
      pts.push(f === 0 ? [s, a, b, 0.8] : f === 1 ? [a, s, b, 0.8] : [a, b, s, 0.8]);
    }
    return { pts, spin: 0.55, tiltX: 0.5, tiltZ: 0.12, lit: 2 };
  },
  cylinder(k) {
    const pts = [], r = 0.62, h = 0.85;
    for (const y of [-h, h]) { ringPts(pts, r, y, Math.round(90 * k)); ringPts(pts, r, y, Math.round(90 * k), 0.9, 0.03); }
    ringPts(pts, r, 0, Math.round(70 * k), 0.6);
    for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; linePts(pts, [r * Math.cos(a), -h, r * Math.sin(a)], [r * Math.cos(a), h, r * Math.sin(a)], Math.round(18 * k), 0.6); }
    for (let i = 0; i < 140 * k; i++) { const a = rnd(0, TAU), q = Math.sqrt(Math.random()) * r; pts.push([q * Math.cos(a), h, q * Math.sin(a), 0.5]); }
    return { pts, spin: 0.5, tiltX: 0.42 };
  },
  cone(k) {
    const pts = [], r = 0.72, h = 0.9;
    ringPts(pts, r, -h, Math.round(110 * k)); ringPts(pts, r, -h, Math.round(110 * k), 0.9, 0.03);
    for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; linePts(pts, [r * Math.cos(a), -h, r * Math.sin(a)], [0, h, 0], Math.round(26 * k), 0.75); }
    return { pts, spin: 0.5, tiltX: 0.35 };
  },
  pyramid(k) {
    const pts = [], b = 0.78, h = 0.85, n = Math.round(30 * k);
    const B = [[-b, -h, -b], [b, -h, -b], [b, -h, b], [-b, -h, b]];
    for (let i = 0; i < 4; i++) { linePts(pts, B[i], B[(i + 1) % 4], n); linePts(pts, B[i], [0, h, 0], n); linePts(pts, B[i], [0, h, 0], n, 0.85, 0.03); }
    return { pts, spin: 0.45, tiltX: 0.4, lit: 0 };
  },
  torus(k) {
    const pts = [], R = 0.66, r = 0.3, n = Math.round(900 * k);
    for (let i = 0; i < n; i++) {
      const u = rnd(0, TAU), v = rnd(0, TAU);
      pts.push([(R + r * Math.cos(v)) * Math.cos(u), r * Math.sin(v), (R + r * Math.cos(v)) * Math.sin(u), 0.85]);
    }
    return { pts, spin: 0.5, tiltX: 0.95 };
  },
  ring(k) {
    const pts = [];
    for (let j = 0; j < 4; j++) ringPts(pts, 0.9 + j * 0.035, 0, Math.round(150 * k), 0.9, 0.015);
    return { pts, spin: 0.35, tiltX: 1.15, tiltZ: 0.25 };
  },
  disk(k) {
    const pts = [];
    for (let i = 0; i < 700 * k; i++) { const a = rnd(0, TAU), q = Math.sqrt(Math.random()); pts.push([q * Math.cos(a), 0, q * Math.sin(a), 0.75]); }
    ringPts(pts, 1, 0, Math.round(140 * k));
    return { pts, spin: 0.35, tiltX: 1.1 };
  },
  helix(k) {
    const pts = [], n = Math.round(420 * k);
    for (let i = 0; i < n; i++) { const t = i / n, a = t * TAU * 3; pts.push([0.5 * Math.cos(a) + rnd(-0.015, 0.015), (t - 0.5) * 2, 0.5 * Math.sin(a), 1]); }
    return { pts, spin: 0.9 };
  },
  dna(k) {
    const pts = [], n = Math.round(300 * k), turns = 2.2;
    for (let i = 0; i < n; i++) {
      const t = i / n, a = t * TAU * turns, y = (t - 0.5) * 2;
      for (const ph of [0, Math.PI]) for (let r = 0; r < 2; r++) pts.push([0.46 * Math.cos(a + ph) + rnd(-0.02, 0.02), y + rnd(-0.01, 0.01), 0.46 * Math.sin(a + ph) + rnd(-0.02, 0.02), 1]);
    }
    const rungs = Math.round(turns * 10);
    for (let j = 0; j < rungs; j++) {
      const t = (j + 0.5) / rungs, a = t * TAU * turns, y = (t - 0.5) * 2;
      linePts(pts, [0.42 * Math.cos(a), y, 0.42 * Math.sin(a)], [-0.42 * Math.cos(a), y, -0.42 * Math.sin(a)], Math.round(9 * k) + 4, 0.7);
    }
    return { pts, spin: 0.8, tiltZ: 0.22 };
  },
  heart(k) {
    // Контур-сердечко, надутое в линзу: толще всего в середине, сходит на нет к краю.
    const pts = [], n = Math.round(1000 * k);
    const at = t => [16 * Math.sin(t) ** 3 / 17, (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t) + 2.5) / 17];
    for (let i = 0; i < n; i++) {
      const [hx, hy] = at(rnd(0, TAU)), s = Math.sqrt(Math.random());
      pts.push([hx * s, hy * s, (Math.random() < 0.5 ? -1 : 1) * 0.36 * Math.sqrt(1 - s * s), 0.85]);
    }
    for (let i = 0; i < 260 * k; i++) { const [hx, hy] = at((i / (260 * k)) * TAU); pts.push([hx, hy, rnd(-0.03, 0.03), 1]); }
    return { pts, spin: 0.45, pulse: 0.13 };
  },
  galaxy(k) {
    const pts = [], n = Math.round(1300 * k);
    for (let i = 0; i < n; i++) {
      const r = Math.pow(Math.random(), 0.6), arm = (Math.random() * 2 | 0) * Math.PI;
      const a = arm + r * 5.2 + rnd(-0.32, 0.32) * (1.2 - r);
      pts.push([r * Math.cos(a), rnd(-0.05, 0.05) * (1.3 - r), r * Math.sin(a), 0.5 + 0.5 * (1 - r)]);
    }
    fibSphere(pts, 0.13, Math.round(110 * k), 1);
    return { pts, spin: 0.28, tiltX: 1.05, tiltZ: 0.2 };
  },
  // Атом: ядро и три орбиты, по каждой бежит электрон.
  atom(k) {
    const pts = [];
    for (let i = 0; i < 9; i++) fibSphere(pts, 0.085, Math.round(22 * k), 1, [rnd(-0.07, 0.07), rnd(-0.07, 0.07), rnd(-0.07, 0.07)]);
    const flows = [];
    for (let j = 0; j < 3; j++) {
      const tz = j * Math.PI / 3, tx = 1.2, path = [];
      const rot = (x, y, z) => {                    // наклон плоскости орбиты
        const y1 = y * Math.cos(tx) - z * Math.sin(tx), z1 = y * Math.sin(tx) + z * Math.cos(tx);
        return [x * Math.cos(tz) - y1 * Math.sin(tz), x * Math.sin(tz) + y1 * Math.cos(tz), z1];
      };
      const n = Math.round(150 * k);
      for (let i = 0; i <= n; i++) { const a = (i / n) * TAU, p = rot(Math.cos(a) * 0.95, 0, Math.sin(a) * 0.95); path.push(p); if (i < n) pts.push([...p, 0.6]); }
      flows.push({ path, phase: j / 3, count: Math.round(16 * k) + 6 });
    }
    return { pts, spin: 0.35, tiltX: 0.15, flows };
  },
};

export const SOLID_ALIASES = {
  ball: 'sphere', planet: 'sphere', earth: 'globe', world: 'globe', box: 'cube', block: 'cube', donut: 'torus',
  orbit: 'ring', circle: 'ring', spiral: 'helix', spring: 'helix', coil: 'helix', drum: 'cylinder', tube: 'cylinder',
  pipe: 'cylinder', database: 'cylinder', molecule: 'atom', spiralgalaxy: 'galaxy',
};

// ───────── формулы ─────────
// Выражение приходит от модели, поэтому допускаем только числа, скобки, арифметику и известные имена —
// так в исполняемый код не попадёт ничего, кроме математики.

const FN = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, atan2: Math.atan2,
  abs: Math.abs, sqrt: x => Math.sqrt(Math.max(0, x)), pow: Math.pow, exp: Math.exp, log: x => Math.log(Math.max(1e-9, x)),
  min: Math.min, max: Math.max, floor: Math.floor, ceil: Math.ceil, round: Math.round, sign: Math.sign,
  mod: (a, b) => a - b * Math.floor(a / b), mix: (a, b, t) => a + (b - a) * t, clamp: (x, a, b) => Math.min(b, Math.max(a, x)),
};
const CONSTS = { pi: Math.PI, tau: TAU, e: Math.E };
const VARS = ['u', 'v', 't'];

/** Собирает функцию (u, v, t) → число из строки с формулой или возвращает null. */
export function compileExpr(src) {
  const s = String(src ?? '').trim().toLowerCase().replace(/\^/g, '**').replace(/π/g, 'pi');
  if (!s || s.length > 200) return null;
  const tokens = s.match(/[a-z_][a-z0-9_]*|\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|\*\*|[-+*/%(),]|\s+|./g) || [];
  for (const tk of tokens) {
    if (/^\s+$/.test(tk) || /^(\d|\.\d)/.test(tk) || ['**', '+', '-', '*', '/', '%', '(', ')', ','].includes(tk)) continue;
    if (/^[a-z_]/.test(tk) && (Object.hasOwn(FN, tk) || Object.hasOwn(CONSTS, tk) || VARS.includes(tk))) continue;   // только свои имена: «constructor», «__proto__» не пройдут
    return null;                                   // посторонний символ или имя — формулу не берём
  }
  try {
    const names = [...Object.keys(FN), ...Object.keys(CONSTS)];
    const f = new Function(...names, 'u', 'v', 't', `"use strict"; return (${s});`);
    const bound = (u, v, t) => { const r = f(...Object.values(FN), ...Object.values(CONSTS), u, v, t); return Number.isFinite(r) ? r : 0; };
    bound(0.3, 0.6, 0.1);                          // проба: синтаксис и доступные имена
    return Object.assign(bound, { usesT: /\bt\b/.test(s) });
  } catch { return null; }
}
