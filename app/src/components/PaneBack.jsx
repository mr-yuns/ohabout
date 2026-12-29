import React from 'react';
import { Icon } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';

// 좁은 창(본문 카드 700px 이하)에서 옆 칸(스레드·방 정보)이 본문 카드 전체를 덮을 때 머리 왼쪽에 놓는 ‘‹ 채널 이름’ 뒤로 단추.
// 넓을 때는 CSS 가 숨겨요(chatFidelity.css 의 .c-pback). esc 는 옆 칸을 닫는 기존 동작 그대로예요.
export default function PaneBack({ title, onClick }) {
  const { t } = useT();
  return (
    <button type="button" className="c-pback" aria-label={t('misc.pane.back', { title })} title={`${t('misc.pane.back', { title })} · esc`} onClick={onClick}>
      <Icon.Left size={13} /><span>{title}</span>
    </button>
  );
}
