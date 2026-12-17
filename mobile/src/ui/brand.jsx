// ohabout 아이콘(Mac 앱과 같은 그림: app/build/icon.svg·icon-dark.svg). 어두운 화면에서는 어두운 아이콘을 씁니다.
// 밝기는 기기 밝기가 아니라 앱이 정한 <html data-theme> 를 따릅니다(설정 › 화면의 밝게·어둡게, ui/theme.js). 두 그림을 두고 CSS 가 하나만 보입니다.
import { BRAND_NAME } from '@core/brand.mjs';
import React from 'react';
import { AppMark } from '@app/ui/AppMark.jsx';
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

/** 도는 표시(시작 화면·로그인·처음 설정). */
export const MSpin = () => <i className="spin md" aria-hidden="true" />;

/** 표지 칸. sm: 작은 칸(앱 정보·알림 견본), word: 오른쪽에 이름 Oh! About(로그인 머리). */
export const MBrand = ({ sm, word }) => (word
  ? <span className="m-brandrow"><span className="m-brand xs"><AppMark size="100%" /></span><b className="m-wordmark">{BRAND_NAME}</b></span>
  : <span className={`m-brand${sm ? ' sm' : ''}`}><AppMark size="100%" /></span>);
