/**
 * 打開帶章節的百科連結時，把文章視窗捲到那一節（components/WikiContent.tsx）。
 * 純 DOM、不碰 React：packages/web/tests/section-scroll.test.mjs 用假的視窗測。
 */

/** Space left between the sticky header of the article window and the heading. */
const GAP = 8;
/** The opening animation and late layout (images) are done by then. */
const SETTLE_MS = 450;
const RETRY_MS = 50;
const RETRIES = 20;

const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

/**
 * Calls `onScroll` when the reader scrolls the window by hand (wheel, touch, keys, dragging the scrollbar). Positions
 * are not compared: a changed article or converted text moves scrollTop without the reader. Returns the detach function.
 */
export function watchReaderScroll(box: HTMLElement, onScroll: () => void): () => void {
  const page = box.ownerDocument;
  const onKey = (e: KeyboardEvent): void => {
    if (SCROLL_KEYS.has(e.key)) onScroll();
  };
  const onPointer = (e: PointerEvent): void => {
    if (e.button === 1 || (e.target === box && e.offsetX >= box.clientWidth)) onScroll();
  };
  box.addEventListener('wheel', onScroll, { passive: true });
  box.addEventListener('touchmove', onScroll, { passive: true });
  box.addEventListener('pointerdown', onPointer);
  // after a click on plain text the browser scrolls the window by keys while the key events go to <body>
  page.addEventListener('keydown', onKey);
  return (): void => {
    box.removeEventListener('wheel', onScroll);
    box.removeEventListener('touchmove', onScroll);
    box.removeEventListener('pointerdown', onPointer);
    page.removeEventListener('keydown', onKey);
  };
}

/**
 * Scrolls `box` to the heading with this id as soon as it is rendered, and once more after the layout has settled.
 * Does nothing any more once the reader has scrolled. Returns the cancel function.
 */
export function scrollToSection(box: HTMLElement, section: string, readerScrolled: () => boolean): () => void {
  let tries = 0;
  let timer: ReturnType<typeof setTimeout>;
  // Looked up every time: React may have replaced the heading since (the concept cards and the zh-CN text arrive late),
  // and a detached element measures 0, which put the heading about 100 px too low.
  const find = (): HTMLElement | undefined => Array.from(box.querySelectorAll<HTMLElement>('[id]')).find((x) => x.id === section);
  const place = (el: HTMLElement): void => {
    const header = box.querySelector<HTMLElement>('[data-wiki-modal-header]');
    // the modal scales in (framer-motion): measured distances are scaled, layout distances are not
    const scale = box.offsetWidth ? box.getBoundingClientRect().width / box.offsetWidth : 1;
    const delta = (el.getBoundingClientRect().top - box.getBoundingClientRect().top) / (scale || 1);
    box.scrollTo?.({ top: delta + box.scrollTop - (header?.offsetHeight ?? 0) - GAP });
  };
  const go = (): void => {
    if (readerScrolled()) return;
    const el = find();
    if (el) {
      place(el);
      const placedAt = box.scrollTop;
      timer = setTimeout(() => {
        const now = find();
        if (now && !readerScrolled() && Math.abs(box.scrollTop - placedAt) < 2) place(now);
      }, SETTLE_MS);
    } else if (tries++ < RETRIES) {
      timer = setTimeout(go, RETRY_MS);
    }
  };
  timer = setTimeout(go, 0);
  return (): void => clearTimeout(timer);
}
