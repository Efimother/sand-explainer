// Разбор потока модели: кадры по мере прихода, спасение битых строк, SVG по частям.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ObjectStream, SvgStream, repairJson, parseLoose, salvageBeat, partialSay, partialQueries, partialBeat } from '../lib/stream.mjs';

const collect = (text, step = 7) => {
  const objs = [], broken = [];
  const s = new ObjectStream({ onObject: r => objs.push(r), onBroken: r => broken.push(r) });
  for (let i = 0; i < text.length; i += step) s.feed(text.slice(i, i + step));
  s.end();
  return { objs, broken };
};

test('NDJSON и «красивый» JSON разбираются по объектам независимо от нарезки', () => {
  const nd = '{"title":"DNS"}\n{"say":"Раз.","add":[{"id":"a","t":"icon"}]}\n{"say":"Два {в скобках}."}\n';
  for (const step of [1, 3, 50]) assert.equal(collect(nd, step).objs.length, 3);
  const pretty = '[\n  {\n    "say": "Раз",\n    "add": []\n  },\n  {"say": "Два"}\n]';
  assert.equal(collect(pretty).objs.length, 2);
});

test('забытая кавычка не съедает остаток ответа: строка уходит на спасение, следующая разбирается', () => {
  // нечётное число кавычек: «код в оболочке."» открывает строку, которая так и не закрывается до конца строки
  const text = '{"say":"Вирус — это "код в оболочке.","focus":["v"]}\n{"say":"Бактерия живёт сама.","focus":["b"]}\n';
  const { objs, broken } = collect(text);
  assert.equal(broken.length, 1);
  assert.equal(objs.length, 1);
  assert.equal(JSON.parse(objs[0]).say, 'Бактерия живёт сама.');
  assert.equal(salvageBeat(broken[0]).say, 'Вирус — это ');          // фраза спасена хотя бы до лишней кавычки
});

test('repairJson: висячие запятые, перевод строки внутри строки, обрыв', () => {
  assert.deepEqual(JSON.parse(repairJson('{"a":[1,2,],"b":"x",}')), { a: [1, 2], b: 'x' });
  assert.equal(JSON.parse(repairJson('{"say":"раз\nдва"}')).say, 'раз два');
  assert.deepEqual(JSON.parse(repairJson('{"say":"обрыв","add":[{"id":"a"')), { say: 'обрыв', add: [{ id: 'a' }] });
  assert.equal(parseLoose('совсем не json'), null);
});

test('salvageBeat достаёт фразу, взгляд камеры и целые элементы из безнадёжной строки', () => {
  const raw = '{"h":"Суть","say":"Насос толкает воду.","add":[{"id":"p","t":"pic","q":"pump"},{"id":"c","t":"card","title":"сло"ман"}],"focus":["p"]';
  const b = salvageBeat(raw);
  assert.equal(b.say, 'Насос толкает воду.');
  assert.equal(b.h, 'Суть');
  assert.deepEqual(b.focus, ['p']);
  assert.equal(b.add.length, 1);
  assert.equal(b.add[0].q, 'pump');
  assert.equal(salvageBeat('{"add":[]}'), null);
});

test('partialSay видит фразу до элементов слайда, partialQueries — слова силуэтов', () => {
  assert.equal(partialSay('{"h":"Суть","layout":"focus","say":"Насос толкает воду.","add":[{"id":"p","t":"pic","q":"pu'), 'Насос толкает воду.');
  assert.equal(partialSay('{"h":"Суть","say":"Насос толк'), null);
  assert.deepEqual(partialQueries('{"say":"x","add":[{"t":"pic","q":"cow"},{"t":"pic","q":"bucket"},{"q":"tru'), ['cow', 'bucket']);
});

test('SvgStream отдаёт части верхнего уровня при любой нарезке и замечает конец', () => {
  const svg = `<svg viewBox='0 0 100 60' data-title='Тест'><!-- <g> --><path d='M0 48 L100 48'/><g id='w'><circle r='8'/><animateTransform type='rotate' values='0;360' dur='1s'/></g><wave fy='0.02*sin(9*u-3*t)' note='t>1'/></svg>`;
  for (const step of [1, 4, 1000]) {
    let root = 0; const parts = [];
    const s = new SvgStream(() => root++, p => parts.push(p));
    for (let i = 0; i < svg.length; i += step) s.feed(svg.slice(i, i + step));
    assert.equal(root, 1);
    assert.equal(parts.length, 3);
    assert.ok(parts[1].startsWith("<g id='w'>") && parts[1].endsWith('</g>'));
    assert.equal(s.done, true);
  }
  const cut = new SvgStream(() => {}, () => {});
  cut.feed("<svg><path d='M0 0'/><g>");
  assert.equal(cut.done, false);
});

test('недописанный первый кадр: поля до add и уже закрытые элементы', () => {
  const line = '{"h":"Имени мало","layout":"process","say":"Ты вводишь имя сайта.","focus":["pc"],"add":[{"id":"pc","t":"icon","name":"laptop","slot":"1"},{"id":"a1","t":"arrow","from":"pc","to":"res"},{"id":"res","t":"ic';
  const p = partialBeat(line);
  assert.equal(p.fields.say, 'Ты вводишь имя сайта.');
  assert.equal(p.fields.layout, 'process');
  assert.deepEqual(p.fields.focus, ['pc']);
  assert.deepEqual(p.elements.map(e => e.id), ['pc', 'a1']);          // третий ещё не закрыт
  assert.equal(partialBeat('{"h":"x","say":"Недописанная фра').fields.say, undefined);
  // say после focus — фраза всё равно ловится заранее (для ранней озвучки)
  assert.equal(partialSay('{"h":"x","layout":"big","focus":["t"],"say":"Готово.","add":['), 'Готово.');
});
