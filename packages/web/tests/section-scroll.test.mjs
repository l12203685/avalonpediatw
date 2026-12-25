/** 百科章節連結的捲動（src/utils/sectionScroll.ts）：假的文章視窗，照瀏覽器的規則量位置，不需要瀏覽器。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { captureReadingPlace, scrollToSection, watchReaderScroll } from '../src/utils/sectionScroll.ts';

/** An EventTarget that can also be handed an event with a chosen target. */
class Target extends EventTarget {
  listeners = new Map();
  addEventListener(type, fn, options) { super.addEventListener(type, fn, options); this.listeners.set(type, fn); }
  press(e) { this.listeners.get(e.type)(e); }
}

const BOX_TOP = 36;
const HEADER = 52;

/** An article window with headings at the given offsets; a replaced (detached) heading measures 0, as in a browser. */
function articleWindow(headings) {
  const box = new Target();
  let shown = [];
  const render = (next) => {
    for (const h of shown) h.attached = false;
    shown = Object.entries(next).map(([id, top]) => {
      const h = { id, attached: true };
      h.getBoundingClientRect = () => ({ top: h.attached ? BOX_TOP + top - box.scrollTop : 0 });
      return h;
    });
  };
  Object.assign(box, {
    ownerDocument: new Target(),
    scrollTop: 0,
    offsetWidth: 600,
    clientWidth: 585,
    getBoundingClientRect: () => ({ top: BOX_TOP, width: 600 }),
    querySelector: () => ({ offsetHeight: HEADER }),
    querySelectorAll: () => shown,
    scrollTo: ({ top }) => { box.scrollTop = Math.max(0, top); },
  });
  render(headings);
  return { box, render };
}
const under = (top) => top - HEADER - 8;
const event = (type, props = {}) => Object.assign(new Event(type), props);
const notScrolled = () => false;

test('標題在 450 毫秒內被重畫：第二次量的是新的標題，停在上緣下方 8 px', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { box, render } = articleWindow({ 結論: 2000 });
  scrollToSection(box, '結論', notScrolled);
  t.mock.timers.tick(0);
  assert.equal(box.scrollTop, under(2000));
  render({ 結論: 2000 });
  t.mock.timers.tick(450);
  assert.equal(box.scrollTop, under(2000));
});

test('上面的圖片晚到：版面定下來後再放一次', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { box, render } = articleWindow({ 結論: 2000 });
  scrollToSection(box, '結論', notScrolled);
  t.mock.timers.tick(0);
  render({ 結論: 2300 });
  t.mock.timers.tick(450);
  assert.equal(box.scrollTop, under(2300));
});

test('標題晚一點才畫出來也會捲到；取消後就不再捲', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const late = articleWindow({});
  scrollToSection(late.box, '結論', notScrolled);
  t.mock.timers.tick(200);
  late.render({ 結論: 2000 });
  t.mock.timers.tick(50);
  assert.equal(late.box.scrollTop, under(2000));

  const closed = articleWindow({ 結論: 2000 });
  scrollToSection(closed.box, '結論', notScrolled)();
  t.mock.timers.tick(2000);
  assert.equal(closed.box.scrollTop, 0);
});

test('讀者自己捲過：第一次和第二次放位置都不再動', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const before = articleWindow({ 結論: 2000 });
  before.box.scrollTop = 700;
  scrollToSection(before.box, '結論', () => true);
  t.mock.timers.tick(2000);
  assert.equal(before.box.scrollTop, 700);

  const between = articleWindow({ 結論: 2000 });
  let scrolled = false;
  scrollToSection(between.box, '結論', () => scrolled);
  t.mock.timers.tick(0);
  scrolled = true;
  between.render({ 結論: 2300 });
  t.mock.timers.tick(450);
  assert.equal(between.box.scrollTop, under(2000));
});

test('算讀者捲動的：滾輪、觸控、捲動鍵、拖捲軸；點文字、打字、程式捲動不算', () => {
  const { box } = articleWindow({ 結論: 2000 });
  let count = 0;
  const detach = watchReaderScroll(box, () => { count += 1; });
  const page = box.ownerDocument;
  for (const no of [
    () => box.dispatchEvent(event('scroll')),
    () => box.dispatchEvent(event('pointerdown', { button: 0, offsetX: 100 })),
    () => page.dispatchEvent(event('keydown', { key: 'a' })),
  ]) { no(); assert.equal(count, 0); }
  const hand = [
    () => box.dispatchEvent(event('wheel')),
    () => box.dispatchEvent(event('touchmove')),
    () => box.dispatchEvent(event('pointerdown', { button: 0, offsetX: 590 })),
    () => page.dispatchEvent(event('keydown', { key: 'PageDown' })),
  ];
  hand.forEach((act, i) => { act(); assert.equal(count, i + 1); });
  // 輸入框裡的方向鍵和空白鍵是在打字；網頁本身的才是捲動
  const key = (k, editable) => ({ type: 'keydown', key: k, target: { closest: () => (editable ? {} : null) } });
  for (const k of ['ArrowUp', 'ArrowDown', ' ']) {
    page.press(key(k, true));
    assert.equal(count, hand.length, `輸入框 ${k}`);
  }
  for (const k of ['ArrowUp', 'ArrowDown', ' ']) page.press(key(k, false));
  assert.equal(count, hand.length + 3);
  // 標題旁的觀念卡按鈕自己會捲動視窗；別的按鈕不會
  box.press({ type: 'click', target: { closest: () => null } });
  assert.equal(count, hand.length + 3);
  box.press({ type: 'click', target: { closest: (s) => (s === '[data-wiki-jump]' ? {} : null) } });
  assert.equal(count, hand.length + 4);
  count = hand.length;
  detach();
  hand.forEach((act) => act());
  assert.equal(count, hand.length);
});

/** An article of blocks 100 px high, [tag, text, heading id?]; drawing it again replaces every block. */
function readingWindow(blocks) {
  const { box } = articleWindow({});
  const header = { offsetHeight: HEADER };
  const style = new Map();
  let shown = [];
  const draw = (next) => {
    shown = next.map(([tagName, textContent, id = ''], i) => ({
      tagName, textContent, id, closest: () => null,
      getBoundingClientRect: () => ({ top: BOX_TOP + HEADER + i * 100 - box.scrollTop, bottom: BOX_TOP + HEADER + (i + 1) * 100 - box.scrollTop }),
    }));
  };
  Object.assign(box, {
    style: { setProperty: (k, v) => style.set(k, v), removeProperty: (k) => style.delete(k) },
    getBoundingClientRect: () => ({ top: BOX_TOP, bottom: BOX_TOP + 600, width: 600 }),
    querySelector: () => header,
    querySelectorAll: () => shown,
  });
  draw(blocks);
  return { box, draw, style, at: (text) => shown.find((b) => b.textContent === text).getBoundingClientRect().top };
}
const ARTICLE = [
  ['H2', '一', '一'], ['P', '甲'], ['P', '乙'], ['H2', '結論', '結論'], ['P', '丙'], ['P', '丁'], ['P', '戊'], ['H2', '三', '三'], ['P', '己'],
  ...Array.from({ length: 10 }, (_, i) => ['P', `尾 ${i}`]),
];
const NEW = (n) => Array.from({ length: n }, (_, i) => ['P', `新 ${i}`]);

test('讀到一半文章換了內容：眼前那一段留在原處，瀏覽器的捲動錨定只在這次關掉', () => {
  const frames = [];
  globalThis.requestAnimationFrame = (fn) => frames.push(fn);
  try {
    for (const n of [0, 1, 12]) {
      const { box, draw, style, at } = readingWindow(ARTICLE);
      box.scrollTop = 430; // 丙 is partly under the header
      const y = at('丙');
      const restore = captureReadingPlace(box);
      assert.equal(style.get('overflow-anchor'), 'none');
      draw([ARTICLE[0], ...NEW(n), ...ARTICLE.slice(1)]);
      restore();
      assert.equal(at('丙'), y, `加 ${n} 段`);
      while (frames.length) frames.shift()();
      assert.equal(style.size, 0);
    }
  } finally {
    delete globalThis.requestAnimationFrame;
  }
});

test('眼前的字變了：轉成簡體照節內順序、改寫了找下一段、整節改掉看標題、都沒有就不動', () => {
  globalThis.requestAnimationFrame = () => 0;
  try {
    const read = (next) => {
      const w = readingWindow(ARTICLE);
      w.box.scrollTop = 430;
      const restore = captureReadingPlace(w.box);
      w.draw(next);
      restore();
      return w.box.scrollTop;
    };
    const [a, b] = [ARTICLE.slice(0, 1), ARTICLE.slice(1)];
    const extra = [...a, ...NEW(3), ...b];
    assert.equal(read(extra.map(([tag, text, id]) => [tag, `${text}（简）`, id])), 430 + 300);
    assert.equal(read(extra.map((x) => (x[1] === '丙' ? ['P', '改寫'] : x))), 430 + 300);
    assert.equal(read([...a, ...NEW(3), ['P', '甲'], ['P', '乙'], ['H2', '結論', '結論'], ['P', '全新']]), 430 + 300);
    assert.equal(read([['P', '別的文章']]), 430);
  } finally {
    delete globalThis.requestAnimationFrame;
  }
});
