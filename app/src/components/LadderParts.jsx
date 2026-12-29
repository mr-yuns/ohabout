// 사다리의 공통 조각(Mac components/Ladder.jsx·폰 mobile/src/ui/Ladder.jsx 가 같이 써요).
//   LadderFace  카드: 게임 카드와 같은 틀(머리 → 사다리 → 결과 줄 → 단추). 글은 본문색, 참가자 색은 선과 동그라미에만 써요.
//   LadderForm  만들기 칸: 참가자 → 당첨 수와 내용 → 제목. 결과를 하나하나 쓰고 싶으면 그 자리에서 줄마다 적는 칸으로 바꿔요. 상태는 lib/ladder.js 의 ladderStart
// 사다리를 타는 것은 각자의 화면에서만 해요(누가 누구를 눌렀는지는 서버로 가지 않음). 같은 사다리라 누구에게나 결과는 같아요.
import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import { LADDER_LABEL_MAX, LADDER_MAX, LADDER_MIN, LADDER_TITLE_MAX, tracePath } from '../../core/ladder.mjs';
import { isMiss, ladderCount, ladderOwn, ladderWins, picksByFind } from '../lib/ladder.js';
import { GameCardHead } from './gameCardParts.jsx';
import { AddTitle, ItemsCount, NamePick, Stepper } from './GameSetupParts.jsx';
import { useLadderView } from './PollParts.jsx';
import './ladderParts.css';

// 참가자 색: 고정 팔레트(색 이름이 아니라 순서로 구분). 이름 앞 동그라미·선·결과 줄이 같은 색으로 이어져요.
const COLORS = ['#4f7cff', '#e8590c', '#2f9e44', '#ae3ec9', '#d9a300', '#1098ad', '#e64980', '#5c940d', '#7048e8', '#c92a2a'];
const colorOf = (i) => ({ '--c': COLORS[i % COLORS.length] });
// 그림판 크기(가상 단위). 참가자 수와 상관없이 같은 비율로 그려 카드 폭에 맞춰요(세로줄은 위아래 이름 칸의 가운데에 옴).
const W = 400;
const H = 160;
const nothing = () => {};
// 가장 긴 낱말의 대략 폭(em): 한글 한 글자 1, 그 밖 0.55
const wordWidth = (list) => Math.max(0, ...list.flatMap((v) => String(v).split(/\s+/)).map((w) => [...w].reduce((sum, ch) => sum + (ch.codePointAt(0) > 0x2e7f ? 1 : 0.55), 0)));
const STACK_EM = 22; // 이름과 동그라미를 나란히 둔 줄이 이보다 넓으면 동그라미를 이름 위로

/** preview: 아직 올리지 않은 AI 제안. 첫 모습(가로줄 가림)만 보이고 이름을 눌러 타기는 막아요(사다리는 올릴 때 새로 만듦). */
export function LadderFace({ ladder, preview = false, phone = false, haptic = nothing }) {
  const { t } = useT();
  const [shown, setShown] = useState([]); // 이 화면에서 사다리를 탄 참가자(누른 순서)
  const n = ladder.players.length;
  const row = H / (ladder.rows + 1);
  const x = (col) => ((col + 0.5) * W) / n;
  const paths = shown.map((i) => ({ i, ...tracePath(ladder, i) }));
  const endOf = new Map(paths.map((p) => [p.end, p.i]));
  const all = shown.length === n;
  const scroller = useLadderView(paths, n);
  const play = (i) => { haptic('select'); setShown((list) => (list.includes(i) ? list : [...list, i])); };
  const buttons = preview ? [] : [
    ...(shown.length ? [[t('chat.ladder.reset'), () => setShown([])]] : []),
    ...(all ? [] : [[t('chat.ladder.showAll'), () => setShown((cur) => [...cur, ...ladder.players.map((_, i) => i).filter((i) => !cur.includes(i))])]]),
  ];
  return (
    <div className={`game-card ladder-card${preview ? ' preview' : ''}`} data-many={n > 5 || undefined} data-stack={n > 5 || n * (Math.min(6, wordWidth(ladder.players)) + 1.6) > STACK_EM || undefined} style={{ '--ladder-n': n }} role="group" aria-label={ladder.title || t('games.names.ladder')}>
      <GameCardHead icon={<Icon.Ladder size={phone ? 16 : 14} />} name={t('games.names.ladder')} title={ladder.title}
        pill={shown.length ? <span className={`game-pill ${all ? 'ended' : 'running'}`}>{all ? t('chat.ladder.done') : t('chat.ladder.opened', { n: shown.length, total: n })}</span> : null} />
      <div className="ladder-scroll" ref={scroller} data-hscroll><div className="ladder-wide">
        <div className="ladder-cols">
          {ladder.players.map((p, i) => (
            <button key={i} type="button" className={`ladder-player${shown.includes(i) ? ' on' : ''}`} style={colorOf(i)} aria-pressed={shown.includes(i)} aria-label={preview ? p : t('chat.ladder.ride', { name: p })} title={phone ? undefined : p} disabled={preview} onClick={() => play(i)}><i className="ladder-dot" aria-hidden="true" /><span>{p}</span></button>
          ))}
        </div>
        {/* 그림은 카드 폭에 맞춰 줄어들어서, 안내 글은 그림 안 글자가 아니라 그 위에 얹은 글(늘 같은 크기)로 둬요. */}
        <div className="ladder-stage">
          <svg className={`ladder-svg${shown.length ? '' : ' covered'}`} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={t(shown.length || preview ? 'chat.ladder.svg' : 'chat.ladder.tapCover')}>
            {ladder.players.map((_, i) => <line key={`v${i}`} className="ladder-line" x1={x(i)} y1={0} x2={x(i)} y2={H} />)}
            {shown.length > 0 && ladder.rungs.map(([r, c]) => <line key={`r${r}:${c}`} className="ladder-line" x1={x(c)} y1={(r + 1) * row} x2={x(c + 1)} y2={(r + 1) * row} />)}
            {paths.map((p) => <polyline key={`p${p.i}`} className="ladder-path" pathLength="1" style={{ stroke: COLORS[p.i % COLORS.length] }} points={p.points.map(([c, y]) => `${x(c)},${y * row}`).join(' ')} />)}
          </svg>
          {!shown.length && !preview ? <span className="ladder-cover" aria-hidden="true"><span className="ladder-cover-text">{t('chat.ladder.tapCover')}</span></span> : null}
        </div>
        <div className="ladder-cols">
          {ladder.results.map((r, j) => <span key={j} className={`ladder-result${endOf.has(j) ? ' on' : ''}`} title={phone ? undefined : r}><span>{r}</span></span>)}
        </div>
      </div></div>
      {paths.length ? (
        <ul className="ladder-summary">
          {[...paths].sort((a, b) => a.i - b.i).map((p) => <li key={p.i} style={colorOf(p.i)}><i className="ladder-dot" aria-hidden="true" /><span>{ladder.players[p.i]}</span><b className={isMiss(ladder.results[p.end]) ? 'miss' : undefined}>{ladder.results[p.end]}</b></li>)}
        </ul>
      ) : null}
      {buttons.length ? (
        <div className={phone ? `game-acts n${buttons.length}` : 'ladder-acts'}>
          {buttons.map(([label, go]) => <button key={label} type="button" className={phone ? 'btn' : 'btn sm'} onClick={() => { haptic('tap'); go(); }}>{label}</button>)}
        </div>
      ) : null}
    </div>
  );
}

/** s·set: lib/ladder.js 의 상태와 바꾸기(바뀐 칸만), people: 대화 구성원 이름(ladderPeople), meName: 내 이름 */
export function LadderForm({ s, set, people, meName, busy = false, phone = false, haptic = nothing }) {
  const { t } = useT();
  const list = useRef(null);
  const added = useRef(false);
  const names = [...people, ...s.extra];
  const full = s.picks.length >= LADDER_MAX;
  const wins = ladderWins(s);
  const add = (name) => {
    haptic('tap');
    const extra = names.includes(name) ? s.extra : [...s.extra, name];
    set({ extra, picks: [...people, ...extra].filter((x) => x === name || s.picks.includes(x)) });
  };
  const setRow = (i, key, v) => set({ rows: s.rows.map((r, j) => (j === i ? { ...r, [key]: v } : r)) });
  // [참가자 추가]: 새 줄의 이름 칸으로 바로 옮겨 가요
  useEffect(() => { if (added.current) { added.current = false; list.current?.querySelector('.ladder-edit-row:last-of-type input')?.focus(); } }, [s.rows.length]);
  return (
    <div className="ladder-form">
      {s.own ? (
        <section>
          <h4>{t('chat.ladder.playersAndResults')}</h4>
          <div className="ladder-edit-rows" ref={list}>
            {s.rows.map((r, i) => (
              <div key={i} className="ladder-edit-row">
                <input className="input" aria-label={t('chat.ladder.playerN', { n: i + 1 })} value={r.player} maxLength={LADDER_LABEL_MAX} disabled={busy} placeholder={t('chat.ladder.playerN', { n: i + 1 })} enterKeyHint="next" onChange={(e) => setRow(i, 'player', e.target.value)} />
                <input className="input" aria-label={t('chat.ladder.resultN', { n: i + 1 })} value={r.result} maxLength={LADDER_LABEL_MAX} disabled={busy} placeholder={t('chat.ladder.miss')} enterKeyHint={i === s.rows.length - 1 ? 'done' : 'next'} onChange={(e) => setRow(i, 'result', e.target.value)} />
                {s.rows.length > LADDER_MIN ? <button type="button" className="icon-btn" aria-label={t('chat.ladder.removeRow', { n: i + 1 })} title={phone ? undefined : t('chat.poll.remove')} disabled={busy} onClick={() => { haptic('tap'); set({ rows: s.rows.filter((_, j) => j !== i) }); }}><Icon.Close size={phone ? 16 : 12} /></button> : null}
              </div>
            ))}
          </div>
          {s.rows.length < LADDER_MAX ? <button type="button" className="gs-add" disabled={busy} onClick={() => { haptic('tap'); added.current = true; set({ rows: [...s.rows, { player: '', result: t('chat.ladder.miss') }] }); }}><Icon.Plus size={14} />{t('chat.ladder.addPlayer')}</button> : null}
          <button type="button" className="gs-add" disabled={busy} onClick={() => { haptic('tap'); set(ladderCount(s.rows, people)); }}>{t('chat.ladder.byCount')}</button>
        </section>
      ) : (
        <>
          <section>
            <h4>{t('chat.ladder.people')}<ItemsCount n={s.picks.length} max={LADDER_MAX} /></h4>
            <NamePick label={t('chat.ladder.people')} people={names.map((name) => ({ key: name, name, label: name === meName ? t('games.gameUi.setup.meName', { name }) : name }))} chosen={s.picks} full={full} disabled={busy} phone={phone}
              own={{ text: s.text, onText: (text) => set({ text }), onAdd: add, max: LADDER_LABEL_MAX, placeholder: t(picksByFind(names) ? 'chat.ladder.findName' : 'chat.ladder.addName'), add: t('chat.ladder.add') }}
              onPick={(name, on) => { haptic('select'); set({ picks: names.filter((x) => (x === name ? !on : s.picks.includes(x))) }); }} />
          </section>
          <section>
            <div className="ladder-wins">
              <h4>{t('chat.ladder.wins')}</h4>
              <Stepper label={t('chat.ladder.wins')} less={t('games.gameUi.setup.winsLess')} more={t('games.gameUi.setup.winsMore')} value={wins} min={1} max={Math.max(1, s.picks.length - 1)} disabled={busy} onChange={(k) => { haptic('select'); set({ wins: k, every: false }); }} />
            </div>
            {Array.from({ length: wins }, (_, i) => (
              <input key={i} className="input" value={s.prizes[i] || ''} maxLength={LADDER_LABEL_MAX} disabled={busy} placeholder={wins > 1 ? t('chat.ladder.prizeN', { n: i + 1 }) : t('chat.ladder.prize')} aria-label={wins > 1 ? t('chat.ladder.prizeN', { n: i + 1 }) : t('chat.ladder.prize')} enterKeyHint={i === wins - 1 ? 'done' : 'next'}
                onChange={(e) => set({ prizes: Array.from({ length: Math.max(wins, s.prizes.length) }, (_x, j) => (j === i ? e.target.value : s.prizes[j] || '')) })} />
            ))}
            <button type="button" className="gs-add" disabled={busy} onClick={() => { haptic('tap'); set(ladderOwn(s, people)); }}>{t('chat.ladder.byHand')}</button>
          </section>
        </>
      )}
      <AddTitle className={phone ? 'gs-field gs-title' : 'field'} value={s.title} max={LADDER_TITLE_MAX} label={t('games.gameUi.setup.title')} add={t('games.gameUi.setup.addTitle')} placeholder={t('chat.ladder.example')} disabled={busy} onTap={() => haptic('tap')} onChange={(title) => set({ title })} />
    </div>
  );
}
