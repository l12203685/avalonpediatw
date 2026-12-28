/**
 * 局勢樹在畫面上的文字：任務順序、湖的宣告、節點的名字。畫的時候才呼叫，換語言會跟著換。
 * 跟 stateTree.ts 分開：那一份也在統計 Worker 裡跑，Worker 不需要翻譯。
 */
import { tx, txLocale, txSentence } from '../../../i18n/tx';
import type { LakeKey } from './lakeKeys';
import type { StateNode } from './stateTree';

/** 任務順序（藍紅紅）→ 現在語言的寫法；英文寫 BRR。 */
export const seqText = (seq: string): string => (txLocale() === 'en' ? seq.replace(/藍/g, 'B').replace(/紅/g, 'R') : txSentence(seq));

const claimText = (claim: string): string => (claim === 'o' ? tx('說好') : claim === 'x' ? tx('說壞') : claim);

/** 湖分支的文字。 */
export function lakeKeyLabel(key: LakeKey): string {
  if (key === '-') return tx('未記錄');
  if (key === '?') return tx('陣營不明');
  if (key.length === 1) return claimText(key);
  if (key[0] === 'B' || key[0] === 'R') return key[0] === 'B' ? tx`藍持湖${claimText(key[1])}` : tx`紅持湖${claimText(key[1])}`;
  return key[1] === '+' ? tx`${claimText(key[0])}・屬實` : tx`${claimText(key[0])}・不實`;
}

/** 節點的名字（畫的時候才算，換語言會跟著換）：全部、藍紅、湖1 說好、其他。 */
export function nodeLabel(node: Pick<StateNode, 'kind' | 'seq' | 'round' | 'path'>): string {
  if (node.kind === 'root') return tx('全部');
  if (node.kind === 'other') return tx('其他');
  if (node.kind === 'lake') return tx`湖${node.round - 1} ${lakeKeyLabel(node.path[node.path.length - 1].key)}`;
  return seqText(node.seq);
}
