import { createElement, Fragment, type ReactNode } from 'react';
import { txKey, txSentence } from '../i18n/tx';

/** 句子中間有元件時用：``txNode`看${<b>說明</b>}再送出` ``。元件的順序跟著那個語言的句子走。說明見 i18n/tx.ts。 */
export function txNode(strings: TemplateStringsArray, ...nodes: ReactNode[]): ReactNode {
  const parts = txSentence(txKey(strings)).split(/(\{\d+(?:\|[^|{}]*\|[^|{}]*)?\})/);
  return createElement(Fragment, null, ...parts.map((part) => {
    const slot = /^\{(\d+)(?:\|([^|{}]*)\|([^|{}]*))?\}$/.exec(part);
    if (!slot) return part;
    const node = nodes[Number(slot[1])];
    return slot[2] === undefined ? node : Number(node) === 1 ? slot[2] : slot[3];
  }));
}
