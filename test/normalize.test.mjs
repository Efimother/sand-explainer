// Починка сценария: значки, места, пустые слайды, взгляд камеры.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ScriptNormalizer, cleanSay, plainSay, voiceSay } from '../lib/normalize.mjs';
import { resolveSlot, guessLayout } from '../public/layouts.js';

test('значок не из набора становится силуэтом по слову, известный остаётся значком', () => {
  const n = new ScriptNormalizer();
  const b = n.beat({ say: 'Вирус и бактерия.', layout: 'compare', add: [
    { id: 'v', t: 'icon', name: 'virus', slot: 'a', label: 'Вирус' },
    { id: 'u', t: 'icon', name: 'user', slot: 'b' },
    { id: 'm', t: 'icon', name: 'money', slot: 'a1' },            // синоним известного значка
  ] });
  assert.equal(b.add[0].t, 'pic');
  assert.equal(b.add[0].q, 'virus');
  assert.equal(b.add[0].name, undefined);
  assert.equal(b.add[1].t, 'icon');
  assert.equal(b.add[2].t, 'icon');
});

test('тело, которого нет, тоже становится силуэтом; фигуры на костях и известные тела — нет', () => {
  const n = new ScriptNormalizer();
  const b = n.beat({ say: 'Мозг.', layout: 'focus', add: [
    { id: 'b', t: 'solid', shape: 'brain', slot: 'main' }, { id: 'h', t: 'solid', shape: 'human', slot: '1' }, { id: 'g', t: 'solid', shape: 'globe', slot: '2' }] });
  assert.equal(b.add[0].t, 'pic');
  assert.equal(b.add[0].q, 'brain');
  assert.equal(b.add[1].t, 'solid');
  assert.equal(b.add[2].t, 'solid');
});

test('места из чужой раскладки переводятся в свои, без столкновений', () => {
  const n = new ScriptNormalizer();
  const b = n.beat({ say: 'Устройство.', layout: 'hero', add: [
    { id: 'm', t: 'pic', q: 'engine', slot: 'main' }, { id: 'a', t: 'card', slot: '1' }, { id: 'b', t: 'card', slot: '1' }] });
  assert.deepEqual(b.add.map(e => e.slot), ['h', 'c1', 'c2']);
  assert.ok(n.fixes.length >= 2);
  // элемент без места не трогаем: страница сама посчитает ширину (цепочка шагов, столбики)
  const b2 = new ScriptNormalizer().beat({ say: 'Шаги.', layout: 'process', add: [{ id: 's', t: 'steps', items: ['a', 'b', 'c'] }] });
  assert.equal(b2.add[0].slot, undefined);
});

test('«новый слайд» без объектов не очищает экран', () => {
  const n = new ScriptNormalizer();
  n.beat({ say: 'Первый слайд.', layout: 'process', add: [{ id: 'a', t: 'icon', name: 'user', slot: '1' }] });
  const b = n.beat({ say: 'В итоге всё дорожает.', layout: 'process', clear: true, add: [], focus: ['a'] });
  assert.equal(b.layout, undefined);
  assert.equal(b.clear, false);
  assert.deepEqual(b.focus, ['a']);                                 // объект прежнего слайда по-прежнему на экране
});

test('несуществующая раскладка подбирается по местам; взгляд на несуществующее отбрасывается', () => {
  const n = new ScriptNormalizer();
  const b = n.beat({ say: 'Сравним.', layout: 'versus-split', add: [{ id: 'x', t: 'card', slot: 'a' }, { id: 'y', t: 'card', slot: 'b' }], focus: ['x', 'нет', 'y.2'] });
  assert.equal(b.layout, 'compare');
  assert.deepEqual(b.focus, ['x', 'y.2']);
});

test('новый слайд забывает объекты прежнего', () => {
  const n = new ScriptNormalizer();
  n.beat({ say: 'Раз.', layout: 'focus', add: [{ id: 'a', t: 'card', slot: 'main' }] });
  const b = n.beat({ say: 'Два.', layout: 'big', add: [{ id: 'z', t: 'bars', slot: 'main', items: [['a', 1]] }], focus: ['a', 'z'] });
  assert.deepEqual(b.focus, ['z']);
});

test('фраза: служебные символы и паузы', () => {
  assert.equal(cleanSay('  **Насос** | толкает `воду`  '), 'Насос | толкает воду');
  assert.equal(plainSay('Насос | толкает воду'), 'Насос толкает воду');
  assert.equal(voiceSay('Насос | толкает', 0.4), 'Насос <break time="0.4s" /> толкает');
});

test('resolveSlot и guessLayout', () => {
  assert.equal(resolveSlot('focus', 'main'), 'main');
  assert.equal(resolveSlot('focus', 'h'), 'main');
  assert.equal(resolveSlot('focus', 'main', new Set(['main', '1', '2'])), null);
  assert.equal(guessLayout(['whole', 'part']), 'zoom');
  assert.equal(guessLayout([]), 'focus');
});

test('первый кадр частями: взгляд на ещё не пришедшее не выбрасывается, досланное чинится', () => {
  const n = new ScriptNormalizer();
  const b = n.beat({ say: 'Ты вводишь имя.', layout: 'process', focus: ['res'], add: [{ id: 'pc', t: 'icon', name: 'laptop', slot: '1' }] }, { partial: true });
  assert.deepEqual(b.focus, ['res']);
  assert.equal(n.has('res'), false);
  const late = n.late([{ id: 'res', t: 'icon', name: 'virus', slot: '1' }], 0);
  assert.equal(late[0].t, 'pic');                                   // значок не из набора → силуэт
  assert.notEqual(late[0].slot, '1');                               // ячейка 1 занята — без наложения
  assert.equal(n.has('res'), true);
});
