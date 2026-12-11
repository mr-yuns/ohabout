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

// 앱 안 표지(시작·로그인·앱 정보·처음 설정): 앱 아이콘과 같은 검은 칸 흰 표지(app/build/icon.svg 의 그림). 강조색과 묶지 않아요.
// 어둡게에서는 칸 가장자리에 옅은 선(--brand-edge)이 생겨 어두운 바탕과 구분돼요.
const MARK = (
  <svg viewBox="100 100 824 824" aria-hidden="true">
    <rect x="100" y="100" width="824" height="824" rx="185" fill="#191A1C" />
    <rect x="104" y="104" width="816" height="816" rx="181" fill="none" stroke="var(--brand-edge, transparent)" strokeWidth="8" />
    <svg x="191" y="191" width="642" height="642" viewBox="2 5 483 435" fill="#FAF9F6">
      <path transform="translate(-2,-1)" d="M28 272C31 201 79 122 155 73C220 31 289 17 347 33C378 42 397 58 413 82Q417 88 412 93C347 146 265 189 164 229C116 247 69 261 34 275Q28 277 28 272Z" />
      <path transform="translate(2,1)" d="M87 306Q86 301 92 298C156 274 216 252 276 224C348 192 408 158 450 129Q455 126 457 133C476 200 455 273 407 329C358 388 287 419 222 415C159 412 104 375 87 306Z" />
    </svg>
  </svg>
);
/** 표지 칸. sm: 작은 칸(앱 정보·알림 견본), word: 오른쪽에 이름 OhAbout(로그인 머리). */
export const MBrand = ({ sm, word }) => (word
  ? <span className="m-brandrow"><span className="m-brand xs">{MARK}</span><b className="m-wordmark">OhAbout</b></span>
  : <span className={`m-brand${sm ? ' sm' : ''}`}>{MARK}</span>);
