import ContributeBlock from '../components/start/ContributeBlock';

/** 一起做（#join）：首頁右邊那一塊自己一頁，方便分享給想幫忙的人。 */
export default function ContributePage(): JSX.Element {
  return (
    <div className="relative z-10 mx-auto max-w-4xl overflow-x-hidden px-4 pb-24 pt-4 text-white" data-testid="contribute-page">
      <ContributeBlock />
    </div>
  );
}
