// ohabout 아이콘(Mac 앱과 같은 그림: app/build/icon.svg·icon-dark.svg). 어두운 화면에서는 어두운 아이콘을 씁니다.
// 밝기는 기기 밝기가 아니라 앱이 정한 <html data-theme> 를 따릅니다(설정 › 화면의 밝게·어둡게, ui/theme.js). 두 그림을 두고 CSS 가 하나만 보입니다.
import React from 'react';
import iconLight from '../../../app/build/icon.svg';
import iconDark from '../../../app/build/icon-dark.svg';

export function Brand({ size = 'lg', label = '' }) {
  return (
    <span className={`brand ${size}`}>
      <img className="brand-light" src={iconLight} alt={label} aria-hidden={label ? undefined : 'true'} />
      <img className="brand-dark" src={iconDark} alt="" aria-hidden="true" />
    </span>
  );
}
