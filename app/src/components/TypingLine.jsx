import React from 'react';
import { useT } from '../lib/i18n.jsx';

// 입력 중 표시: 메시지 목록 안에 줄을 넣지 않고, 입력칸 위에 떠 있는 자리(.dock > .typing-line, 목록 아래 여백 위)에 글만 바꿔 넣어요.
// 누가 입력하기 시작하거나 멈춰도 목록 높이·스크롤 자리가 바뀌지 않아 목록이 위아래로 움직이지 않아요(예전에는 목록 끝에 줄이 생겼다 없어졌어요).
// 자리는 늘 그려 두고(읽어 주기 프로그램이 바뀐 글을 알리게 role="status") 아무도 없으면 비워 둬요.
export default function TypingLine({ names = [] }) {
  const { t } = useT();
  return (
    <div className="typing-line" role="status" aria-live="polite">
      {names.length > 0 && <span>{t('chat.room.typing', { names: names.join(', '), n: names.length })}</span>}
    </div>
  );
}
