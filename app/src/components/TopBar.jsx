import React, { useEffect } from 'react';
import { Icon, Kbd } from '../ui.jsx';
import SpaceSwitcher from './SpaceSwitcher.jsx';
import AlertsBell from './AlertsBell.jsx';
import { UsagePill } from './AgentLimits.jsx';
import { topBarCols } from '../lib/topBar.js';
import { useT } from '../lib/i18n.jsx';
import { hostBar, useBusyState } from '../lib/busyBar.js';
import { SHOW_DELAY_MS, useShownWhile } from '../lib/loadPhase.js';

// 창 맨 위 막대(투명 틀): 안에 유리 카드 세 칸. 왼쪽 워크스페이스 칸(칸 전체가 워크스페이스 메뉴 단추), 가운데 입력창 칸("무엇이든 묻거나 찾기", 누르면 ⌘K 찾기 창),
// 맨 오른쪽 종 칸(알림 단추, 누르면 알림 판 — AlertsBell). 종 바로 왼쪽에는 사용 한도 알약(기본 플랫폼에서 가장 많이 쓴 한도, AgentLimits.jsx UsagePill)이 있을 때만 보여요. 입력창 칸은 종 칸 왼쪽 − 8px 까지고 종 칸 오른쪽 끝은 본문 카드 오른쪽 끝이에요.
// 칸 자리는 목록 칸 너비(sideW)와 창 너비로 정해요(lib/topBar.js): 목록이 없거나 접혀도 워크스페이스 칸 너비는 같고, 목록을 끌어 넓히면 따라 움직여요.
// 막대 바탕은 창을 끄는 영역(drag), 칸은 끌기에서 빠져요(.drag button). 별도 창(popout)에는 없어요(App).
// 입력창 칸 아래 가장자리의 흐르는 막대(.tb-load): 앱 어디서든 목록을 새로 읽는 동안 하나만 흘러요(lib/busyBar.js, 2026-12-21 소유자).
// 여러 곳이 함께 읽어도 막대는 하나, 저절로 하는 읽기는 300ms 안에 끝나면 보이지 않고, 사람이 시킨 읽기(당기기·⌘R)는 바로 보여요. 보이면 500ms 는 남아요(useShownWhile).
// 화면 읽기 프로그램에는 사람이 시킨 읽기만 '새로고침하는 중'으로 알려요(저절로 하는 읽기마다 읽어 주지 않게).
export default function TopBar({ sideW, winW, onSearch, alerts = null, alertsCount = 0, onAlertsOpen, defaultAi = '', ...space }) {
  const { t } = useT();
  const cols = topBarCols(sideW, winW);
  useEffect(() => hostBar(), []);
  const load = useBusyState();
  const busy = useShownWhile(load.busy, { delay: load.now ? 0 : SHOW_DELAY_MS });
  return (
    <header className="topbar drag" aria-label={t('nav.topBar.label')} style={{ '--tb-ws': `${cols.wsWidth}px`, '--tb-cmd-w': `${cols.cmdWidth}px`, '--tb-cmd-x': `${cols.cmdLeft - cols.slotLeft}px` }}>
      <SpaceSwitcher {...space} />
      <button type="button" className="tb-cmd glass chrome" aria-label={t('nav.topBar.search')} aria-keyshortcuts="Meta+K" onClick={onSearch}>
        <Icon.Search size={16} /><span className="tb-cmd-text">{t('nav.topBar.placeholder')}</span><Kbd keys="⌘K" />
        <span className={`load-bar tb-load${busy ? ' on' : ''}`} aria-hidden="true" />
      </button>
      <span className="sr-only" role="status">{load.announce ? t('misc.pull.busy') : ''}</span>
      <UsagePill platform={defaultAi} />
      <AlertsBell count={alertsCount} alerts={alerts} onOpen={onAlertsOpen} />
    </header>
  );
}
