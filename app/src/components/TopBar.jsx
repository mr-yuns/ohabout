import React from 'react';
import { Icon, Kbd } from '../ui.jsx';
import SpaceSwitcher from './SpaceSwitcher.jsx';
import { topBarCols } from '../lib/topBar.js';

// 창 맨 위 막대(투명 틀): 안에 유리 카드 두 칸. 왼쪽 워크스페이스 칸(칸 전체가 워크스페이스 메뉴 단추), 오른쪽 입력창 칸("무엇이든 묻거나 찾기", 누르면 ⌘K 찾기 창).
// 칸 자리는 목록 칸 너비(sideW)와 창 너비로 정해요(lib/topBar.js): 목록이 없거나 접혀도 워크스페이스 칸 너비는 같고, 목록을 끌어 넓히면 따라 움직여요.
// 막대 바탕은 창을 끄는 영역(drag), 칸은 끌기에서 빠져요(.drag button). 별도 창(popout)에는 없어요(App).
export default function TopBar({ sideW, winW, onSearch, ...space }) {
  const cols = topBarCols(sideW, winW);
  return (
    <header className="topbar drag" aria-label="위 막대" style={{ '--tb-ws': `${cols.wsWidth}px` }}>
      <SpaceSwitcher {...space} />
      <button type="button" className="tb-cmd glass chrome" aria-label="검색" aria-keyshortcuts="Meta+K" onClick={onSearch}>
        <Icon.Search size={16} /><span className="tb-cmd-text">무엇이든 묻거나 찾기</span><Kbd keys="⌘K" />
      </button>
    </header>
  );
}
