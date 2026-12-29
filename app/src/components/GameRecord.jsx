// 카드 ⋯ › [기록 보기]의 몸(design.md 1.9). Mac 은 넓은 창(Game.jsx), 폰은 전체 시트(mobile/src/ui/Game.jsx)에 같은 몸을 넣어요.
// 오목: 판 + 수 다시 보기 막대 + 수 순서 목록 · 끝말잇기: 단어 목록 · 마피아: 밤낮 기록(끝나면 밤 행동까지). 공개 상태만 읽어요.
import React from 'react';
import { OmokBoard, OmokReplayBar, useOmokReplay } from './Omok.jsx';
import { gameRecordKind, mafiaRecordRows, wordRecordRows } from '../lib/games.js';
import { omokMoveText, omokStonesAt } from '../lib/omok.js';
import { useT } from '../lib/i18n.jsx';
import './omok.css';
import './gameRecord.css';

export function GameRecordBody({ game, nameOf, cell = 22, phone = false }) {
  const { t } = useT();
  const kind = gameRecordKind(game);
  if (kind === 'omok') return <OmokRecord game={game} cell={cell} phone={phone} />;
  if (kind === 'wordchain') {
    const rows = wordRecordRows(game, nameOf);
    return (
      <ol className="game-record-list" aria-label={t('games.recordBody.words', { n: rows.length })}>
        {rows.map((r) => <li key={r.n}><span className="game-record-n">{r.n}</span><b className="selectable">{r.word}</b><span className="game-record-by">{r.by}</span></li>)}
      </ol>
    );
  }
  if (kind === 'mafia') {
    const { days, nights } = mafiaRecordRows(game, nameOf);
    return (
      <div className="game-record-mafia">
        <h4>{t('games.recordBody.daysHead')}</h4>
        {days.length ? <ul className="game-record-list plain">{days.map((line, i) => <li key={i}>{line}</li>)}</ul> : <p className="game-line">{t('games.recordBody.noNights')}</p>}
        {nights.length ? <>
          <h4>{t('games.recordBody.nightActions')}</h4>
          <ul className="game-record-list plain">{nights.map((line, i) => <li key={i}>{line}</li>)}</ul>
        </> : game.status === 'running' || game.status === 'paused' ? <p className="game-line">{t('games.recordBody.nightActionsLater')}</p> : null}
      </div>
    );
  }
  return <p className="game-line">{t('games.recordBody.empty')}</p>;
}

function OmokRecord({ game, cell, phone }) {
  const { t } = useT();
  const stones = game.state?.stones || [];
  // 끝난 판(또는 지금 판)을 먼저 보이고, 막대로 처음부터 넘겨 봐요.
  const rp = useOmokReplay(stones.length, true, { fromEnd: true });
  const shown = omokStonesAt(stones, rp.n);
  const line = game.result?.line && rp.n >= stones.length ? game.result.line : null;
  return (
    <div className="game-record-omok">
      <OmokBoard stones={shown} cell={cell} line={line} label={t('games.recordBody.omokBoard', { n: rp.n })} />
      <OmokReplayBar compact={phone} n={rp.n} total={stones.length} onSet={rp.set} playing={rp.playing} onPlay={rp.toggle} speed={rp.speed} onSpeed={rp.setSpeed} />
      <ol className="game-record-list moves" aria-label={t('games.recordBody.moveOrder')}>
        {stones.map((st, i) => (
          <li key={i} className={i + 1 === rp.n ? 'on' : ''}><button type="button" className="game-record-move" aria-current={i + 1 === rp.n || undefined} onClick={() => rp.set(i + 1)}>{omokMoveText(st, i + 1)}</button></li>
        ))}
      </ol>
    </div>
  );
}
