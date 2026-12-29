// 대화(Room.jsx)와 스레드(ThreadPanel.jsx)의 사진·동영상을 앞뒤로 넘겨 보는 창을 여닫는 일. 그리는 것은 FilePreview.jsx 의 ShotPreview 예요.
// 창은 메시지 줄이 아니라 대화가 들고 있어요: 보는 사이 그 줄이 화면에서 빠져도 창이 남아요. 지워지거나 차단한 글의 것은 바로 빠지고 옆 장으로 가요(옆 장이 없으면 닫음).
// 대화는 움직이지 않아요: 옛 글은 이 창만의 묶음(lib/shotPages.js)에 받고, 어디까지 넘겨 봤든 닫으면 연 자리와 초점으로 돌아와요.
import React, { useEffect, useRef, useState } from 'react';
import { shotsOf, useShotRows } from '../lib/shots.js';
import { useShotPages } from '../lib/shotPages.js';
import { useStableCallback } from '../lib/useStableCallback.js';
import { ShotPreview } from './FilePreview.jsx';

const rows = (messages) => shotsOf(messages, { room: window.room });
function Shots({ start, chat, ...rest }) {
  const seen = useRef(start.m.id);
  const { messages, ends, lost } = useShotPages({ start, ...chat, room: window.room, seen });
  const list = useShotRows(window.room, messages, rows);
  return <ShotPreview start={start} list={list} ends={ends} seen={seen} lost={lost} {...rest} />;
}

/**
 * place: 이 대화의 이름(바뀌면 창을 닫음) · chat: 넘겨 볼 글 { messages, more: { prev, next }, head, roomId, threadId, userId, dm }(shotPages.js) · members: 구성원 줄(봇 글의 이름을 대화와 같게)
 * → { onShot(글, 파일): 열기, shotWindow: 그릴 것 }
 */
export function useShotWindow({ place, chat, source, members, onWorkspaceFile, onToast }) {
  const [open, setOpen] = useState(null);
  const start = open?.place === place ? open : null;
  useEffect(() => { setOpen((cur) => (cur && cur.place !== place ? null : cur)); }, [place]); // 돌아왔을 때 다시 뜨지 않게
  const onShot = useStableCallback((m, f) => setOpen({ place, key: `${m.id}:${f.id}`, m, f }));
  return { onShot, shotWindow: start ? <Shots key={start.key} start={start} chat={chat} source={source} members={members} onWorkspaceFile={onWorkspaceFile} onClose={() => setOpen(null)} onToast={onToast} /> : null };
}
