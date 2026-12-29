import React, { useEffect, useRef, useState } from 'react';
import { BusyButton, GlassPanel } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { updateLine } from '../lib/updateProgress.js';
import { copyLabel, useCopy } from '../lib/copy.js';
import { Mark } from './authParts.jsx';
import '../auth.css';
import '../ui/updateNeed.css';

// 서버가 더 받지 않는 옛 앱(426 update_required)이 로그인 전에 보는 화면: 까닭 한 줄과 [업데이트] 하나.
// 받는 정도는 같은 단추 안에서 보이고, 이 폴더에 설치할 수 없으면 설치 명령을 줘요. 새 앱이 아직 없으면 1분마다 스스로 찾아요.
// 스스로 찾는 것(onLook)은 버전만 읽어요. 막힌 것을 풀고 로그인 화면에서 다시 해 보는 일(onRecheck)은 [다시 확인]을 눌렀을 때만 해요.
// 나갈 길(다른 계정·로그아웃)은 아래 작은 글자 단추로 둬요.
const LOOK_EVERY_MS = 60_000;
export function UpdateNeed({ update, progress, onLook, onRecheck, onOther, onSignOut = null }) {
  const { t } = useT();
  const [error, setError] = useState('');
  const [copied, copy] = useCopy(); // "복사했어요"는 잠시 뒤 돌아와요(다른 복사 단추와 같음)
  const line = updateLine(progress);
  const byHand = !!update?.version && !update.moveNeeded && (!update.canInstall || progress?.code === 'no_write');
  const working = !!line && !line.failed;
  const look = useRef(onLook);
  look.current = onLook;
  const none = !update?.version;
  useEffect(() => {
    if (!none) return undefined;
    const timer = setInterval(() => { Promise.resolve(look.current?.()).catch(() => {}); }, LOOK_EVERY_MS);
    return () => clearInterval(timer);
  }, [none]);
  async function go() {
    setError('');
    try {
      if (!update?.version) return await onRecheck?.();
      if (update.moveNeeded) return void await window.room.moveApp();
      if (byHand) return void await copy(update.command);
      await window.room.installUpdate(false);
    } catch (e) { setError(e?.message || t('misc.update.failed')); }
  }
  const why = error || (line?.failed ? [line.title, line.detail].filter(Boolean).join(' ') : '');
  const sub = none ? t('misc.update.needNone') : byHand ? t('misc.update.needByHand') : '';
  const label = none ? t('misc.update.needCheck') : byHand ? copyLabel(copied, t('nav.app.copyCommand')) : t('settings.about.update');
  return (
    <div className="auth au-boot drag">
      <GlassPanel tier="strong" className="au-bootc au-need rise">
        <span className="au-ring"><Mark size={64} /></span>
        <b>{t('misc.update.needTitle')}</b>
        {sub ? <p>{sub}</p> : null}
        {why ? <p className="au-need-bad" role="alert">{why}</p> : null}
        <BusyButton type="button" className="btn primary lg" disabled={working} onClick={go}>
          {working ? <><i className="spin sm" aria-hidden="true" /><span role="status">{line.title}</span></> : label}
        </BusyButton>
        <div className="au-need-out">
          <button type="button" className="au-link" onClick={onOther}>{t('auth.accounts.title')}</button>
          {onSignOut ? <BusyButton type="button" className="au-link" onClick={onSignOut}>{t('account.signOut')}</BusyButton> : null}
        </div>
      </GlassPanel>
    </div>
  );
}
