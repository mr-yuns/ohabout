// 앱 맨 위 안내 띠 하나(Mac App.jsx·폰 MobileApp.jsx 가 함께 씀, 상태는 lib/appNotice.js).
// 서버와 끊겼을 때: 한 줄 설명만, 단추 없음(카카오톡처럼). 앱이 스스로 다시 붙고, 급하면 아래로 당기거나 ⌘R 로 바로 다시 붙어요(lib/appNotice.js reconnectIfDown).
// 화면 전체에 걸린 실패(useScreenFail): 한 줄 설명 + 오른쪽 글자 단추 [다시 시도]. 누르면 onRefresh(지금 화면을 새로 읽기)를 부르고 끝날 때까지 도는 표시, 그동안 다시 눌러도 한 번만 불러요.
// 맨 위 aria-modal 창이 떠 있으면 그 창이 띠를 aria-owns 로 품고, Mac 포커스 가둠도 띠 단추를 Tab 차례(창 안 다음)에 넣어요(lib/noticeOwner.js).
// 띠 단추에 포커스가 있는 채로 띠가 사라지면(다시 읽어 고쳐짐) 품던 창의 첫 칸으로 포커스를 옮겨요. 품은 창이 없으면 그대로 둬요.
// 모양은 ui/appNotice.css.
import React, { useEffect, useRef, useState } from 'react';
import '../ui/appNotice.css';
import { useT } from '../lib/i18n.jsx';
import { NOTICE_ID, focusOwnerStart, noticeOwnerBox, watchNoticeOwner } from '../lib/noticeOwner.js';

/** 아주 빨리 끝나도 도는 표시가 깜빡이고 사라지지 않게 최소한 보이는 시간(당기기의 PULL_MIN_BUSY_MS 와 같음). */
export const NOTICE_MIN_BUSY_MS = 500;

export default function AppNotice({ notice, onRefresh, className = '' }) {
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
      {notice.kind === 'fail' && (
        <button type="button" className={`app-notice-refresh btn sm retry-btn${busy ? ' busy' : ''}`} aria-busy={busy || undefined} onClick={() => { void press(); }}>
          <span className="retry-label">{t('common.retry')}</span>{busy && <i className="spin sm" aria-hidden="true" />}
        </button>
      )}
    </div>
  );
}
