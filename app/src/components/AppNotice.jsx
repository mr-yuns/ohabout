// 앱 맨 위 안내 띠 하나(Mac App.jsx·폰 MobileApp.jsx 가 함께 씀, 상태는 lib/appNotice.js).
// 연결 끊김·새로고침 실패를 화면마다 따로 알리지 않고 여기 한 곳에: 한 줄 설명 + 오른쪽 ↻ 아이콘(글자 단추 없음, 2026-12-15 소유자 결정).
// ↻ 를 누르면 onRefresh(지금 보이는 화면을 아래로 당긴 것처럼 새로 읽기, 끊겨 있으면 다시 연결도)를 부르고, 끝날 때까지 아이콘이 돌아요.
// icon: 플랫폼의 새로고침 아이콘(Mac ui.jsx·폰 parts.jsx 의 Icon.Refresh). 모양은 ui/appNotice.css.
import React, { useEffect, useRef, useState } from 'react';
import '../ui/appNotice.css';
import { useT } from '../lib/i18n.jsx';

/** 아주 빨리 끝나도 도는 아이콘이 깜빡이고 사라지지 않게 최소한 보이는 시간(당기기의 PULL_MIN_BUSY_MS 와 같음). */
export const NOTICE_MIN_BUSY_MS = 500;

export default function AppNotice({ notice, onRefresh, icon = null, className = '' }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  if (!notice) return null;
  const text = notice.text || (notice.kind === 'conn' ? t('nav.app.conn.lost') : t('misc.pull.failShort'));
  const press = async () => {
    if (busy) return;
    setBusy(true);
    const started = Date.now();
    try { await onRefresh?.(); } catch { /* 실패는 띠가 그대로 알려요 */ }
    const left = NOTICE_MIN_BUSY_MS - (Date.now() - started);
    if (left > 0) await new Promise((done) => setTimeout(done, left));
    if (alive.current) setBusy(false);
  };
  return (
    <div className={`app-notice ${notice.tone}${className ? ` ${className}` : ''}`} data-kind={notice.kind} role="status">
      <span className="app-notice-text" title={text}>{text}</span>
      <button type="button" className="app-notice-refresh" aria-label={t('misc.notice.refresh')} title={t('misc.notice.refresh')} aria-busy={busy || undefined} onClick={() => { void press(); }}>
        <i className={busy ? 'app-notice-icon spin icon-spin' : 'app-notice-icon'} aria-hidden="true">{icon}</i>
      </button>
    </div>
  );
}
