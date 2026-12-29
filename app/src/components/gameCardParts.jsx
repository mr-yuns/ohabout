// 게임 카드의 공용 틀(Mac components/Game.jsx·폰 mobile/src/ui/Game.jsx·사다리·투표가 같이 씀).
// 위에서부터 머리(그림·종류·상태·⋯, 제목, 심판 한 줄) → 끝났으면 결과 한 줄 → 몸 → 남은 시간 → 할 일 단추 → 발.
// 같은 말을 두 번 쓰지 않아요: 상태 알약이 말하는 것은 본문에, 본문이 보여 주는 사람은 발에 다시 쓰지 않아요.
import React from 'react';
import './gameCard.css';

/** 머리: 그림과 종류 이름은 작게, 붙인 제목은 아래 줄에 크게. 종류 이름은 어느 게임이든 같은 모양이고 잘리지 않아요. 좁으면 상태 알약이 이름 아래로 내려가고 ⋯ 은 제자리 */
export function GameCardHead({ icon, name, title = '', pill = null, more = null, children = null }) {
  return (
    <div className="game-head">
      <div className="game-head-row">
        <div className="game-head-main"><span className="game-kind">{icon}<span>{name}</span></span>{pill}</div>
        {more}
      </div>
      {title && title !== name ? <p className="game-title selectable">{title}</p> : null}
      {children}
    </div>
  );
}

/** 끝난 판의 결과 한 줄: 머리 바로 아래, 그림 + 굵은 글 */
export function GameResultLine({ icon, text }) {
  if (!text) return null;
  return <p className="game-result"><span className="game-result-icon" aria-hidden="true">{icon}</span><b className="selectable">{text}</b></p>;
}
