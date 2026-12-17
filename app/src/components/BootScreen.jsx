import React, { useEffect, useState } from 'react';
import { GlassPanel } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { BRAND_NAME } from '../../core/brand.mjs';
import { Mark } from './authParts.jsx';
// CSS 순서: 예전에 Auth.jsx 를 읽던 자리와 같게(알림 띠 CSS 다음에 로그인 CSS). 모양이 같으려면 순서가 같아야 해요.
import '../ui/appNotice.css';
import '../auth.css';

// 앱을 켜고 저장된 로그인을 확인하는 동안: 로고와 이름, 1초가 넘으면 안내 글. 창 끌기 영역과 바탕은 로그인 화면과 같아요.
export function BootScreen() {
  const { t } = useT();
  const [slow, setSlow] = useState(false);
  useEffect(() => { const timer = setTimeout(() => setSlow(true), 1200); return () => clearTimeout(timer); }, []);
  return (
    <div className="auth au-boot drag" aria-busy="true">
      <GlassPanel tier="strong" className="au-bootc rise" role="status">
        <span className="au-ring"><Mark size={64} /></span><b>{BRAND_NAME}</b>
        <div className="au-bootbar"><i /></div>
        {slow ? <small><i className="spin sm" aria-hidden="true" />{t('auth.boot.checking')}</small> : <small aria-hidden="true">&nbsp;</small>}
      </GlassPanel>
    </div>
  );
}
