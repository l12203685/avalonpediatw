/** 百科章節連結的捲動（src/utils/sectionScroll.ts）：假的文章視窗，照瀏覽器的規則量位置，不需要瀏覽器。 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { scrollToSection, watchReaderScroll } from '../src/utils/sectionScroll.ts';

const BOX_TOP = 36;
const HEADER = 52;

/** An article window with headings at the given offsets; a replaced (detached) heading measures 0, as in a browser. */
function articleWindow(headings) {
  const box = new EventTarget();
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
    ownerDocument: new EventTarget(),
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
  detach();
  hand.forEach((act) => act());
  assert.equal(count, hand.length);
});
