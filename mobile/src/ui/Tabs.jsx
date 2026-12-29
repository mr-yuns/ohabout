// 아래 탭 셋(채팅 · 에이전트 · 설정)과 그 옆의 찾기. 채널·DM, 에이전트·서비스 봇은 탭 안의 위쪽 단추로 나눠요(ListRoot.jsx).
// 탭 화면 위로 대화·설정 안쪽 화면이 한 장씩 쌓이고, 탭 막대는 첫 화면에서만 보여요.
import React from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Icon, haptic, useTick } from './parts.jsx';

// label·name 은 사전 키예요(그릴 때 t 로 읽음, 언어를 바꾸면 따라 바뀜).
export const TABS = [
  { id: 'chat', label: 'mobile.tabs.chat', icon: 'Dm' },
  { id: 'ai', label: 'nav.lists.agent', icon: 'Bot' },
  { id: 'settings', label: 'settings.title', icon: 'Gear' },
];

// 빨간 숫자 = 나를 부름·내 답 대기, 회색 점 = 새 글만
export function tabMark(id, counts = {}) {
  if (id === 'chat') return counts.mentions ? { kind: 'count', what: 'mentions', n: counts.mentions } : counts.channels || counts.dms ? { kind: 'dot' } : null;
  if (id === 'ai') return counts.tasks ? { kind: 'count', what: 'tasks', n: counts.tasks } : null;
  if (id === 'settings') return counts.devices ? { kind: 'count', what: 'devices', n: counts.devices } : null;
  return null;
}

// 화면 읽기 이름은 보이는 배지(tabMark)와 같은 것을 말해요: 숫자면 무엇의 수인지(채널 = 나를 멘션한 메시지, 에이전트 = 답을 기다리는 작업), 회색 점이면 새 메시지, 홈의 빨간 점이면 내 차례.
export function tabAria(t, name, mark) {
  if (mark?.kind === 'count') return t(mark.what === 'tasks' ? 'mobile.tabs.taskCount' : mark.what === 'devices' ? 'mobile.tabs.deviceCount' : 'mobile.tabs.mentionCount', { name, n: mark.n });
  if (mark?.kind === 'dot') return t('mobile.tabs.newDot', { name });
  return name;
}

export function TabBar({ tab, counts, onTab }) {
  const { t } = useT();
  const at = Math.max(0, TABS.findIndex((tb) => tb.id === tab));
  return (
    <nav className="tabbar" aria-label={t('mobile.tabs.bar')} style={{ gridTemplateColumns: `repeat(${TABS.length}, minmax(0, 1fr))`, '--tab-n': TABS.length, '--tab-i': at }}>
      {/* 고른 탭 뒤 유리 알약 하나가 스프링으로 미끄러지고, 위에서 옅은 빛이 비춰요(움직임 줄이기면 바로 옮김) */}
      <span className="tab-pill" aria-hidden="true"><i /></span>
      {TABS.map((tb) => {
        const on = tab === tb.id;
        const mark = tabMark(tb.id, counts);
        const Glyph = (on && Icon[`${tb.icon}Fill`]) || Icon[tb.icon]; // 고른 탭은 채운 아이콘
        return (
          <button key={tb.id} type="button" className={`tab${on ? ' on' : ''}`} aria-current={on ? 'page' : undefined} aria-label={tabAria(t, t(tb.label), mark)} onClick={() => { haptic('select'); onTab(tb.id); }}>
            <span className="tab-icon" aria-hidden="true">
              <Glyph size={26} sw={1.7} />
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
