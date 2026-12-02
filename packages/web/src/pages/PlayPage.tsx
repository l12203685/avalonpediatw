import PlayBlock from '../components/start/PlayBlock';

/** 來玩（#play）：首頁左邊那一塊自己一頁，方便在群組裡分享。 */
export default function PlayPage(): JSX.Element {
  return (
    <div className="relative z-10 mx-auto max-w-4xl overflow-x-hidden px-4 pb-24 pt-4 text-white" data-testid="play-page">
      <PlayBlock />
    </div>
  );
}
