// 투표와 사다리의 작은 부품(두 앱의 Poll.jsx · Ladder.jsx 가 같이 써요). Mac 전용 부품(ui.jsx)은 부르지 않아요.
import React, { useEffect, useRef, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { useT } from '../lib/i18n.jsx';
import { whenText } from '../lib/format.js';
import { closeChoices, minutesLeft, nextChoices, pollTally, withVote } from '../lib/poll.js';
import { inputValue } from '../lib/reminders.js';
import { watchEdgeFade } from '../lib/edgeFade.js';
import { showEnd } from '../lib/ladder.js';
import { GameCardHead } from './gameCardParts.jsx';
import './pollParts.css';

/**
 * 투표 카드(두 앱 같이): 게임 카드와 같은 틀(머리 → 선택지 → 발). 하나만 선택하면 동그라미, 여러 개면 네모이고, 마감되면 그 표시를 걷고 가장 많은 것에만 색을 써요.
 * 마감 시각은 발에 한 번만 두고, 한 시간도 남지 않으면 머리에 남은 분으로 알려요. onWho: 누가 선택했는지 보기, onClose: [마감하기](없으면 단추도 없음)
 * preview: 아직 올리지 않은 초안(누를 수 없고 표 수가 없음. 결과처럼 읽히지 않게)
 */
export function PollFace({ poll, rows, total, closed, now, busy = false, canVote = false, preview = false, phone = false, onVote, onWho = null, onClose = null, children = null }) {
  const { t } = useT();
  const left = !closed && !preview ? minutesLeft(poll.closesAt, now) : 0;
  const pill = preview ? null : closed ? <span className="game-pill ended">{t('chat.poll.closed')}</span> : left ? <span className="game-pill running">{t('chat.poll.left', { n: left })}</span> : null;
  const when = poll.closesAt && (preview || (!closed && !left)) ? <time className="poll-until" dateTime={poll.closesAt}>{t('chat.poll.closesAt', { when: whenText(poll.closesAt) })}</time> : null;
  return (
    <div className={`game-card poll-card${closed ? ' closed' : ''}${preview ? ' preview' : ''}${poll.multi ? ' multi' : ''}`} role="group" aria-label={poll.question} aria-busy={busy || undefined}>
      <GameCardHead icon={<Icon.Poll size={phone ? 16 : 14} />} name={<>{t('chat.poll.badge')}<small className="poll-note">{t('chat.poll.namesShown')}</small></>} title={poll.question} pill={pill}>
        {poll.multi && !closed ? <p className="poll-hint">{t('chat.poll.multiHint')}</p> : null}
      </GameCardHead>
      <div className="poll-options" role="group" aria-label={poll.question}>
        {rows.map((r) => {
          const names = r.users.map((u) => u.name).join(', ');
          return (
            <button key={r.i} type="button" className={`poll-option${r.mine ? ' mine' : ''}${closed && r.top ? ' top' : ''}`} aria-pressed={r.mine} disabled={!canVote || busy}
              title={!phone && names ? names : undefined} aria-label={preview ? undefined : t('chat.poll.optionAria', { label: r.label, n: r.count, names })} onKeyDown={oneEnter} onClick={() => onVote?.(r.i)}>
              <span className="poll-bar" style={{ width: `${r.pct}%` }} aria-hidden="true" />
              {closed ? null : <span className="poll-mark" aria-hidden="true">{r.mine ? <Icon.Check size={12} sw={2.4} /> : null}</span>}
              <span className="poll-label">{r.label}{closed && r.mine ? <small className="poll-mine">{t('chat.poll.myPick')}</small> : null}</span>
              {closed && r.top ? <span className="poll-top">{t('chat.poll.top')}</span> : null}
              {preview ? null : <span className="poll-count">{t('chat.poll.votes', { n: r.count })}</span>}
            </button>
          );
        })}
      </div>
      {preview && !when ? null : (
        <div className="game-foot poll-foot">
          <span className="poll-meta">
            {when}
            {preview ? null : total ? <button type="button" className="poll-voters" aria-haspopup="dialog" onClick={onWho}>{t('chat.poll.voters', { n: total })}<Icon.Right size={12} /></button> : <span>{t('chat.poll.noVoters')}</span>}
          </span>
          {onClose ? <button type="button" className="poll-close" disabled={busy} onClick={onClose}>{t('chat.poll.close')}</button> : null}
        </div>
      )}
      {children}
    </div>
  );
}

/** 누가 무엇을 선택했는지: 선택지마다 표 수와 사람. face(user): 앱의 얼굴 그림 */
export function PollVoters({ rows, face }) {
  const { t } = useT();
  return (
    <ul className="poll-who">
      {rows.map((r) => (
        <li key={r.i}>
          <div className="poll-who-head"><b>{r.label}</b><span>{t('chat.poll.votes', { n: r.count })}</span></div>
          {r.users.length ? <ul className="poll-who-names">{r.users.map((u) => <li key={u.id}>{face(u)}<span>{u.name}</span></li>)}</ul> : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * 마감 정하기: 없음 · 자주 쓰는 시각(DP-97) · 직접 선택. value: 마감 시각(없으면 ''), custom: 직접 선택하는 중(아래에 날짜·시간 칸)
 * 고른 단추는 그 시각이 그대로인 동안 켜져 있어요("1시간 뒤"는 시간이 흐르면 가리키는 시각이 달라져서, 고른 것을 기억해요).
 */
export function CloseChips({ value, custom = false, onPick, onCustom, disabled = false }) {
  const { t } = useT();
  const list = closeChoices().map((c) => ({ id: c.id, at: inputValue(c.at) }));
  const [picked, setPicked] = useState(() => ({ id: list.find((c) => c.at === value)?.id, at: value }));
  const on = custom ? 'custom' : !value ? 'none' : picked.at === value ? picked.id : list.find((c) => c.at === value)?.id;
  const chip = (id, go) => <button key={id} type="button" className={`poll-chip${on === id ? ' on' : ''}`} aria-pressed={on === id} disabled={disabled} onClick={go}>{t(`chat.poll.close_${id}`)}</button>;
  return (
    <>
      <div className="poll-chips" role="group" aria-label={t('chat.poll.deadline')}>
        {chip('none', () => onPick(''))}
        {list.map((c) => chip(c.id, () => { setPicked(c); onPick(c.at); }))}
        {chip('custom', onCustom)}
      </div>
      {value && !custom ? <p className="poll-when">{t('chat.poll.closesAt', { when: whenText(new Date(value).toISOString()) })}</p> : null}
    </>
  );
}

/**
 * 투표하기(두 앱 같이). 누르자마자 표시하고, 보내는 동안 이어서 누른 것은 마지막 모습으로 한 번 더 보내요. 빠르게 눌러도 앞 선택이 빠지거나 뒤에 누른 것이 버려지지 않아요.
 * votes: 서버가 준 표, send(choices): 보내기(실패하면 던져요 → 표시를 서버 것으로 되돌려요). 돌려주는 votes 는 내가 누른 것까지 더한 표예요.
 */
export function useVote(poll, votes, me, send) {
  const [want, setWant] = useState(null); // 눌렀지만 서버가 아직 알려 오지 않은 내 선택
  const box = useRef({ want: null, busy: false, server: [], tap: {} });
  const server = pollTally(poll, votes, me?.id).mine;
  box.current.server = server;
  const put = (v) => { box.current.want = v; setWant(v); };
  // 서버 표에서 내 선택이 바뀌면 그대로 따라가요(다른 기기에서 바꾼 것도). 보내는 중이면 끝난 뒤에 맞춰요.
  useEffect(() => { if (box.current.want && !box.current.busy) put(null); }, [String(server)]); // eslint-disable-line react-hooks/exhaustive-deps
  const press = async (i) => {
    const b = box.current;
    // 같은 칸을 두 번 누른 것(더블클릭)은 한 번으로 봐요. 다른 칸은 바로 받아요.
    const again = b.tap.i === i && Date.now() - b.tap.at < 300;
    b.tap = { i, at: Date.now() };
    if (again) return;
    put(nextChoices(poll, b.want ?? b.server, i));
    if (b.busy) return;
    b.busy = true;
    try {
      for (let sent = null; b.want && String(sent) !== String(b.want);) { sent = b.want; await send(sent); }
    } catch {
      put(null);
    } finally {
      b.busy = false;
    }
    if (b.want && String(b.want) === String(b.server)) put(null);
  };
  return { votes: want ? withVote(votes, want, me) : votes, press };
}

/** 선택지의 onKeyDown: Enter 를 누르고 있으면 되풀이되는 누름은 세지 않아요(골랐다가 바로 취소되던 것). Space 는 뗄 때 한 번만 눌려요. */
export const oneEnter = (e) => { if (e.repeat && e.key === 'Enter') e.preventDefault(); };

/** 사다리를 옆으로 미는 칸. 한 사람을 타면 선이 내려오는 동안 그 끝을 따라가요(모두 보기는 그대로 둬요). paths: 탄 순서대로 [{ end }] */
export function useLadderView(paths, n) {
  const box = useRef(null);
  useEffect(() => watchEdgeFade(box.current), []); // 옆으로 더 있는 쪽 끝을 흐려요
  const before = useRef(0);
  useEffect(() => {
    const one = paths.length === before.current + 1;
    before.current = paths.length;
    if (!one) return undefined;
    const still = globalThis.document?.documentElement?.hasAttribute?.('data-reduced-motion') || globalThis.window?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const timer = setTimeout(() => showEnd(box.current, paths.at(-1).end, n, !still), still ? 0 : 500);
    return () => clearTimeout(timer);
  }, [paths.length]); // eslint-disable-line react-hooks/exhaustive-deps
  return box;
}
