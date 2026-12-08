// 채널 머리글의 내 봇 칩: "내 봇 · 이름"을 누르면 내 봇 선택 창(AiSetup.jsx)이 열려요. 이 대화의 봇 플랫폼(기본 따르기·고정·쉬기)·내 역할·참고 폴더·스위치를 그 자리에서 바꿔요.
// 채팅방의 봇은 여기서, 작업 공간의 플랫폼·모델은 작업 공간 패널(머리줄의 플랫폼 칩·입력칸 아래 모델)에서 골라요. 둘을 한 패널에 섞지 않아요.
// openNonce: 다른 화면(방 메뉴의 '내 역할과 AI', 진행 줄의 바로 가기, 폴더 안내, 내 봇이 없을 때 누른 AI 단추)이 이 창을 펼치라고 보낸 번호표. 한 번만 써요.
// closeNonce: 고른 봇으로 원래 하려던 동작을 이어 할 때 App 이 이 창을 닫으라고 보낸 번호표.
// onSetupClose: 사람이 이 창을 닫았을 때(바깥 누르기·Esc, 또는 대화가 바뀌어 칩이 사라짐). App 이 기다리던 동작을 이어 하거나 그만둬요(lib/aiFirst.js).
// compact: 머리글이 좁으면 이름 글자를 빼고 아이콘만 보여요(lib/layout.js headerFit).
import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../ui.jsx';
import { aiLabelOf } from '../lib/format.js';
import AiSetupMenu, { archivedNote } from './AiSetup.jsx';
import AgentIcon from './AgentIcon.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { useT } from '../lib/i18n.jsx';

let setupSeen = 0;
let closeSeen = 0;
export default function BotChip({ snap, local, prefs = null, features = null, busyReason, openNonce = 0, closeNonce = 0, compact = false, onMine, onFollow, onLocal, onToast, onSetupClose }) {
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
      <button type="button" ref={btn} className={`bot-head-chip ai-switch${compact ? ' compact' : ''}`} aria-haspopup="menu" aria-expanded={!!menu} aria-disabled={!onMine || undefined}
        onClick={(e) => { if (onMine) setMenu(e.currentTarget); }}
        aria-label={t('chat.room.botChip', { name: botName })} title={onMine ? t('chat.room.botChipChange') : archivedNote()}>
        {/* 플랫폼 아이콘(설정 › 에이전트 연결과 같은 것, components/AgentIcon.jsx) */}
        <AgentIcon icon={agentIconOf(ai)} label={aiLabelOf(ai)} size={14} />
        {!compact && <span className="ai-switch-text">{t('chat.room.botChip', { name: botName })}</span>}<Icon.Down size={12} />
      </button>
      {menu && <AiSetupMenu anchor={menu} snap={snap} local={local} prefs={prefs} features={features} busyReason={busyReason} onMine={onMine} onFollow={onFollow} onLocal={onLocal} onToast={onToast} onClose={() => { setMenu(null); onSetupClose?.(); }} />}
    </>
  );
}
