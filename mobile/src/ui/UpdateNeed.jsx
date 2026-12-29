import React, { useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { Busy, ConfirmSheet, GlassPanel, errorText, haptic } from './parts.jsx';
import { MBrand } from './brand.jsx';

// 서버가 더 받지 않는 옛 앱(426 update_required): 연결이 끊긴 것처럼 말하지 않고, 어디서 업데이트하는지 알려 줘요(PA2-17).
// 저장된 로그인은 그대로라 업데이트한 뒤 바로 이어져요.
// 나갈 길(로그아웃)은 연결 화면(Auth.jsx Offline)처럼 글자 단추로 두고, 누르면 한 번 물어요.
export function UpdateNeed({ room, onRecheck, onLogout, onError }) {
  const { t } = useT();
  const [askOut, setAskOut] = useState(null); // 묻는 중: 로그아웃하면 사라지는, 이 폰에만 있는 것(설정의 로그아웃과 같은 말)
  return (
    <main className="m-center m-offline" role="alert">
      <GlassPanel tier="strong" className="m-card">
        <span className="m-need-mark"><MBrand /></span>
        <b>{t('misc.update.needTitle')}</b>
        <p>{t('mobile.app.updateWhere')}</p>
        <div className="acts2">
          <Busy className="btn primary lg wide" onClick={onRecheck}>{t('misc.update.needCheck')}</Busy>
          <button type="button" className="btn text lg wide" onClick={() => { haptic('tap'); setAskOut(room?.onlyHere?.() || {}); }}>{t('account.signOut')}</button>
        </div>
      </GlassPanel>
      <ConfirmSheet open={!!askOut} onClose={() => setAskOut(null)} title={t('mobile.me.logoutAsk')} note={askOut?.drafts || askOut?.bookmarks ? t('mobile.me.logoutLoses', askOut) : undefined}
        confirm={t('account.signOut')} onConfirm={async () => { await onLogout(); setAskOut(null); }} onError={(e) => { setAskOut(null); onError?.(errorText(e)); }} />
    </main>
  );
}
