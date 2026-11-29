// Табличные синусы движка: точность, отрицательные углы, большое время (часы работы страницы).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fsin, fcos } from '../public/engine.js';

test('табличные sin/cos совпадают с точными в пределах 0,001', () => {
  let worst = 0;
  for (let k = 0; k < 20000; k++) {
    const x = (Math.random() - 0.5) * 2e4;                             // и отрицательные, и до ~3 часов работы при скорости 1 рад/с
    worst = Math.max(worst, Math.abs(fsin(x) - Math.sin(x)), Math.abs(fcos(x) - Math.cos(x)));
  }
  assert.ok(worst < 0.001, `наибольшая ошибка ${worst}`);
  assert.ok(Math.abs(fsin(-Math.PI / 2) + 1) < 0.001);
  assert.ok(Math.abs(fcos(Math.PI) + 1) < 0.001);
});
