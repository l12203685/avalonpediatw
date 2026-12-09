/**
 * AI騎士「個性化發言」在對局裡的時機（站長 2026-12-09）。台詞的檢查與挑句在 `services/knightLines.ts`。
 *
 * 做法：每次房間狀態廣播時，把房間「看」一遍（`observe`），和上一次看到的比，有新發生的事就回傳要說的話。
 * 純函式式、不碰 socket；`GameServer.broadcastRoomState` 把回傳的句子用 `emitBotChat` 發出去。
 *
 * 時機與不洩漏角色（原因見 `services/knightLines.ts` 的檔頭）：
 *   - greet        這間房第一次離開大廳（開局）時，每位有寫台詞的騎士各說一次。
 *   - questSuccess 一個任務結果出來、這位騎士在任務隊上、結果是成功。隊伍與結果都是公開資訊；不分好人壞人，只要在隊上就說。
 *   - questFail    同上，結果是失敗。
 *   - win / lose   遊戲真的結束（`ended`、有勝負）以後，看這位騎士所屬陣營有沒有贏。身分此時已全部公開。
 *                  房主取消（host_cancelled）不說。藍方三次任務成功但還沒刺殺時局沒結束，不說。
 *   - 同一局、同一位騎士、同一個時機最多說一次（第一次出現的時候）。
 *   - 沒寫台詞的時機不說話，跟以前一樣；不是 AI騎士 的機器人（百科AI）、別人的騎士都不受影響。
 */

import type { Room } from '@avalon/shared';
import { pickKnightLine, type KnightLines, type LineSlot } from '../services/knightLines';

export interface KnightLineSpeech {
  botId: string;
  slot: LineSlot;
  text: string;
}

interface RoomTrack {
  started: boolean;
  questsSeen: number;
  endedHandled: boolean;
  used: Map<string, Set<LineSlot>>;
}

export class KnightLineTalk {
  private readonly rooms = new Map<string, RoomTrack>();

  constructor(private readonly rng: () => number = Math.random) {}

  /** 這一局結束、房間刪除時呼叫，清掉記錄。 */
  forget(roomId: string): void {
    this.rooms.delete(roomId);
  }

  /**
   * 看一次房間，回傳這次該說的話。`linesOf(botId)` 回那位機器人（AI騎士）的台詞，不是騎士或沒寫 → null。
   */
  observe(roomId: string, room: Room, linesOf: (botId: string) => KnightLines | null): KnightLineSpeech[] {
    if (room.state === 'lobby') {
      // 大廳（包含再來一局回到大廳）：下一局重新算。
      this.rooms.delete(roomId);
      return [];
    }
    let track = this.rooms.get(roomId);
    const out: KnightLineSpeech[] = [];

    const say = (botId: string, slot: LineSlot, lines: KnightLines): void => {
      const t = this.rooms.get(roomId);
      if (!t) return;
      const used = t.used.get(botId) ?? new Set<LineSlot>();
      if (used.has(slot)) return;
      const text = pickKnightLine(lines, slot, this.rng);
      if (!text) return;
      used.add(slot);
      t.used.set(botId, used);
      out.push({ botId, slot, text });
    };
    const botIds = (): string[] => Object.keys(room.players).filter((id) => room.players[id]?.isBot);

    if (!track) {
      // 這個房間第一次被看到不是大廳 = 開局（或伺服器重開後接回一局進行中的遊戲：已經打過的任務不再補說）。
      track = { started: true, questsSeen: room.questHistory?.length ?? 0, endedHandled: room.state === 'ended', used: new Map() };
      this.rooms.set(roomId, track);
      if (track.questsSeen === 0 && room.state !== 'ended') {
        for (const id of botIds()) {
          const lines = linesOf(id);
          if (lines) say(id, 'greet', lines);
        }
      }
      return out;
    }

    const history = room.questHistory ?? [];
    for (let i = track.questsSeen; i < history.length; i++) {
      const rec = history[i];
      const slot: LineSlot = rec.result === 'success' ? 'questSuccess' : 'questFail';
      for (const id of rec.team) {
        if (!room.players[id]?.isBot) continue;
        const lines = linesOf(id);
        if (lines) say(id, slot, lines);
      }
    }
    track.questsSeen = history.length;

    if (room.state === 'ended' && !track.endedHandled) {
      track.endedHandled = true;
      if (room.evilWins !== null && room.endReason !== 'host_cancelled') {
        for (const id of botIds()) {
          const team = room.players[id]?.team;
          if (team !== 'evil' && team !== 'good') continue;
          const won = team === 'evil' ? room.evilWins === true : room.evilWins === false;
          const lines = linesOf(id);
          if (lines) say(id, won ? 'win' : 'lose', lines);
        }
      }
    }
    return out;
  }
}
