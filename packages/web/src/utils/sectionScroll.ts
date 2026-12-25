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
const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
/** On a button that scrolls the article window itself (WikiConceptCards: to the cards of a section). */
const JUMP = '[data-wiki-jump]';

const within = (target: EventTarget | null, selector: string): boolean => !!(target as Element | null)?.closest?.(selector);

/**
 * Calls `onScroll` when the reader scrolls the window by hand (wheel, touch, keys, dragging the scrollbar) or presses a
 * button that scrolls it. Positions are not compared: a changed article or converted text moves scrollTop without the reader. Returns the detach function.
 */
export function watchReaderScroll(box: HTMLElement, onScroll: () => void): () => void {
  const page = box.ownerDocument;
  const onKey = (e: KeyboardEvent): void => {
    if (SCROLL_KEYS.has(e.key) && !within(e.target, EDITABLE)) onScroll();
  };
  const onPointer = (e: PointerEvent): void => {
    if (e.button === 1 || (e.target === box && e.offsetX >= box.clientWidth)) onScroll();
  };
  const onClick = (e: MouseEvent): void => {
    if (within(e.target, JUMP)) onScroll();
  };
  box.addEventListener('wheel', onScroll, { passive: true });
  box.addEventListener('touchmove', onScroll, { passive: true });
  box.addEventListener('pointerdown', onPointer);
  box.addEventListener('click', onClick);
  // after a click on plain text the browser scrolls the window by keys while the key events go to <body>
  page.addEventListener('keydown', onKey);
  return (): void => {
    box.removeEventListener('wheel', onScroll);
    box.removeEventListener('touchmove', onScroll);
    box.removeEventListener('pointerdown', onPointer);
    box.removeEventListener('click', onClick);
    page.removeEventListener('keydown', onKey);
  };
}

const scaleOf = (box: HTMLElement): number => (box.offsetWidth ? box.getBoundingClientRect().width / box.offsetWidth : 1) || 1;

/** The article's blocks under each heading id, in document order; the heading itself comes first. */
function blocksBySection(box: HTMLElement): Map<string, HTMLElement[]> {
  const sections = new Map<string, HTMLElement[]>();
  let current: HTMLElement[] = [];
  sections.set('', current);
  for (const el of Array.from(box.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6, p, li, pre, tr, blockquote'))) {
    if (within(el, '[data-wiki-modal-header]')) continue;
    if (/^H[1-6]$/.test(el.tagName) && el.id) {
      current = [];
      sections.set(el.id, current);
    }
    current.push(el);
  }
  return sections;
}

/**
 * Remembers which blocks the reader has in view; call it right before the article's DOM changes, and the returned
 * function right after. That puts the first of them that is still there back at the same height: the same heading or the
 * same text, else the same place in a section with as many blocks (text converted to zh-CN), else the section's heading,
 * else the same scrollTop. The browser's own scroll anchoring is off just for this change: it follows DOM nodes, and
 * React reuses those for other text.
 */
export function captureReadingPlace(box: HTMLElement): () => void {
  const scrollTop = box.scrollTop;
  const frame = box.getBoundingClientRect();
  const top = frame.top + (box.querySelector<HTMLElement>('[data-wiki-modal-header]')?.offsetHeight ?? 0) * scaleOf(box);
  const inView: { section: string; index: number; count: number; text: string; y: number; headingY: number }[] = [];
  for (const [section, blocks] of blocksBySection(box)) {
    blocks.forEach((el, index) => {
      const r = el.getBoundingClientRect();
      if (r.bottom <= top || r.top >= frame.bottom) return;
      const headingY = blocks[0].getBoundingClientRect().top;
      inView.push({ section, index, count: blocks.length, text: el.textContent ?? '', y: r.top, headingY });
    });
  }
  box.style.setProperty('overflow-anchor', 'none');

  return (): void => {
    const sections = blocksBySection(box);
    const all = Array.from(sections.values()).flat();
    const find = (): [HTMLElement, number] | null => {
      for (const b of inView) {
        const same = sections.get(b.section) ?? all; // the heading was renamed: the text may still be there
        if (b.section && b.index === 0 && sections.has(b.section)) return [same[0], b.y];
        if (!b.text.trim()) continue;
        const el = same
          .map((el, i) => ({ el, away: Math.abs(i - b.index) }))
          .filter(({ el }) => el.textContent === b.text)
          .sort((x, y) => x.away - y.away)[0]?.el;
        if (el) return [el, b.y];
      }
      for (const b of inView) {
        const same = sections.get(b.section);
        if (same?.length === b.count) return [same[b.index], b.y];
      }
      const first = inView.find((b) => b.section && sections.has(b.section));
      return first ? [sections.get(first.section)![0], first.headingY] : null;
    };
    const hit = find();
    box.scrollTop = hit ? box.scrollTop + (hit[0].getBoundingClientRect().top - hit[1]) / scaleOf(box) : scrollTop;
    // back on for late images, once the browser has laid this change out
    requestAnimationFrame(() => requestAnimationFrame(() => box.style.removeProperty('overflow-anchor')));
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
    const delta = (el.getBoundingClientRect().top - box.getBoundingClientRect().top) / scaleOf(box);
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
