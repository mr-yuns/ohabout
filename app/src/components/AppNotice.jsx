// 앱 맨 위 안내 띠 하나(Mac App.jsx·폰 MobileApp.jsx 가 함께 씀, 상태는 lib/appNotice.js).
// 연결 끊김·새로고침 실패를 화면마다 따로 알리지 않고 여기 한 곳에: 한 줄 설명 + 오른쪽 '↻ 새로고침' 한 단추(btn sm, 아이콘과 글자가 함께 눌림, 2026-12-21 소유자).
// 단추를 누르면 onRefresh(지금 보이는 화면을 아래로 당긴 것처럼 새로 읽기, 끊겨 있으면 다시 연결도)를 부르고, 끝날 때까지 ↻ 가 돌며 그동안 다시 눌러도 한 번만 불러요.
// 맨 위 aria-modal 창이 떠 있으면 그 창이 띠를 aria-owns 로 품고, Mac 포커스 가둠도 띠 단추를 Tab 차례(창 안 다음)에 넣어요(lib/noticeOwner.js).
// 띠 단추에 포커스가 있는 채로 띠가 사라지면(↻ 로 고쳐짐) 품던 창의 첫 칸으로 포커스를 옮겨요. 품은 창이 없으면 그대로 둬요.
// 바깥 .app-notice 와 단추의 .app-notice-refresh 는 다른 화면(접속자 메뉴의 keepOpen=".app-notice" 등)이 기대는 이름이라 그대로 둬요.
// icon: 플랫폼의 새로고침 아이콘(Mac ui.jsx·폰 parts.jsx 의 Icon.Refresh). 모양은 ui/appNotice.css.
import React, { useEffect, useRef, useState } from 'react';
import '../ui/appNotice.css';
import { useT } from '../lib/i18n.jsx';
import { NOTICE_ID, focusOwnerStart, noticeOwnerBox, watchNoticeOwner } from '../lib/noticeOwner.js';

/** 아주 빨리 끝나도 도는 아이콘이 깜빡이고 사라지지 않게 최소한 보이는 시간(당기기의 PULL_MIN_BUSY_MS 와 같음). */
export const NOTICE_MIN_BUSY_MS = 500;

export default function AppNotice({ notice, onRefresh, icon = null, className = '' }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const running = useRef(false); // 다시 그리기 전에 두 번 눌려도 한 번만
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // 설정·시트 같은 aria-modal 창이 떠 있어도 띠가 보이면 그 창이 띠를 품어 키보드·화면 낭독기로도 누를 수 있게(lib/noticeOwner.js)
  const shown = !!notice;
  const band = useRef(null);
  const refocus = useRef(null);
  // 띠가 사라지는 그리기에서(아직 DOM 에서 빠지기 전) 포커스가 띠 안이면 품던 창을 적어 두고, 그린 뒤 그 창의 첫 칸으로 옮겨요.
  if (!shown && band.current && typeof document !== 'undefined' && band.current.contains(document.activeElement)) refocus.current = noticeOwnerBox(document);
  useEffect(() => (shown && typeof document !== 'undefined' ? watchNoticeOwner(document) : undefined), [shown]);
  useEffect(() => {
    const box = refocus.current;
    refocus.current = null;
    if (!shown && box?.isConnected) focusOwnerStart(box);
  }, [shown]);
  if (!notice) return null;
  const text = notice.text || (notice.kind === 'conn' ? t('nav.app.conn.lost') : t('misc.pull.failShort'));
  const press = async () => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    const started = Date.now();
    try { await onRefresh?.(); } catch { /* 실패는 띠가 그대로 알려요 */ }
    const left = NOTICE_MIN_BUSY_MS - (Date.now() - started);
    if (left > 0) await new Promise((done) => setTimeout(done, left));
    running.current = false;
    if (alive.current) setBusy(false);
  };
  return (
    <div ref={band} id={NOTICE_ID} className={`app-notice ${notice.tone}${className ? ` ${className}` : ''}`} data-kind={notice.kind} role="status">
      <span className="app-notice-text" title={text}>{text}</span>
      <button type="button" className="app-notice-refresh btn sm" aria-busy={busy || undefined} onClick={() => { void press(); }}>
        <i className={busy ? 'app-notice-icon spin icon-spin' : 'app-notice-icon'} aria-hidden="true">{icon}</i>{t('misc.notice.refresh')}
      </button>
    </div>
  );
}
