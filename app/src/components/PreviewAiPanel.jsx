import React, { useEffect, useRef, useState } from 'react';
import AiPanel, { useAiLog } from './WorkspacePanel.jsx';

// 분할한 대화 화면에서 포커스가 없는 칸(미리보기)의 내 AI 창.
// 내 AI 와 나눈 기록·진행·승인은 메인 프로세스에 방마다 있어 그 방 번호로 바로 읽고 보냅니다(포커스 칸이 아니어도 됨).
// 이 Mac 의 방 상태(폴더·준비·AI 를 쓸 수 있는지)는 캐시에 둔 것으로 먼저 그리고, 열 때 한 번 다시 읽고, 메인이 바뀌었다고 알리면 바꿉니다.
export default function PreviewAiPanel({ roomId, initialLocal = null, onLocal, ...rest }) {
  const log = useAiLog(roomId);
  const [local, setLocal] = useState(initialLocal);
  const report = useRef(onLocal);
  report.current = onLocal;
  useEffect(() => {
    let alive = true;
    const take = (loc) => {
      if (!alive || loc?.roomId !== roomId) return;
      setLocal(loc);
      report.current?.(loc);
    };
    window.room.local(roomId).then(take).catch(() => {});
    const off = window.room.onRoomLocal?.(take);
    return () => { alive = false; off?.(); };
  }, [roomId]);
  return <AiPanel {...rest} log={log} local={local} onLocal={(loc) => { if (loc?.roomId === roomId) { setLocal(loc); report.current?.(loc); } }} />;
}
