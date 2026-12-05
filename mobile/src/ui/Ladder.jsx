// 사다리 게임(폰): 방 본문에 보이는 사다리 카드(LadderCard)와 만들기 시트(LadderSheet). Mac(app/src/components/Ladder.jsx)과 같은 규칙·같은 말이에요.
// 사다리(참가자·결과·가로줄)는 만든 사람의 앱이 정해 글과 함께 잠가 올리고(core/ladder.mjs, core/content.mjs), 서버는 사다리인지도 몰라요.
// 사다리를 타는 것은 각자의 화면에서만 하고(누가 누구를 눌렀는지는 서버로 가지 않음), 같은 사다리라 누구에게나 결과는 같아요.
import React, { useEffect, useRef, useState } from 'react';
import { LADDER_LABEL_MAX, LADDER_MAX, LADDER_MIN, LADDER_TITLE_MAX, ladderProblem, makeRungs, shuffled, tracePath } from '@core/ladder.mjs';
import { roomWord } from '@core/roomTerms.mjs';
import { newCid } from '@app/lib/outbox.js';
import { ladderDefaults, secureRandom } from '@app/lib/ladder.js';
import { Busy, Icon, Sheet, haptic } from './parts.jsx';
import './ladder.css';

// 참가자 색: 고정 팔레트(색 이름이 아니라 순서로 구분). 줄·결과 칩이 같은 색으로 이어져요.
const COLORS = ['#4f7cff', '#e8590c', '#2f9e44', '#ae3ec9', '#f08c00', '#1098ad', '#e64980', '#5c940d', '#7048e8', '#c92a2a'];
const W = 400;
const H = 170;

export function LadderCard({ ladder }) {
  const [shown, setShown] = useState([]); // 이 화면에서 사다리를 탄 참가자(누른 순서)
  const n = ladder.players.length;
  const row = H / (ladder.rows + 1);
  const x = (col) => ((col + 0.5) * W) / n;
  const paths = shown.map((i) => ({ i, ...tracePath(ladder, i) }));
  const endOf = new Map(paths.map((p) => [p.end, p.i]));
  const play = (i) => { haptic('select'); setShown((list) => (list.includes(i) ? list : [...list, i])); };
  return (
    <div className="ladder-card" style={{ '--ladder-n': n }}>
      <div className="ladder-head"><span className="ladder-badge"><Icon.Ladder size={14} />사다리</span></div>
      {ladder.title ? <div className="ladder-title">{ladder.title}</div> : null}
      <div className="ladder-cols">
        {ladder.players.map((p, i) => (
          <button key={i} type="button" className={`ladder-player${shown.includes(i) ? ' on' : ''}`} style={{ '--c': COLORS[i % COLORS.length] }} aria-pressed={shown.includes(i)} onClick={() => play(i)}>{p}</button>
        ))}
      </div>
      <div className="ladder-stage">
        <svg className={`ladder-svg${shown.length ? '' : ' covered'}`} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={shown.length ? '사다리' : '이름을 누르면 사다리를 타요'}>
          {ladder.players.map((_, i) => <line key={`v${i}`} className="ladder-line" x1={x(i)} y1={0} x2={x(i)} y2={H} />)}
          {shown.length > 0 && ladder.rungs.map(([r, c]) => <line key={`r${r}:${c}`} className="ladder-line" x1={x(c)} y1={(r + 1) * row} x2={x(c + 1)} y2={(r + 1) * row} />)}
          {paths.map((p) => <polyline key={`p${p.i}`} className="ladder-path" style={{ stroke: COLORS[p.i % COLORS.length] }} points={p.points.map(([c, y]) => `${x(c)},${y * row}`).join(' ')} />)}
        </svg>
        {!shown.length ? <span className="ladder-cover-text" aria-hidden="true">이름을 눌러 사다리를 타 보세요</span> : null}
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
        <span>{n}명 참여</span>
        <span className="ladder-grow" />
        {shown.length > 0 ? <button type="button" className="link-btn" onClick={() => setShown([])}>처음부터</button> : null}
        {shown.length < n ? <button type="button" className="ladder-all" onClick={() => { haptic('tap'); setShown((cur) => [...cur, ...ladder.players.map((_, i) => i).filter((i) => !cur.includes(i))]); }}>모두 보기</button> : null}
      </div>
    </div>
  );
}

/** 사다리 만들기 시트: 참가자와 결과를 적으면 사다리를 무작위로 만들어 올려요(결과 순서도 섞어서). */
export function LadderSheet({ open, room, roomId, dm = false, members = [], me, onClose, toast }) {
  const fresh = () => ladderDefaults(members, me);
  const [title, setTitle] = useState('');
  const [rows, setRows] = useState(fresh);
  const [error, setError] = useState('');
  const cid = useRef(newCid());
  useEffect(() => { if (open) { setTitle(''); setRows(fresh()); setError(''); cid.current = newCid(); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (i, key, v) => { setRows((list) => list.map((r, j) => (j === i ? { ...r, [key]: v } : r))); setError(''); };
  const players = rows.map((r) => r.player);
  const results = rows.map((r) => r.result);
  async function save() {
    const problem = ladderProblem({ title, players, results }, { needRungs: false, fresh: true });
    if (problem) { setError(problem); return; }
    try {
      const ladder = { title, players, results: shuffled(results, secureRandom), ...makeRungs(rows.length, secureRandom) };
      await room.api('POST', `/api/rooms/${roomId}/messages`, { kind: 'chat', body: '', ladder, clientId: cid.current });
      haptic('ok');
      toast?.('사다리 게임을 올렸어요.');
      onClose();
    } catch (e) { setError(e.message || '사다리를 올리지 못했어요.'); }
  }
  return (
    <Sheet open={open} onClose={onClose} title="사다리 게임 만들기">
      <p className="sheet-note">참가자와 결과를 입력하면 사다리를 무작위로 만들어 올려요. {roomWord(dm)} 구성원만 볼 수 있어요.</p>
      <label className="ladder-field"><span>제목(선택)</span><input value={title} maxLength={LADDER_TITLE_MAX} placeholder="예: 커피 살 사람" onChange={(e) => setTitle(e.target.value)} /></label>
      <div className="ladder-edit">
        <span className="ladder-edit-h">참가자와 결과</span>
        {rows.map((r, i) => (
          <div key={i} className="ladder-edit-row">
            <input aria-label={`참가자 ${i + 1}`} value={r.player} maxLength={LADDER_LABEL_MAX} placeholder={`참가자 ${i + 1}`} onChange={(e) => set(i, 'player', e.target.value)} />
            <Icon.Right size={14} />
            <input aria-label={`결과 ${i + 1}`} value={r.result} maxLength={LADDER_LABEL_MAX} placeholder={`결과 ${i + 1}`} onChange={(e) => set(i, 'result', e.target.value)} />
            {rows.length > LADDER_MIN ? <button type="button" className="icon-btn" aria-label={`${i + 1}번째 줄 빼기`} onClick={() => { setRows(rows.filter((_, j) => j !== i)); setError(''); }}><Icon.Close size={14} /></button> : <span className="ladder-edit-gap" />}
          </div>
        ))}
        {rows.length < LADDER_MAX ? <button type="button" className="link-btn ladder-add" onClick={() => { haptic('tap'); setRows([...rows, { player: '', result: '꽝' }]); }}><Icon.Plus size={14} />참가자 추가</button> : null}
      </div>
      <p className="sheet-note">결과는 올릴 때 순서가 무작위로 섞이고, 사다리를 타야 누가 무엇인지 정해져요. 결과가 모두 같으면 올릴 수 없어요.</p>
      {error ? <p className="room-details-error" role="alert">{error}</p> : null}
      <Busy className="btn primary wide" disabled={rows.length < LADDER_MIN} onClick={save}>사다리 올리기</Busy>
    </Sheet>
  );
}
