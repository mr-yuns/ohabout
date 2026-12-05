// AI 심판 말놀이 카드 몸(끝말잇기·초성 퀴즈·AI 퀴즈·스무고개). Mac(components/Game.jsx)과 폰(mobile/src/ui/Game.jsx)이 같이 써요(design.md 3절·1.10).
// - 공통: 심판을 기다리는 줄(문제 준비·판정 중, 20초 넘으면 "조금 늦어지고 있어요"), 멈춤 칸([여기서 끝내기]·[심판 바꾸기]·[사람끼리 판정]),
//   사람끼리 판정(👍 인정·👎 불인정). 판정 줄 모양: ✓ 인정 · 까닭 (--ok-ink) / ✕ 불인정 · 까닭 (--danger-ink).
// - 종류별: 끝말잇기(다음 글자·최근 말·목숨·입력), 초성 퀴즈(초성·뜻풀이·맞힌 사람), AI 퀴즈(문제·보기·공개·점수), 스무고개(남은 질문·질문 기록·질문/정답 말하기).
// 규칙 판정은 서버·심판이 해요. 화면은 받은 공개 상태를 그리고 수를 보낼 뿐이에요(문제·정답은 공개된 뒤에만 상태에 있어요).
// 두 앱의 단추·얼굴 부품이 달라 단추 모양(mode)과 얼굴(face)을 받아 써요.
import React, { useEffect, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { cancelLine, peekGame, putGame, putPrivate, runGameAction } from '../lib/games.js';
import { TWENTY_ANSWER_NAMES, aiName, wordResultText, humanReason, judgingText, letterText, pausedRefereeChoices, pauseText, refereeChoices, scoreRows, verdictLine, voteView, wordProblem } from '../lib/wordGames.js';
import { thisRoom } from '../../core/roomTerms.mjs';
import './wordGames.css';

const BTN = {
  mac: { base: 'btn sm', primary: 'btn sm primary', text: 'btn text sm' },
  phone: { base: 'btn small', primary: 'btn small primary', text: 'btn small text' },
};
// 모집 중 카드의 한 줄(무엇을 하게 되는지)
const OPEN_NOTE = {
  wordchain: '모이면 [시작]을 눌러요. 순서와 첫 글자는 서버가 뽑아요.',
  choseong: '시작하면 심판 봇이 문제를 내요. 문제는 모두에게 같은 순간에 보여요.',
  quiz: '시작하면 심판 봇이 문제를 내요. 문제는 심판 봇 주인에게도 미리 보이지 않아요.',
  twenty: '시작하면 심판 봇이 정답을 정해요. 모두 한 팀이에요.',
};
const Spin = () => <i className="spin sm accent" aria-hidden="true" />;

/** 말놀이 카드 몸. api(method, path, body): 방 서버 호출. toast(글, 종류). members: 방 구성원 줄(심판 바꾸기). */
// dm: 게임이 있는 방의 종류(room.dm, 모르면 null → 종류 없는 말)
export function WordBody({ game, meta, nameOf, face, meId, live, now, api, toast, members = [], dm = null, mode = 'mac', canPost = true, haptic = () => {} }) {
  const [busy, setBusy] = useState('');
  const b = BTN[mode] || BTN.mac;
  const joined = (game.players || []).some((p) => p.userId === meId);
  const played = joined || (game.startPlayers || []).includes(meId);
  async function send(action, label = action.path) {
    if (busy || !live || !canPost) return null;
    haptic('tap');
    setBusy(label);
    const started = Date.now();
    try {
      const out = await runGameAction(api, game, action);
      if (out.stale) toast?.(out.message, 'info');
      return out;
    } catch (e) {
      toast?.(e.message, 'bad');
      haptic('warn');
      return null;
    } finally {
      setTimeout(() => setBusy(''), Math.max(0, 400 - (Date.now() - started)));
    }
  }
  // 멈춘 판의 선택지·심판 바꾸기는 move 가 아닌 길이라 직접 불러요
  async function call(path, body = {}, label = path) {
    if (busy || !live || !canPost) return false;
    haptic('tap');
    setBusy(label);
    try {
      const out = await api('POST', `/api/rooms/${game.roomId}/games/${game.id}/${path}`, body);
      if (out?.game) putGame(out.game);
      if (out?.mine) putPrivate(game.id, { v: out.game?.v, ...out.mine });
      return true;
    } catch (e) {
      toast?.(e.message, 'bad');
      return false;
    } finally {
      setBusy('');
    }
  }
  const common = { game, nameOf, face, meId, live: live && canPost, busy, send, b, played, joined, now };
  const judging = game.status === 'running' ? judgingText(game, nameOf, now) : null;
  return (
    <div className={`word-body ${mode}`}>
      {meta?.topic ? <p className="word-topic"><span>{game.type === 'twenty' ? '범주' : '주제'}</span>{meta.topic}</p> : null}
      {game.status === 'open' ? <p className="word-note">{OPEN_NOTE[game.type]}</p> : null}
      {/* 저절로 취소된 판(멈춘 채 30분)은 그 까닭을 보여요 */}
      {game.status === 'cancelled' ? <p className="word-note">{cancelLine(game) || '취소된 게임이에요'}</p> : null}
      {game.status === 'paused' ? <PausedPanel {...common} members={members} dm={dm} call={call} /> : null}
      {game.startedAt && game.status !== 'cancelled' ? <>
        {game.type === 'wordchain' ? <Wordchain {...common} /> : null}
        {game.type === 'choseong' ? <Choseong {...common} /> : null}
        {game.type === 'quiz' ? <Quiz {...common} /> : null}
        {game.type === 'twenty' ? <Twenty {...common} /> : null}
      </> : null}
      {game.state?.vote && game.status === 'running' ? <VotePanel {...common} /> : null}
      {/* 출제는 늘, 판정은 20초가 넘으면 한 줄(판정 중인 말은 종류별 몸에 이미 보여요) */}
      {judging && (judging.make || judging.slow) ? <p className="word-judging" role="status"><Spin />{judging.text}{judging.slow ? ' · 조금 늦어지고 있어요' : ''}</p> : null}
      {game.status === 'ended' && game.type !== 'twenty' ? <p className="game-result">{wordResultText(game, nameOf)}</p> : null}
      {game.status === 'ended' && game.type !== 'twenty' ? <Scores game={game} nameOf={nameOf} face={face} meId={meId} /> : null}
    </div>
  );
}

/** 멈춤 칸: 안내 한 줄 + [여기서 끝내기](글자) [심판 바꾸기](보통) [사람끼리 판정](주). 참가자·만든 사람만 단추를 봐요. */
function PausedPanel({ game, nameOf, meId, live, busy, b, played, members, dm = null, call }) {
  const [picking, setPicking] = useState(false);
  const can = live && (played || game.createdBy === meId);
  const human = humanReason(game);
  // 숨김 출제 게임은 참가 중인 사람의 AI 를 고를 수 없어요(흐림 + 까닭, 서버도 막음)
  const choices = pausedRefereeChoices(game, members, meId, dm);
  return (
    <div className="word-paused" role="alert">
      <p className="word-paused-line"><Icon.Pause size={14} />{pauseText(game, nameOf, dm)}</p>
      {can ? <div className="word-paused-acts">
        <button type="button" className={b.text} disabled={!!busy} onClick={() => call('end', {}, 'end')}>{busy === 'end' ? <Spin /> : null}여기서 끝내기</button>
        <span className="grow" />
        <button type="button" className={b.base} disabled={!!busy} aria-expanded={picking} onClick={() => setPicking((v) => !v)}>심판 바꾸기</button>
        <button type="button" className={b.primary} disabled={!!busy || !!human} title={human || undefined} onClick={() => call('human', {}, 'human')}>{busy === 'human' ? <Spin /> : null}사람끼리 판정</button>
      </div> : <p className="word-note">참가자가 이어 갈 방법을 정하는 중이에요.</p>}
      {can && human ? <p className="word-note">{human}</p> : null}
      {can && picking ? (
        <div className="word-referees" role="radiogroup" aria-label="새 심판">
          {choices.length ? choices.map((c) => (
            <button key={c.id} type="button" role="radio" aria-checked={false} className="word-referee" disabled={!c.ok || !!busy}
              onClick={async () => { if (await call('referee', { userId: c.id }, `ref${c.id}`)) setPicking(false); }}>
              {busy === `ref${c.id}` ? <Spin /> : <Icon.Sparkle size={14} />}
              <span><b>{c.mine ? '내 봇' : `${c.name}님의 봇`}</b>{c.ai ? <small> · {aiName(c.ai)}</small> : null}{c.reason ? <small className="why">{c.reason}</small> : null}</span>
            </button>
          )) : <p className="word-note">바꿀 수 있는 봇이 없어요.</p>}
        </div>
      ) : null}
    </div>
  );
}

/** 사람끼리 판정: 항목마다 [인정]·[불인정](답을 낸 사람은 못 해요), 던진 표 수 */
function VotePanel({ game, nameOf, meId, live, busy, send, b }) {
  const v = voteView(game, meId);
  if (!v) return null;
  return (
    <div className="word-vote" role="group" aria-label="사람끼리 판정">
      <p className="word-vote-head">사람끼리 판정 · 15초 안에 정해요{v.q ? ` · ${v.q}` : ''}</p>
      {v.items.map((it) => (
        <div key={it.key} className="word-vote-item">
          <span className="word-vote-text"><b>‘{it.text || '(빈 답)'}’</b> <small>{nameOf(it.userId)}님{it.answer ? ` · 정답 ${it.answer}` : ''}</small></span>
          <span className="word-vote-count">인정 {it.yes} · 불인정 {it.no}</span>
          {it.can && live ? <span className="word-vote-acts">
            <button type="button" className={`${b.base}${it.mine === true ? ' on' : ''}`} aria-pressed={it.mine === true} disabled={!!busy} onClick={() => send({ path: 'move', body: { kind: 'vote', data: { key: it.key, ok: true } } }, `y${it.key}`)}>
              {busy === `y${it.key}` ? <Spin /> : <Icon.Check size={14} />}인정</button>
            <button type="button" className={`${b.base}${it.mine === false ? ' on' : ''}`} aria-pressed={it.mine === false} disabled={!!busy} onClick={() => send({ path: 'move', body: { kind: 'vote', data: { key: it.key, ok: false } } }, `n${it.key}`)}>
              {busy === `n${it.key}` ? <Spin /> : <Icon.Close size={14} />}불인정</button>
          </span> : null}
        </div>
      ))}
    </div>
  );
}

/** 한 줄 입력 + [보내기]. check: 보내기 전에 화면에서 거르는 규칙(서버와 같은 규칙) */
export function Entry({ placeholder, label, onSend, busy, b, check = null, maxLength = 40, autoFocus = false }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const sending = busy === 'entry';
  async function submit(e) {
    e?.preventDefault();
    const value = text.trim();
    if (!value || busy) return;
    const p = check?.(value);
    if (p) { setError(p); return; }
    setError('');
    const out = await onSend(value);
    if (out?.ok) setText('');
    if (out?.note) setError(out.note);
  }
  return (
    <form className="word-entry" onSubmit={submit}>
      <input className="word-input" value={text} maxLength={maxLength} placeholder={placeholder} aria-label={label} autoFocus={autoFocus} enterKeyHint="send"
        aria-invalid={!!error || undefined} onChange={(e) => { setText(e.target.value); setError(''); }} />
      <button type="submit" className={b.primary} disabled={!text.trim() || !!busy}>{sending ? <Spin /> : null}보내기</button>
      {error ? <p className="word-error" role="alert">{error}</p> : null}
    </form>
  );
}

// ── 끝말잇기

function Wordchain({ game, nameOf, face, meId, live, busy, send, b }) {
  const st = game.state || {};
  const chain = st.chain || [];
  const recent = chain.slice(-4);
  const last = verdictLine(st.last, nameOf);
  const pending = game.status !== 'ended' && st.job ? st.job : null;
  const myTurn = game.status === 'running' && game.phase === 'turn' && st.turn === meId;
  const order = st.order || [];
  return (
    <>
      {game.status !== 'ended' ? (
        <div className="word-next">
          <span className="word-next-letter" aria-label={`다음 글자 ${letterText(st.letter)}`}>{st.letter}</span>
          <span className="word-next-text">
            <b>{chain.length ? `‘${letterText(st.letter)}’(으)로 시작` : `첫 글자 ‘${letterText(st.letter)}’`}</b>
            <small>{game.phase === 'turn' && st.turn ? (st.turn === meId ? '내 차례예요' : `${nameOf(st.turn)}님 차례`) : game.phase === 'vote' ? '사람끼리 판정하는 중' : ''}</small>
          </span>
        </div>
      ) : null}
      {(recent.length || pending) && game.status !== 'ended' ? (
        <ol className="word-chain" aria-label="이어진 말">
          {chain.length > recent.length ? <li className="more">…{chain.length - recent.length}개</li> : null}
          {recent.map((c, i) => <li key={`${c.w}-${i}`}><b>{c.w}</b><small>{nameOf(c.by)}</small></li>)}
          {pending ? <li className="pending"><b>{pending.word}</b><small>{game.status === 'paused' ? '판정을 기다리는 중' : <><Spin />판정 중</>}</small></li> : null}
        </ol>
      ) : null}
      {last && game.status !== 'ended' ? (
        <p className={`word-verdict ${last.ok ? 'ok' : 'bad'}`}>{last.ok ? <Icon.Check size={14} /> : <Icon.Close size={14} />}{last.word ? <b>‘{last.word}’</b> : null}{last.text}</p>
      ) : null}
      {order.length && game.status !== 'ended' ? (
        <ul className="word-lives" aria-label="목숨">
          {order.map((id) => {
            const out = !(st.alive || []).includes(id);
            return <li key={id} className={`${st.turn === id && game.phase === 'turn' ? 'on' : ''}${out ? ' out' : ''}`}>{face(id)}<span>{nameOf(id)}</span><small>{out ? '탈락' : `♥${st.lives?.[id] ?? 0}`}</small></li>;
          })}
        </ul>
      ) : null}
      {myTurn && live ? <Entry key={`${game.turnSeq}`} autoFocus placeholder={`${letterText(st.letter)}(으)로 시작하는 낱말`} label="낱말" b={b} busy={busy}
        check={(v) => wordProblem(st, v)} maxLength={15}
        onSend={async (word) => { const out = await send({ path: 'move', body: { kind: 'word', data: { word } } }, 'entry'); return out; }} /> : null}
      {game.status === 'ended' && chain.length ? <p className="word-line">{chain.map((c) => c.w).join(' → ')}</p> : null}
    </>
  );
}

// ── 초성 퀴즈

function Choseong({ game, nameOf, live, busy, send, b, joined }) {
  const st = game.state || {};
  const solved = st.solved || [];
  const reveal = String(game.phase).startsWith('reveal-') ? solved[solved.length - 1] : null;
  const asking = game.status === 'running' && String(game.phase).startsWith('round-');
  return (
    <>
      {game.phase === 'prepare' ? null : game.status !== 'ended' ? (
        <div className="word-cho">
          <span className="word-cho-letters" aria-label={`초성 ${[...(st.cho || '')].join(' ')}`}>{reveal ? reveal.word : st.cho}</span>
          {reveal ? <span className={`word-cho-who ${reveal.by ? 'ok' : ''}`}>{reveal.by ? <><Icon.Check size={14} />{nameOf(reveal.by)}님 +{reveal.points}</> : '아무도 못 맞혔어요'}</span> : null}
        </div>
      ) : null}
      {asking ? <p className="word-hint">{st.hint ? <><b>뜻풀이</b>{st.hint}</> : '20초가 지나면 뜻풀이가 나와요 · 먼저 맞히면 2점'}</p> : null}
      {asking && joined && live ? <Entry key={game.turnSeq} placeholder="정답" label="정답" b={b} busy={busy} maxLength={30}
        onSend={async (text) => {
          const before = game.phase;
          const out = await send({ path: 'move', body: { kind: 'answer', data: { text } } }, 'entry');
          return out?.ok && peekGame(game.id)?.phase === before ? { ok: true, note: `‘${text}’은(는) 아니에요` } : out;
        }} /> : null}
      {solved.length && (game.status === 'ended' || solved.length > 1) ? (
        <ol className="word-chain" aria-label="지난 문제">
          {solved.slice(game.status === 'ended' ? 0 : -3).map((s) => <li key={s.n}><b>{s.word}</b><small>{s.by ? `${nameOf(s.by)} +${s.points}` : '못 맞힘'}</small></li>)}
        </ol>
      ) : null}
    </>
  );
}

// ── AI 퀴즈

function Quiz({ game, nameOf, meId, live, busy, send, b, joined }) {
  const st = game.state || {};
  const asking = game.status === 'running' && String(game.phase).startsWith('q-') && st.current;
  const shown = String(game.phase).startsWith('a-') ? st.past?.[st.past.length - 1] : null;
  const mineDone = (st.answered || []).includes(meId);
  const [picked, setPicked] = useState(null);
  useEffect(() => { setPicked(null); }, [st.n]);
  return (
    <>
      {asking ? (
        <div className="word-quiz">
          <p className="word-quiz-q"><span>{st.n}/{st.count}</span>{st.current.q}</p>
          {st.current.choices ? (
            <div className="word-choices" role="radiogroup" aria-label="보기">
              {st.current.choices.map((c, i) => (
                <button key={i} type="button" role="radio" aria-checked={picked === i} className={`word-choice${picked === i ? ' on' : ''}`} disabled={!joined || mineDone || !live || !!busy}
                  onClick={async () => { setPicked(i); await send({ path: 'move', body: { kind: 'answer', data: { choice: i } } }, `c${i}`); }}>
                  <span className="word-choice-n">{i + 1}</span><span>{c}</span>{busy === `c${i}` ? <Spin /> : null}
                </button>
              ))}
            </div>
          ) : joined && !mineDone && live ? <Entry key={st.n} placeholder="답" label="답" b={b} busy={busy} onSend={(text) => send({ path: 'move', body: { kind: 'answer', data: { text } } }, 'entry')} /> : null}
          <p className="word-note">{mineDone ? `답했어요 · ${(st.answered || []).length}/${(game.players || []).length}명 답함` : `${(st.answered || []).length}/${(game.players || []).length}명 답함`}</p>
        </div>
      ) : null}
      {String(game.phase).startsWith('judging-') ? <p className="word-judging" role="status"><Spin />{game.referee ? `${nameOf(game.referee.userId)}님의 봇이` : '심판 봇이'} 답을 채점하는 중</p> : null}
      {shown ? <QuizReveal item={shown} format={st.format} meId={meId} nameOf={nameOf} /> : null}
      {game.status === 'ended' && st.past?.length ? <QuizReveal item={st.past[st.past.length - 1]} format={st.format} meId={meId} nameOf={nameOf} /> : null}
    </>
  );
}
function QuizReveal({ item, format, meId, nameOf }) {
  const answer = format === 'choice' ? item.choices?.[item.answer] : item.answer;
  const mine = item.results?.[meId];
  const right = Object.entries(item.results || {}).filter(([, r]) => r.ok).sort((a, b) => b[1].pts - a[1].pts);
  return (
    <div className="word-reveal">
      <p className="word-quiz-q"><span>{item.n}</span>{item.q}</p>
      <p className="word-verdict ok"><Icon.Check size={14} />정답 <b>{format === 'choice' ? `${item.answer + 1}. ${answer}` : answer}</b></p>
      {item.explain ? <p className="word-note">{item.explain}</p> : null}
      {mine ? <p className={`word-verdict ${mine.ok ? 'ok' : 'bad'}`}>{mine.ok ? <Icon.Check size={14} /> : <Icon.Close size={14} />}내 답 {format === 'choice' ? `${(mine.choice ?? -1) + 1}번` : `‘${mine.text}’`}{mine.ok ? ` · +${mine.pts}점` : ''}</p> : null}
      {right.length ? <p className="word-note">맞힌 사람 {right.map(([id]) => `${nameOf(Number(id))}님`).join(', ')}</p> : null}
    </div>
  );
}

// ── 스무고개

function Twenty({ game, nameOf, meId, live, busy, send, b }) {
  const st = game.state || {};
  const [kind, setKind] = useState('ask');
  const myTurn = game.status === 'running' && game.phase === 'ask' && st.turn === meId;
  const log = st.log || [];
  const pending = game.status !== 'ended' && st.job && st.job.task !== 'make_twenty' ? st.job : null;
  return (
    <>
      {game.phase !== 'prepare' ? (
        <p className="word-twenty-left"><b>남은 질문 {st.left}</b>{game.status === 'running' && game.phase === 'ask' ? <small>{st.turn === meId ? '내 차례예요' : `${nameOf(st.turn)}님 차례`}</small> : null}</p>
      ) : null}
      {log.length || pending ? (
        <ol className="word-log" aria-label="질문 기록">
          {log.slice(-5).map((l, i) => (
            <li key={i} className={l.answer}><span className="q">{l.kind === 'guess' ? '정답?' : 'Q'}</span><span className="t">{l.text}<small>{nameOf(l.by)}</small></span><b>{TWENTY_ANSWER_NAMES[l.answer] || ''}</b></li>
          ))}
          {pending ? <li className="pending"><span className="q">{pending.task === 'judge_guess' ? '정답?' : 'Q'}</span><span className="t">{pending.text}<small>{nameOf(pending.userId)}</small></span><b>{game.status === 'paused' ? '답을 기다리는 중' : <><Spin />답하는 중</>}</b></li> : null}
        </ol>
      ) : null}
      {game.status === 'ended' && game.result && !game.result.stopped ? (
        <p className={`word-verdict ${game.result.winner === 'team' ? 'ok' : 'bad'}`}>{game.result.winner === 'team' ? <Icon.Check size={14} /> : <Icon.Close size={14} />}정답 <b>{game.result.answer}</b>{game.result.winner === 'team' ? ` · ${nameOf(game.result.by)}님이 맞혔어요` : ' · 봇이 이겼어요'}</p>
      ) : null}
      {game.phase === 'vote' && st.answer ? <p className="word-note">정답은 ‘{st.answer}’예요. 같은 것을 말했는지 정해 주세요.</p> : null}
      {myTurn && live ? <>
        <div className="word-seg" role="radiogroup" aria-label="할 일">
          <button type="button" role="radio" aria-checked={kind === 'ask'} className={kind === 'ask' ? 'on' : ''} onClick={() => setKind('ask')}>질문</button>
          <button type="button" role="radio" aria-checked={kind === 'guess'} className={kind === 'guess' ? 'on' : ''} onClick={() => setKind('guess')}>정답 말하기</button>
        </div>
        <Entry key={`${game.turnSeq}-${kind}`} autoFocus placeholder={kind === 'ask' ? '예/아니요로 답할 질문' : '정답'} label={kind === 'ask' ? '질문' : '정답'} b={b} busy={busy} maxLength={80}
          onSend={(text) => send({ path: 'move', body: { kind, data: { text } } }, 'entry')} />
      </> : null}
    </>
  );
}

/** 끝난 판의 점수 줄(높은 순) */
function Scores({ game, nameOf, face, meId }) {
  const rows = scoreRows(game);
  const winners = new Set(game.result?.winners || []);
  if (!rows.length || game.result?.stopped && !rows.some((r) => r.score)) return null;
  return (
    <ul className="game-rows" aria-label="점수">
      {rows.map((r) => (
        <li key={r.userId} className={`game-row${winners.has(r.userId) ? ' win' : ''}`}>
          {face(r.userId)}<span className="game-row-name">{nameOf(r.userId)}{r.userId === meId ? <small>나</small> : null}</span>
          <span className="game-row-val"><b>{r.score}</b>{game.type === 'wordchain' ? '단어' : '점'}</span>
        </li>
      ))}
    </ul>
  );
}

/** 심판 고르기 칸(설정 창·시트): 내 AI(기본) · 고를 수 있는 사람의 AI · 고를 수 없으면 흐리게 + 까닭 */
export function RefereePicker({ members, meId, dm = null, value, onChange, disabled = false }) {
  const choices = refereeChoices(members, meId, dm);
  if (!choices.length) return <p className="word-note">{thisRoom(dm, '에')} 봇을 켠 사람이 없어요. 내 역할과 봇 플랫폼에서 봇을 켜면 심판을 볼 수 있어요.</p>;
  return (
    <div className="word-referees" role="radiogroup" aria-label="심판 봇">
      {choices.map((c) => (
        <button key={c.id} type="button" role="radio" aria-checked={value === c.id} className={`word-referee${value === c.id ? ' on' : ''}`} disabled={disabled || !c.ok}
          title={c.reason || undefined} onClick={() => onChange(c.id)}>
          {value === c.id ? <Icon.Check size={14} /> : <Icon.Sparkle size={14} />}
          <span><b>{c.mine ? '내 봇' : `${c.name}님의 봇`}</b>{c.ai ? <small> · {aiName(c.ai)}</small> : null}{c.reason ? <small className="why">{c.reason}</small> : null}</span>
        </button>
      ))}
    </div>
  );
}
