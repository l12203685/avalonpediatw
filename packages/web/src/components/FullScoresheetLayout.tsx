import { useMemo } from 'react';
import { Room, Player } from '@avalon/shared';
import { RecordSheet } from './records/RecordSheet';
import { practiceRecordGame } from '../utils/practiceReplayText';
import { seatChar } from '../utils/recordAdapters';
import { seatOf } from '../utils/seatDisplay';

interface FullScoresheetLayoutProps {
  room: Room;
  currentPlayer: Player;
}

/**
 * 對局中的牌譜（房間頂端的牌譜按鈕、我的騎士頁的局）：全站共用的牌譜圖（components/records/RecordSheet.tsx），
 * 跟牌譜紀錄、每日一題同一套（站長 2026-12-13「系統要一致」）。房間先轉成 RecordGame（practiceRecordGame）。
 * 持湖人自己看得到驗出來的結果，其他人看宣告。打完才能開「顯示角色」「顯示名稱」。
 */
export default function FullScoresheetLayout({ room, currentPlayer }: FullScoresheetLayoutProps): JSX.Element {
  // 持湖人自己看得到驗出來的結果只限對局中；結束後跟大家一樣用宣告（結束後的牌譜是要複製出去的）
  const ended = room.state === 'ended';
  const game = useMemo(() => practiceRecordGame(room, ended ? {} : { viewerId: currentPlayer.id }), [room, ended, currentPlayer.id]);
  const mySeat = seatOf(currentPlayer.id, room.players);
  return (
    <RecordSheet
      game={game}
      toggles={room.state === 'ended'}
      text={room.state === 'ended' ? true : undefined}
      highlightSeat={mySeat > 0 ? seatChar(mySeat) : undefined}
      className="w-full"
    />
  );
}
