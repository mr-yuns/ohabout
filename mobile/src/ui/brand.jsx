// ohabout 아이콘(Mac 앱과 같은 그림: app/build/icon.svg·icon-dark.svg). 어두운 화면에서는 어두운 아이콘을 씁니다.
// 밝기는 기기 밝기가 아니라 앱이 정한 <html data-theme> 를 따릅니다(설정 › 화면의 밝게·어둡게, ui/theme.js). 두 그림을 두고 CSS 가 하나만 보입니다.
import React from 'react';
import './authm.css'; // .m-brand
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

const BRAND = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7a3 3 0 013-3h7a3 3 0 013 3v4a3 3 0 01-3 3H9l-4.5 3.5V7zM19.5 9.6A2.6 2.6 0 0121 12v7.5L18 17h-5a2.6 2.6 0 01-2.4-1.6" /></svg>;
export const MBrand = ({ sm }) => <span className={`m-brand${sm ? ' sm' : ''}`}>{BRAND}</span>;
