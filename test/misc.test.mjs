// Библиотека сценок, защита запросов, формулы, проверка сценария.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stemRu, keyOf, createLibrary } from '../lib/library.mjs';
import { requestProblem } from '../lib/guard.mjs';
import { validateScript } from '../lib/validate.mjs';
import { compileExpr } from '../public/solids.js';

test('основы слов: падежи совпадают, разные слова — нет', () => {
  assert.equal(stemRu('собаки'), stemRu('собаку'));
  assert.equal(stemRu('собака'), 'собак');
  assert.notEqual(stemRu('корону'), stemRu('корову'));               // раньше сравнивались первые 4 буквы — и это совпадало
  assert.equal(stemRu('кот'), 'кот');
  assert.equal(keyOf('покажи мне анимацию: бег собаки'), keyOf('собаку бег'));
  assert.notEqual(keyOf('корону'), keyOf('корову'));
});

test('библиотека: поиск по ключам, оборванная сценка не сохраняется', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sand-lib-'));
  try {
    fs.writeFileSync(path.join(dir, 'w.json'), JSON.stringify({ title: 'Водопад', keys: ['водопад'], parts: [{ t: 'path', d: 'M0 0' }] }));
    const lib = createLibrary(dir);
    assert.equal(lib.find('водопады')?.title, 'Водопад');
    assert.equal(lib.find('корова'), null);
    assert.equal(lib.save('корону', { title: 'Корона', svg: '<svg>' }, false), false);
    assert.equal(lib.find('корону'), null);
    assert.equal(lib.save('корону', { title: 'Корона', svg: '<svg></svg>' }), true);
    assert.equal(lib.find('корону')?.title, 'Корона');
    assert.equal(lib.find('корову'), null);
    assert.deepEqual(lib.names(), ['водопад', 'корона']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('защита: чужой адрес, чужая страница, не-JSON — отклоняются; своя страница и локальный скрипт — нет', () => {
  const req = (headers) => ({ headers });
  const P = 4820;
  assert.equal(requestProblem(req({ host: 'localhost:4820' }), P), null);
  assert.equal(requestProblem(req({ host: 'evil.example:4820' }), P), 'чужой адрес сервера');
  assert.equal(requestProblem(req({ host: 'localhost:4820', origin: 'http://localhost:4820', 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' }), P, { post: true }), null);
  assert.equal(requestProblem(req({ host: '127.0.0.1:4820', 'content-type': 'application/json; charset=utf-8' }), P, { post: true }), null);
  assert.equal(requestProblem(req({ host: 'localhost:4820', origin: 'https://evil.example', 'content-type': 'application/json' }), P, { post: true }), 'запрос с чужой страницы');
  assert.equal(requestProblem(req({ host: 'localhost:4820', 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' }), P, { post: true }), 'запрос с чужой страницы');
  assert.equal(requestProblem(req({ host: 'localhost:4820', origin: 'null', 'content-type': 'application/json' }), P, { post: true }), 'запрос с чужой страницы');
  assert.equal(requestProblem(req({ host: 'localhost:4820', 'content-type': 'text/plain' }), P, { post: true }), 'нужен application/json');
});

test('формулы: только математика, служебные имена объектов не проходят', () => {
  assert.ok(compileExpr('0.3*sin(2*u-3*t)'));
  assert.equal(compileExpr('constructor'), null);
  assert.equal(compileExpr('__proto__'), null);
  assert.equal(compileExpr('alert(1)'), null);
  assert.equal(compileExpr('u.constructor'), null);
  assert.equal(compileExpr('1/0')(0, 0, 0), 0);                     // бесконечность → 0, без NaN в движке
});

test('проверка сценария: пустой слайд, одинокий слайд, непосещённые объекты, повторы', () => {
  const beats = [
    { say: 'Инфляция — это рост цен.', layout: 'focus', add: [{ id: 'a', t: 'icon' }, { id: 'c', t: 'card' }], focus: ['a'] },
    { say: 'Цены растут, и деньги покупают меньше.', focus: ['a'] },
    { say: 'Шаг один.', layout: 'process', add: [{ id: 's', t: 'card' }], focus: ['s'] },
    { say: 'Деньги покупают меньше, цены растут.', layout: 'big', add: [{ id: 'b', t: 'bars' }], focus: ['b'] },
  ];
  const kinds = validateScript(beats).issues.map(x => x.kind);
  assert.ok(kinds.includes('short'));
  assert.ok(kinds.includes('unvisited'));                          // карточка «c» без взгляда
  assert.ok(kinds.includes('lone-slide'));                         // слайд process — одна фраза
  assert.ok(kinds.includes('repeat'));
});

test('сохранённые ответы: тот же вопрос — тот же ответ; другая инструкция или «заново» — нет', async () => {
  const fs = await import('node:fs'), os = await import('node:os'), path = await import('node:path');
  const { createAnswers } = await import('../lib/answers.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'answers-'));
  const A = createAnswers(dir);
  assert.equal(A.get('Как работает DNS?', 'p1'), null);
  A.put('Как работает DNS?', 'p1', { title: 'DNS', beats: [{ say: 'a' }] });
  assert.equal(A.get('как работает dns', 'p1').title, 'DNS');          // регистр и знаки не важны
  assert.equal(A.get('Как работает DNS?', 'p2'), null);                 // инструкция модели поменялась
  assert.equal(A.wantsFresh('Заново: как работает DNS?'), true);
  assert.equal(A.wantsFresh('Как работает DNS?'), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('немой кадр: фраза о том, чего на экране нет', async () => {
  const { validateScript } = await import('../lib/validate.mjs');
  const kinds = validateScript([
    { say: 'Кот урчит, когда доволен.', layout: 'focus', add: [{ id: 'cat', t: 'pic', label: 'Кот' }, { id: 'c', t: 'card', title: 'Урчание', rows: ['25–150 Гц'] }], focus: ['cat'] },
    { say: 'Мышцы гортани быстро дрожат.', focus: ['c'] },
    { say: 'Гортань дрожит и рождает звук.', layout: 'zoom', add: [{ id: 'lx', t: 'scene', see: 'гортань кота, связки дрожат' }], focus: ['lx'] },
  ]).issues.filter(x => x.kind === 'mute').map(x => x.i);
  assert.deepEqual(kinds, [1]);                                     // второй кадр «немой», третий — нет
});
