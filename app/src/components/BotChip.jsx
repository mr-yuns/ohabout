// 채널 머리글의 내 봇 칩: "내 봇 · 이름"을 누르면 내 봇 선택 창(AiSetup.jsx)이 열려요. 이 대화 봇의 플랫폼·모델(기본 따르기·고정·쉬기, 모델·추론 강도)만 그 자리에서 바꿔요.
// 채팅방의 봇은 여기서, 작업 공간의 플랫폼·모델·폴더·스위치는 작업 공간 패널(머리줄의 플랫폼·폴더 칩, 입력칸 아래 모델, ⋯ 메뉴)에서, 내 역할은 채널 정보의 구성원 구역에서 골라요.
// openNonce: 다른 화면(내 봇이 없을 때 누른 봇 단추 등)이 이 창을 펼치라고 보낸 번호표. 한 번만 써요.
// closeNonce: 고른 봇으로 원래 하려던 동작을 이어 할 때 App 이 이 창을 닫으라고 보낸 번호표.
// onSetupClose: 사람이 이 창을 닫았을 때(바깥 누르기·Esc, 또는 대화가 바뀌어 칩이 사라짐). App 이 기다리던 동작을 이어 하거나 그만둬요(lib/aiFirst.js).
// label: 머리글 너비에 맞춘 글자(lib/layout.js headerFit botName). 'full' "내 봇 · Claude", 'short' 플랫폼 이름만("Claude"·"쉬는 중"), 'icon' 아이콘과 ▾만.
//   어느 때든 aria-label 은 "내 봇 · 이름" 전체예요.
import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../ui.jsx';
import { aiLabelOf } from '../lib/format.js';
import AiSetupMenu, { archivedNote } from './AiSetup.jsx';
import AgentIcon from './AgentIcon.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { useT } from '../lib/i18n.jsx';

let setupSeen = 0;
let closeSeen = 0;
export default function BotChip({ snap, prefs = null, features = null, busyReason, openNonce = 0, closeNonce = 0, label = 'full', onMine, onFollow, onAskBot = null, onToast, onSetupClose }) {
  const { t } = useT();
  const [menu, setMenu] = useState(null);
  const btn = useRef(null);
  const ai = snap.me.ai || 'none';
  const botName = ai === 'none' ? t('chat.room.botChipRest') : aiLabelOf(ai) || ai;
  useEffect(() => {
    if (!openNonce || openNonce === setupSeen) return;
    setupSeen = openNonce;
    setMenu(btn.current);
  }, [openNonce]);
  useEffect(() => {
    if (!closeNonce || closeNonce === closeSeen) return;
    closeSeen = closeNonce;
    setMenu(null);
  }, [closeNonce]);
  const opened = useRef(false);
  opened.current = !!menu;
  const closed = useRef(onSetupClose);
  closed.current = onSetupClose;
  useEffect(() => () => { if (opened.current) closed.current?.(); }, []);
  return (
    <>
      {/* 이름은 보이는 글자 그대로(좁아 글자가 숨어도 같은 이름). 보관한 대화는 눌러도 열리지 않지만 초점은 받아 까닭(말풍선)을 읽을 수 있게 aria-disabled 로 둬요. */}
      <button type="button" ref={btn} className={`bot-head-chip ai-switch${label === 'icon' ? ' compact' : label === 'short' ? ' short' : ''}`} aria-haspopup="menu" aria-expanded={!!menu} aria-disabled={!onMine || undefined}
        onClick={(e) => { if (onMine) setMenu(e.currentTarget); }}
        aria-label={t('chat.room.botChip', { name: botName })} title={onMine ? t('chat.room.botChipChange') : archivedNote()}>
        {/* 플랫폼 아이콘(설정 › 에이전트 연결과 같은 것, components/AgentIcon.jsx) */}
        <AgentIcon icon={agentIconOf(ai)} label={aiLabelOf(ai)} size={14} />
        {label !== 'icon' && <span className="ai-switch-text">{label === 'short' ? (ai === 'none' ? t('chat.room.botChipRestShort') : botName) : t('chat.room.botChip', { name: botName })}</span>}<Icon.Down size={label === 'short' ? 10 : 12} />{/* 좁을 때(short)도 작은 ▾ 를 둬 누르는 단추로 읽히게 */}
      </button>
      {menu && <AiSetupMenu anchor={menu} snap={snap} prefs={prefs} features={features} busyReason={busyReason} onMine={onMine} onFollow={onFollow} onAskBot={onAskBot} onToast={onToast} onClose={() => { setMenu(null); onSetupClose?.(); }} />}
    </>
  );
}
