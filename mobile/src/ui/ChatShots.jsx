// 대화·스레드(RoomScreen.jsx)와 채널 정보의 모아보기(RoomShelf.jsx)에서 크게 본 채 넘기는 사진·동영상. 그리는 일은 ShotViewer.jsx 가 해요.
// 옛 글은 Mac 과 같은 보기 화면만의 묶음(@app/lib/shotPages.js)에 받아요: 뒤의 대화와 목록은 그대로이고, 어디까지 넘겨 봤든 닫으면 연 자리예요.
import React, { useRef } from 'react';
import { useShotPages } from '@app/lib/shotPages.js';
import { useShotRows } from '@app/lib/shots.js';
import ShotViewer from './ShotViewer.jsx';

/** chat: 넘겨 볼 글(shotPages.js) · rows(글들): 보이는 차례의 줄 { key, m, f } · newest: 새것부터인 목록(앞뒤가 뒤집힘) */
export default function ChatShots({ room, roomId, start, chat, rows, newest = false, ...rest }) {
  const seen = useRef(start.m.id);
  const { messages, ends, lost } = useShotPages({ start, ...chat, room, roomId, seen });
  const list = useShotRows(room, messages, rows);
  return <ShotViewer room={room} roomId={roomId} start={start} play list={list} ends={newest ? { prev: ends.next, next: ends.prev } : ends} newest={newest} seen={seen} lost={lost} {...rest} />;
}

/** 대화의 스크롤 칸(box)에서 그 사진의 작은 칸. 닫는 중(closing)에는 지금 보이는 것만(없으면 그 자리에서 흐려져요) */
export const shotCell = (box, key, closing) => shownCell(box, box?.querySelector(`[data-shot="${key}"]`) || null, closing);
/** 그 칸. 닫는 중에는 스크롤 칸(box) 안에 보이는 것만 */
export function shownCell(box, cell, closing) {
  if (!cell || !closing) return cell;
  const [a, b] = [cell.getBoundingClientRect(), box.getBoundingClientRect()];
  return a.bottom < b.top + 40 || a.top > b.bottom - 40 ? null : cell;
}
