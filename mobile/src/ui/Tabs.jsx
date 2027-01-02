// 아래 탭 넷(채널 · DM · 에이전트 · 서비스 봇). 목록과 대화 어디서나 같은 자리에 있고, 설정·찾기처럼 잠깐 들르는 화면과 키보드가 떠 있는 동안에는 숨어요.
// 그림만 두고(소유자 결정 2026-12-29), 고른 탭은 채운 그림과 옅은 알약이에요. 화면 이동 규칙은 tabStacks.js.
import React from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Icon, haptic, useTick } from './parts.jsx';
import './sidePanel.css';

// label·name 은 사전 키예요(그릴 때 t 로 읽음, 언어를 바꾸면 따라 바뀜).
export const TABS = [
  { id: 'channel', label: 'nav.lists.channel', icon: 'Channels' },
  { id: 'dm', label: 'nav.lists.dm', icon: 'Dm' },
  { id: 'ai', label: 'nav.lists.agent', icon: 'Bot' },
  { id: 'svc', label: 'nav.lists.svcbot', icon: 'ServiceBot' },
];

// 빨간 숫자 = 나를 부름·나에게 온 글·내 답 대기, 점 = 채널의 새 글·새 답변·일하는 서비스 봇(Mac 막대와 같음)
export function tabMark(id, counts = {}) {
  if (id === 'channel') return counts.mentions ? { kind: 'count', what: 'mentions', n: counts.mentions } : counts.channels ? { kind: 'dot' } : null;
  if (id === 'dm') return counts.dms ? { kind: 'count', what: 'unread', n: counts.dms } : null; // 모두 나에게 온 글이라 목록 줄처럼 수로
  if (id === 'ai') return counts.agentWaits ? { kind: 'count', what: 'tasks', n: counts.agentWaits } : counts.agentNews ? { kind: 'dot', what: 'answer' } : null;
  if (id === 'svc') return counts.botWaits ? { kind: 'count', what: 'tasks', n: counts.botWaits } : counts.botRunning ? { kind: 'dot', what: 'working' } : null;
  return null;
}

// 화면 읽기 이름은 보이는 배지(tabMark)와 같은 것을 말해요: 숫자면 무엇의 수인지(채널 = 나를 멘션한 메시지, 다이렉트 메시지 = 안 읽은 메시지, 에이전트·서비스 봇 = 답을 기다리는 작업), 점이면 새 메시지
export function tabAria(t, name, mark) {
  if (mark?.kind === 'count') return t({ tasks: 'mobile.tabs.taskCount', unread: 'mobile.tabs.unreadCount' }[mark.what] || 'mobile.tabs.mentionCount', { name, n: mark.n });
  if (mark?.kind === 'dot' && mark.what === 'working') return t('nav.rail.working', { label: name }); // Mac 막대와 같은 말
  if (mark?.kind === 'dot') return t(mark.what === 'answer' ? 'mobile.tabs.newAnswer' : 'mobile.tabs.newDot', { name });
  return name;
}

/** hidden: 탭이 없는 화면. svc: 서비스 봇을 쓰는 계정(아니면 탭 셋) */
export function TabBar({ tab, counts, onTab, svc = true, hidden = false }) {
  const { t } = useT();
  const tabs = svc ? TABS : TABS.filter((x) => x.id !== 'svc');
  const at = Math.max(0, tabs.findIndex((tb) => tb.id === tab));
  return (
    <nav className={`tabbar${hidden ? ' away' : ''}`} inert={hidden || undefined} aria-label={t('mobile.tabs.bar')} style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))`, '--tab-n': tabs.length, '--tab-i': at }}>
      <span className="tab-pill" aria-hidden="true"><i /></span>
      {tabs.map((tb) => {
        const on = tab === tb.id;
        const mark = tabMark(tb.id, counts);
        const Glyph = (on && Icon[`${tb.icon}Fill`]) || Icon[tb.icon]; // 고른 탭은 채운 아이콘
        return (
          <button key={tb.id} type="button" className={`tab${on ? ' on' : ''}`} aria-current={on ? 'page' : undefined} aria-label={tabAria(t, t(tb.label), mark)} onClick={() => { haptic('select'); onTab(tb.id); }}>
            <span className="tab-icon" aria-hidden="true">
              <Glyph size={25} sw={1.6} />
              {mark?.kind === 'count' ? <TabBadge n={mark.n} /> : mark ? <span className="tab-dot" /> : null}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

// 탭 숫자: 그린 뒤 바뀔 때만 톡 나타납니다(parts.jsx 의 useTick, ui/motion.css 의 .tick).
function TabBadge({ n }) {
  const tick = useTick(n);
  return <span key={tick ? n : 'n'} className={`tab-badge${tick ? ' tick' : ''}`}>{n > 99 ? '99+' : n}</span>;
}
