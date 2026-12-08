/**
 * 這個程序裡每一局一個識別字串（`PlayerObservation.gameId`，#435）。
 *
 * `owner` 是那一局從頭到尾都在的物件（自我對打：那一局的房間；正式伺服器：那一局的 `GameEngine`）。同一個物件永遠拿到同一個字串，
 * 不同的物件拿到不同的字串；物件被回收後不占記憶體。字串只在這個程序裡有意義（流水號），不寫進任何紀錄。
 */
const ids = new WeakMap<object, string>();
let seq = 0;

export function gameIdOf(owner: object): string {
  let id = ids.get(owner);
  if (id === undefined) {
    id = `g${++seq}`;
    ids.set(owner, id);
  }
  return id;
}
