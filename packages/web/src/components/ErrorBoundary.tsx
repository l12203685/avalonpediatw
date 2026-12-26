import { Component, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  fallback: ReactNode;
  children: ReactNode;
}

/**
 * 一小塊畫面壞掉（資料形狀不對、點開才載入的程式檔抓不到）時顯示 fallback，不讓整頁變空白。
 * 自己一個檔案：擂台頁也用，不必為了它把 FeatureStudiesPanel 的圖表程式一起載入。
 */
export default class ErrorBoundary extends Component<ErrorBoundaryProps, { hasError: boolean }> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false };
  }
  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }
  componentDidCatch(error: unknown): void {
    // eslint-disable-next-line no-console
    console.error('[ErrorBoundary] render error', error);
  }
  render(): ReactNode {
    return this.state.hasError ? this.props.fallback : this.props.children;
  }
}
