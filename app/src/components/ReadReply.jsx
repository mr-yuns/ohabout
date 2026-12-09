import { useEffect, useRef, useState } from 'react';
import { useDialogOpen } from '../ui.jsx';
import { useMacAway } from '../lib/macAway.js';

// 새 답변 읽음: 이 작업이 화면에 보이고(이 컴포넌트를 그리는 조건, Home.jsx SoloView) 창이 앞에 있으면 바로 읽음 처리합니다.
// 답 본문까지 스크롤하지 않아도 됩니다(목록·탭의 파란 점이 작업을 보는 즉시 꺼지게). 다른 창·대화 상자가 덮고 있거나 Mac 이 자리 비움(잠금·잠자기·입력 없음)이면 기다렸다가 돌아오면 다시 봐요.
// "다음 새 답변"으로 왔으면(jump) 기록을 받을 때까지 기다려 그 답으로 먼저 스크롤한 뒤 읽음 처리합니다. 기록에서 그 답을 찾지 못해도 작업을 보고 있으니 읽음 처리합니다.
export default function ReadReply({ view, scope, unread, entries, jump, loaded }) {
  const covered = useDialogOpen();
  const away = useMacAway(); // null(아직 모름)|true|false
  const entry = entries.findLast(e => e.type === 'ai' && (e.id === unread || e.unreadReply === unread));
  const lastJump = useRef(null);
  const acknowledged = useRef('');
  const jumping = jump?.id === unread;
  const [retry, setRetry] = useState(0); // 화면 밖이라 아직 없는 줄을 그려 달라고 한 뒤 다시 찾는 횟수
  useEffect(() => {
    if (covered || away !== false) return undefined; // away: null(아직 모름)도 기다림
    // 받기 전에 읽음 처리하면 이 컴포넌트가 사라져 그 답으로 스크롤하지 못해요.
    if (jumping && !entry && !loaded) return undefined;
    if (jumping && entry && lastJump.current !== jump) {
      const box = view.current?.querySelector(`[data-eid="${CSS.escape(String(entry.id))}"]`);
      // 긴 기록은 보이는 줄만 그려서(VirtualRows) 화면 밖의 답은 아직 없어요: 그려 달라고 알리고 잠시 뒤 다시 와요.
      if (!box && retry < 8) { window.dispatchEvent(new CustomEvent('ai-reveal', { detail: { id: entry.id } })); setTimeout(() => setRetry((n) => n + 1), 60); }
      if (box) {
        lastJump.current = jump;
        (box.querySelector('.ai-reply > .ai-text') || box).scrollIntoView({ block: 'start', inline: 'nearest' });
        box.tabIndex = -1;
        box.focus({ preventScroll: true });
      }
    }
    let timer;
    const canRead = () => !document.hidden && document.hasFocus() && acknowledged.current !== unread;
    function cancel() { clearTimeout(timer); }
    function check() {
      cancel();
      if (!canRead()) return;
      // 탭을 빠르게 넘기거나 창을 닫을 때 잠시 스쳐 간 작업은 새 답변으로 남깁니다.
      timer = setTimeout(async () => {
        if (!canRead()) return;
        acknowledged.current = unread;
        try {
          if (await window.room.soloReadReply(scope, unread)) return;
        } catch { /* 다음에 창이 앞에 오면 다시 확인합니다. */ }
        if (acknowledged.current === unread) acknowledged.current = '';
      }, 250);
    }
    check();
    window.addEventListener('focus', check);
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', check);
    return () => {
      cancel();
      window.removeEventListener('focus', check);
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', check);
    };
  }, [view, scope, unread, entry, jump, jumping, loaded, covered, away, retry]);
  return null;
}
