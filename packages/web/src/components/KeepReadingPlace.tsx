import { Component, type RefObject } from 'react';
import { captureReadingPlace } from '../utils/sectionScroll';

interface KeepReadingPlaceProps {
  box: RefObject<HTMLElement>;
  /** Whether the reader has scrolled; otherwise the section link decides where the window stands. */
  readerScrolled: RefObject<boolean>;
  /** The link being read (article and navigation): another one starts at its own place. */
  link: string;
  /** What the article is drawn from: a change while the reader is reading keeps their place. */
  content: readonly unknown[];
}

/**
 * 讀到一半文章換了內容（API 的版本、簡體字、觀念卡晚到）：讀者眼前的那一段留在原處。
 * 要在 React 改 DOM 之前量位置，只有 class 元件的 getSnapshotBeforeUpdate 做得到。
 */
export default class KeepReadingPlace extends Component<KeepReadingPlaceProps> {
  getSnapshotBeforeUpdate(prev: KeepReadingPlaceProps): (() => void) | null {
    const { box, readerScrolled, link, content } = this.props;
    if (!box.current || !readerScrolled.current || prev.link !== link) return null;
    return content.some((c, i) => c !== prev.content[i]) ? captureReadingPlace(box.current) : null;
  }

  componentDidUpdate(_props: KeepReadingPlaceProps, _state: unknown, restore: (() => void) | null): void {
    restore?.();
  }

  render(): null {
    return null;
  }
}
