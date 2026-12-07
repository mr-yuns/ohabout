import React from 'react';
import { BusyButton } from '../ui.jsx';

// 방 서버와 연결이 끊겼을 때 홈·방 화면 위에 하나만 뜨는 띠(사이드바는 점 색만 바꿉니다). 언제 뜰지는 App.jsx 의 connStrip(lib/connNotice.js)이 정해요.
// - 처음(끊긴 지 4.5초~): 회색 띠에 작은 스피너와 "다시 연결하는 중". 대개 곧 다시 붙어서 경고색을 쓰지 않아요.
// - long(그 뒤로 15초 넘게 못 붙음): 주황 띠로 바꿔 까닭(note)과 [지금 다시 연결]을 한 줄로 보여요(방에서는 머리 줄 바로 아래).
export default function ConnStrip({ note, long = false, onReconnect }) {
  return (
    <div className={`conn-strip${long ? ' long' : ''}`} role="status" title={long ? note : undefined}>
      <i className="spin sm" aria-hidden="true" />
      <span>{long ? note || '서버와 연결이 끊겼어요. 다시 연결하고 있어요.' : '다시 연결하는 중'}</span>
      {long && <BusyButton className="strip-btn" busyText="연결 확인하는 중" onClick={onReconnect}>지금 다시 연결</BusyButton>}
    </div>
  );
}
