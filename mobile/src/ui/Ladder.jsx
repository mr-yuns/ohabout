// 사다리 게임(폰): 방 본문에 보이는 사다리 카드(LadderCard). 만들기는 Mac 에서만 해요(게임 고르기에서 "Mac에서만"). Mac(app/src/components/Ladder.jsx)과 같은 규칙이에요.
// 사다리(참가자·결과·가로줄)는 만든 사람의 앱이 정해 글과 함께 잠가 올리고(core/ladder.mjs, core/content.mjs), 서버는 사다리인지도 몰라요.
// 사다리를 타는 것은 각자의 화면에서만 하고(누가 누구를 눌렀는지는 서버로 가지 않음), 같은 사다리라 누구에게나 결과는 같아요.
import React, { useState } from 'react';
import { tracePath } from '@core/ladder.mjs';
import { useT } from '@app/lib/i18n.jsx';
import { Icon, haptic } from './parts.jsx';
import './ladder.css';

// 참가자 색: 고정 팔레트(색 이름이 아니라 순서로 구분). 줄·결과 칩이 같은 색으로 이어져요.
const COLORS = ['#4f7cff', '#e8590c', '#2f9e44', '#ae3ec9', '#f08c00', '#1098ad', '#e64980', '#5c940d', '#7048e8', '#c92a2a'];
const W = 400;
const H = 170;

export function LadderCard({ ladder }) {
  const { t } = useT();
  const [shown, setShown] = useState([]); // 이 화면에서 사다리를 탄 참가자(누른 순서)
  const n = ladder.players.length;
  const row = H / (ladder.rows + 1);
  const x = (col) => ((col + 0.5) * W) / n;
  const paths = shown.map((i) => ({ i, ...tracePath(ladder, i) }));
  const endOf = new Map(paths.map((p) => [p.end, p.i]));
  const play = (i) => { haptic('select'); setShown((list) => (list.includes(i) ? list : [...list, i])); };
  return (
    <div className="ladder-card" style={{ '--ladder-n': n }}>
      <div className="ladder-head"><span className="ladder-badge"><Icon.Ladder size={14} />{t('games.names.ladder')}</span></div>
      {ladder.title ? <div className="ladder-title">{ladder.title}</div> : null}
      <div className="ladder-cols">
        {ladder.players.map((p, i) => (
          <button key={i} type="button" className={`ladder-player${shown.includes(i) ? ' on' : ''}`} style={{ '--c': COLORS[i % COLORS.length] }} aria-pressed={shown.includes(i)} onClick={() => play(i)}>{p}</button>
        ))}
      </div>
      <div className="ladder-stage">
        <svg className={`ladder-svg${shown.length ? '' : ' covered'}`} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t(shown.length ? 'chat.ladder.svg' : 'chat.ladder.tapHint')}>
          {ladder.players.map((_, i) => <line key={`v${i}`} className="ladder-line" x1={x(i)} y1={0} x2={x(i)} y2={H} />)}
          {shown.length > 0 && ladder.rungs.map(([r, c]) => <line key={`r${r}:${c}`} className="ladder-line" x1={x(c)} y1={(r + 1) * row} x2={x(c + 1)} y2={(r + 1) * row} />)}
          {paths.map((p) => <polyline key={`p${p.i}`} className="ladder-path" style={{ stroke: COLORS[p.i % COLORS.length] }} points={p.points.map(([c, y]) => `${x(c)},${y * row}`).join(' ')} />)}
        </svg>
        {!shown.length ? <span className="ladder-cover-text" aria-hidden="true">{t('chat.ladder.tapCover')}</span> : null}
      </div>
      <div className="ladder-cols">
        {ladder.results.map((r, j) => {
          const who = endOf.get(j);
          return <span key={j} className={`ladder-result${who !== undefined ? ' on' : ''}`} style={who !== undefined ? { '--c': COLORS[who % COLORS.length] } : undefined}>{who !== undefined ? r : '?'}</span>;
        })}
      </div>
      {paths.length > 0 ? (
        <ul className="ladder-summary">
          {paths.map((p) => <li key={p.i} style={{ '--c': COLORS[p.i % COLORS.length] }}><b>{ladder.players[p.i]}</b><Icon.Right size={12} />{ladder.results[p.end]}</li>)}
        </ul>
      ) : null}
      <div className="ladder-foot">
        <span>{t('chat.ladder.players', { n })}</span>
        <span className="ladder-grow" />
        {shown.length > 0 ? <button type="button" className="link-btn" onClick={() => setShown([])}>{t('chat.ladder.reset')}</button> : null}
        {shown.length < n ? <button type="button" className="ladder-all" onClick={() => { haptic('tap'); setShown((cur) => [...cur, ...ladder.players.map((_, i) => i).filter((i) => !cur.includes(i))]); }}>{t('chat.ladder.showAll')}</button> : null}
      </div>
    </div>
  );
}
