import StartPage from './StartPage';

/**
 * #play（#來玩）：站長 2026-12-02「上方列表 [首頁] 就包含了 [一起玩] & [一起做] 所以不用重複顯示這兩塊」——
 * 不再是另一頁，打開首頁並捲到「一起玩阿瓦隆」那一塊。舊連結照樣能用。
 */
export default function PlayPage(): JSX.Element {
  return <StartPage focus="play" />;
}
