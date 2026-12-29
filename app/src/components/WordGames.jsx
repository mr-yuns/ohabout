// AI 심판 말놀이 카드 몸(끝말잇기·초성 퀴즈·AI 퀴즈·스무고개). Mac(components/Game.jsx)과 폰(mobile/src/ui/Game.jsx)이 같이 써요(design.md 3절·1.10).
// - 공통: 심판을 기다리는 줄(문제 준비·판정 중, 출제 중일 때만 글로), 멈춤 칸([여기서 끝내기]·[심판 바꾸기]·[사람끼리 판정]),
//   사람끼리 판정(👍 인정·👎 불인정). 판정 줄 모양: ✓ 인정 · 까닭 (--ok-ink) / ✕ 불인정 · 까닭 (--danger-ink).
// - 종류별: 끝말잇기(다음 글자·최근 말·목숨·입력), 초성 퀴즈(초성·뜻풀이·맞힌 사람), AI 퀴즈(문제·보기·공개·점수), 스무고개(남은 질문·질문 기록·질문/정답 말하기).
// 규칙 판정은 서버·심판이 해요. 화면은 받은 공개 상태를 그리고 수를 보낼 뿐이에요(문제·정답은 공개된 뒤에만 상태에 있어요).
// 두 앱의 단추·얼굴 부품이 달라 단추 모양(mode)과 얼굴(face)을 받아 써요.
import React, { useId, useState } from 'react';
import { Icon } from '../lib/icons.jsx';
import { cancelLine, peekGame, putGame, putPrivate, quizPicks, runGameAction, setupLead } from '../lib/games.js';
import { PlatformIcon } from './AgentIcon.jsx';
import { TWENTY_ANSWER_NAMES, aiName, botAliasOf, canHumanJudge, letterText, makingText, pausedRefereeChoices, pauseText, refereeChoices, scoreRows, verdictLine, voteView, wordProblem } from '../lib/wordGames.js';
import { useT } from '../lib/i18n.jsx';
import { SlideGroup } from '../ui/slide.jsx';
import './wordGames.css';
import './gameSetup.css';
import { WorkSpin } from '../ui.jsx';

const BTN = {
  mac: { base: 'btn sm', primary: 'btn sm primary', text: 'btn text sm' },
  phone: { base: 'btn sm', primary: 'btn sm primary', text: 'btn sm text' },
};
// 사람이 누른 단추의 처리 중은 C 스피너(강조색 호), AI 심판이 판정하는 중인 줄은 일하는 중 O 고리(loading.css F)예요.
const Spin = () => <i className="spin sm accent" aria-hidden="true" />;
const Work = () => <WorkSpin />;

/** 말놀이 카드 몸. api(method, path, body): 방 서버 호출. toast(글, 종류). members: 방 구성원 줄(심판 바꾸기). Ask: 되돌릴 수 없는 일을 한 번 묻는 창({ title, note, confirm, onConfirm, onClose }, 두 앱의 확인 부품). */
// dm: 게임이 있는 방의 종류(room.dm, 멈춘 까닭의 "채널에서"/"대화에서")
export function WordBody({ game, meta, nameOf, face, meId, live, now, api, toast, members = [], dm = null, mode = 'mac', canPost = true, haptic = () => {}, Ask = null }) {
  const { t } = useT();
  const [busy, setBusy] = useState('');
  const b = BTN[mode] || BTN.mac;
  const botOf = (id) => botAliasOf(members, id); // 카드의 심판 줄과 같은 이름(별칭)
  const joined = (game.players || []).some((p) => p.userId === meId);
  const played = joined || (game.startPlayers || []).includes(meId);
  async function send(action, label = action.path) {
    if (busy || !live || !canPost) return null;
    haptic('tap');
    setBusy(label);
    const started = Date.now();
    try {
      const out = await runGameAction(api, game, action);
      if (out.stale) toast?.(out.message, 'note');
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
  const making = !game.consentRequired ? makingText(game, nameOf, botOf) : '';
  const ended = game.status === 'ended';
  return (
    <div className={`word-body ${mode}`}>
      {meta?.topic ? <p className="word-topic"><span>{game.type === 'twenty' ? t('games.wordUi.category') : t('games.wordUi.topic')}</span>{meta.topic}</p> : null}
      {game.status === 'open' ? <p className="word-note">{setupLead(game.type)}</p> : null}
      {/* 저절로 취소된 판(멈춘 채 30분)은 그 까닭을 보여요 */}
      {game.status === 'cancelled' && cancelLine(game) ? <p className="word-note">{cancelLine(game)}</p> : null}
      {game.status === 'paused' ? <PausedPanel {...common} members={members} dm={dm} call={call} botOf={botOf} Ask={Ask} /> : null}
      {/* 끝나면 결과(카드 머리 아래, lib/games.js headResult)와 순위가 먼저, 지난 문제는 그 아래(DP-94). 이어진 낱말 모두는 [기록 보기]에 있어요. */}
      {ended && game.type !== 'twenty' ? <Scores game={game} nameOf={nameOf} face={face} meId={meId} /> : null}
      {game.startedAt && game.status !== 'cancelled' ? <>
        {game.type === 'wordchain' ? <Wordchain {...common} /> : null}
        {game.type === 'choseong' ? <Choseong {...common} /> : null}
        {game.type === 'quiz' ? <Quiz {...common} botOf={botOf} /> : null}
        {game.type === 'twenty' ? <Twenty {...common} /> : null}
      </> : null}
      {game.state?.vote && game.status === 'running' ? <VotePanel {...common} /> : null}
      {/* 출제 중일 때만 한 줄(판정 중인 말은 종류별 몸에 이미 보여요). 도는 표시는 카드 머리의 알약에 있어 여기는 글만(PA3c-21) */}
      {making ? <p className="word-judging" role="status">{making}</p> : null}
    </div>
  );
}

/** 멈춤 칸: 안내 한 줄 + [여기서 끝내기](글자) [심판 바꾸기](보통) [사람끼리 판정](주). 참가자·만든 사람만 단추를 봐요. */
function PausedPanel({ game, nameOf, meId, live, busy, b, played, members, dm = null, call, botOf, Ask }) {
  const { t } = useT();
  const [picking, setPicking] = useState(false);
  const [ending, setEnding] = useState(false); // [여기서 끝내기]는 모두의 판을 끝내 되돌릴 수 없어 한 번 물어요(PA3c-23)
  const end = () => call('end', {}, 'end');
  const can = live && (played || game.createdBy === meId);
  const human = canHumanJudge(game); // 사람이 판정할 것이 없는 멈춤(출제·정답을 심판만 아는 일)이면 그 단추를 두지 않고 [심판 바꾸기]가 주 단추예요(D-24)
  // 숨김 출제 게임은 참가 중인 사람의 AI 를 고를 수 없어요(흐림 + 까닭, 서버도 막음)
  const choices = pausedRefereeChoices(game, members, meId);
  return (
    <div className="word-paused" role="alert">
      {/* 동의를 기다리는 동안은 카드 위의 "동의를 기다리고 있어요" 한 줄이 까닭이에요(같은 말을 두 번 하지 않음, MA4a-01) */}
      {!game.consentRequired && <p className="word-paused-line"><Icon.Pause size={14} />{pauseText(game, nameOf, dm, botOf)}</p>}
      {can ? <div className="word-paused-acts">
        <button type="button" className={b.text} disabled={!!busy} onClick={() => (Ask ? setEnding(true) : end())}>{busy === 'end' ? <Spin /> : null}{t('games.wordUi.end')}</button>
        <span className="grow" />
        <button type="button" className={human ? b.base : b.primary} disabled={!!busy} aria-expanded={picking} onClick={() => setPicking((v) => !v)}>{t('games.wordUi.changeReferee')}</button>
        {human ? <button type="button" className={b.primary} disabled={!!busy} onClick={() => call('human', {}, 'human')}>{busy === 'human' ? <Spin /> : null}{t('games.wordUi.humanJudge')}</button> : null}
      </div> : <p className="word-note">{t('games.wordUi.waitingPick')}</p>}
      {can && picking ? <>
        <BotRows empty={t('games.wordUi.noSwitch')} choices={choices} label={t('games.wordUi.newReferee')} disabled={!!busy} busyId={String(busy).startsWith('ref') ? Number(String(busy).slice(3)) : null}
          onPick={async (id) => { if (await call('referee', { userId: id }, `ref${id}`)) setPicking(false); }} />
      </> : null}
      {ending && Ask ? <Ask title={t('games.wordUi.endAsk')} note={t('games.wordUi.endAskNote')} confirm={t('games.wordUi.endConfirm')} onClose={() => setEnding(false)}
        onConfirm={async () => { await end(); setEnding(false); }} /> : null}
    </div>
  );
}

/** 사람끼리 판정: 항목마다 [인정]·[불인정](답을 낸 사람은 못 해요), 던진 표 수 */
function VotePanel({ game, nameOf, meId, live, busy, send, b }) {
  const { t } = useT();
  const v = voteView(game, meId);
  if (!v) return null;
  return (
    <div className="word-vote" role="group" aria-label={t('games.wordUi.voteGroup')}>
      <p className="word-vote-head">{t('games.wordUi.voteHead', { q: v.q })}</p>
      {v.items.map((it) => (
        <div key={it.key} className="word-vote-item">
          <span className="word-vote-text"><b>‘{it.text || t('games.wordUi.emptyAnswer')}’</b> <small>{t('games.wordUi.voteWho', { name: nameOf(it.userId), answer: it.answer || '' })}</small></span>
          <span className="word-vote-count">{t('games.wordUi.voteCount', { yes: it.yes, no: it.no })}</span>
          {it.can && live ? <span className="word-vote-acts">
            <button type="button" className={`${b.base}${it.mine === true ? ' on' : ''}`} aria-pressed={it.mine === true} disabled={!!busy} onClick={() => send({ path: 'move', body: { kind: 'vote', data: { key: it.key, ok: true } } }, `y${it.key}`)}>
              {busy === `y${it.key}` ? <Spin /> : null}{t('games.wordUi.accept')}</button>
            <button type="button" className={`${b.base}${it.mine === false ? ' on' : ''}`} aria-pressed={it.mine === false} disabled={!!busy} onClick={() => send({ path: 'move', body: { kind: 'vote', data: { key: it.key, ok: false } } }, `n${it.key}`)}>
              {busy === `n${it.key}` ? <Spin /> : null}{t('games.wordUi.reject')}</button>
          </span> : null}
        </div>
      ))}
    </div>
  );
}

/** 한 줄 입력 + [보내기]. check: 보내기 전에 화면에서 거르는 규칙(서버와 같은 규칙) */
export function Entry({ placeholder, label, onSend, busy, b, check = null, maxLength = 40, autoFocus = false }) {
  const { t } = useT();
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
      <button type="submit" className={b.primary} disabled={!text.trim() || !!busy}>{sending ? <Spin /> : null}{t('games.wordUi.send')}</button>
      {error ? <p className="word-error" role="alert">{error}</p> : null}
    </form>
  );
}

// ── 끝말잇기

function Wordchain({ game, nameOf, face, meId, live, busy, send, b }) {
  const { t } = useT();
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
          <span className="word-next-letter" aria-label={t('games.wordUi.nextLetter', { letter: letterText(st.letter) })}>{st.letter}</span>
          <span className="word-next-text">
            <b>{chain.length ? t('games.wordUi.startsWith', { letter: letterText(st.letter) }) : t('games.wordUi.firstLetter', { letter: letterText(st.letter) })}</b>
            {game.phase === 'turn' && st.turn && st.turn !== meId ? <small>{t('games.wordUi.turnOf', { name: nameOf(st.turn) })}</small> : game.phase === 'vote' ? <small>{t('games.wordUi.peopleJudging')}</small> : null}
          </span>
        </div>
      ) : null}
      {(recent.length || pending) && game.status !== 'ended' ? (
        <ol className="word-chain" aria-label={t('games.wordUi.chainAria')}>
          {chain.length > recent.length ? <li className="more">{t('games.wordUi.more', { n: chain.length - recent.length })}</li> : null}
          {recent.map((c, i) => <li key={`${c.w}-${i}`}><b>{c.w}</b><small>{nameOf(c.by)}</small></li>)}
          {pending ? <li className="pending"><b>{pending.word}</b><small>{game.consentRequired || game.status === 'paused' ? t('games.wordUi.waitJudge') : <><Work />{t('games.wordUi.judgingNow')}</>}</small></li> : null}
        </ol>
      ) : null}
      {/* 끝난 판에도 진 까닭(불인정된 낱말·시간 초과)은 남겨요(PA3c-25) */}
      {last && (game.status !== 'ended' || (!last.ok && !game.result?.stopped)) ? (
        <p className={`word-verdict ${last.ok ? 'ok' : 'bad'}`}>{last.ok ? <Icon.Check size={14} /> : <Icon.Close size={14} />}{last.word ? <b>‘{last.word}’</b> : null}{last.text}</p>
      ) : null}
      {order.length && game.status !== 'ended' ? (
        <ul className="word-lives" aria-label={t('games.wordUi.lives')}>
          {order.map((id) => {
            const out = !(st.alive || []).includes(id);
            return <li key={id} className={`${st.turn === id && game.phase === 'turn' ? 'on' : ''}${out ? ' out' : ''}`}>{face(id)}<span>{nameOf(id)}</span><small>{out ? t('games.wordUi.out') : `♥${st.lives?.[id] ?? 0}`}</small></li>;
          })}
        </ul>
      ) : null}
      {myTurn && live ? <Entry key={`${game.turnSeq}`} autoFocus placeholder={t('games.wordUi.wordPlaceholder', { letter: letterText(st.letter) })} label={t('games.wordUi.wordLabel')} b={b} busy={busy}
        check={(v) => wordProblem(st, v)} maxLength={15}
        onSend={async (word) => { const out = await send({ path: 'move', body: { kind: 'word', data: { word } } }, 'entry'); return out; }} /> : null}
    </>
  );
}

// ── 초성 퀴즈

function Choseong({ game, nameOf, live, busy, send, b, joined }) {
  const { t } = useT();
  const st = game.state || {};
  const solved = st.solved || [];
  const reveal = String(game.phase).startsWith('reveal-') ? solved[solved.length - 1] : null;
  const asking = game.status === 'running' && String(game.phase).startsWith('round-');
  return (
    <>
      {game.phase === 'prepare' ? null : game.status !== 'ended' ? (
        <div className="word-cho">
          <span className="word-cho-letters" aria-label={t('games.wordUi.initials', { cho: [...(st.cho || '')].join(' ') })}>{reveal ? reveal.word : st.cho}</span>
          {reveal ? <span className={`word-cho-who ${reveal.by ? 'ok' : ''}`}>{reveal.by ? <><Icon.Check size={14} />{t('games.wordUi.plusPoints', { name: nameOf(reveal.by), points: reveal.points })}</> : t('games.wordUi.nobody')}</span> : null}
        </div>
      ) : null}
      {asking ? <p className="word-hint">{st.hint ? <><b>{t('games.wordUi.hint')}</b>{st.hint}</> : t('games.wordUi.hintLater')}</p> : null}
      {asking && joined && live ? <Entry key={game.turnSeq} placeholder={t('games.wordUi.answer')} label={t('games.wordUi.answer')} b={b} busy={busy} maxLength={30}
        onSend={async (text) => {
          const before = game.phase;
          const out = await send({ path: 'move', body: { kind: 'answer', data: { text } } }, 'entry');
          return out?.ok && peekGame(game.id)?.phase === before ? { ok: true, note: t('games.wordUi.notThat', { text }) } : out;
        }} /> : null}
      {solved.length && (game.status === 'ended' || solved.length > 1) ? (
        <ol className="word-chain" aria-label={t('games.wordUi.pastQuestions')}>
          {solved.slice(game.status === 'ended' ? 0 : -3).map((s) => <li key={s.n}><b>{s.word}</b><small>{s.by ? `${nameOf(s.by)} +${s.points}` : t('games.wordUi.missed')}</small></li>)}
        </ol>
      ) : null}
    </>
  );
}

// ── AI 퀴즈

function Quiz({ game, nameOf, meId, live, busy, send, b, joined, botOf }) {
  const { t } = useT();
  const st = game.state || {};
  const asking = game.status === 'running' && String(game.phase).startsWith('q-') && st.current;
  // 정답 공개 중이거나 끝난 판: 마지막 문제를 한 번만(공개 중에 끝내면 둘 다 맞아 두 번 나왔어요, MA3c-07)
  const shown = game.status === 'ended' || String(game.phase).startsWith('a-') ? st.past?.[st.past.length - 1] : null;
  const mineDone = (st.answered || []).includes(meId);
  // 고른 보기는 문제마다 따로 둬요: 새 문제의 첫 장면에 지난 답이 비치지 않고, 카드를 벗어났다 와도 남아요
  const pickKey = `${game.id}:${st.n}`;
  const [, redraw] = useState(0);
  const picked = quizPicks.get(pickKey) ?? null;
  const setPicked = (i) => { if (i == null) quizPicks.delete(pickKey); else quizPicks.set(pickKey, i); redraw((n) => n + 1); };
  return (
    <>
      {asking ? (
        <div className="word-quiz">
          <p className="word-quiz-q"><span>{st.n}/{st.count}</span>{st.current.q}</p>
          {st.current.choices ? (
            <div className="word-choices" role="radiogroup" aria-label={t('games.wordUi.choices')}>
              {st.current.choices.map((c, i) => (
                <button key={i} type="button" role="radio" aria-checked={picked === i} className={`word-choice${picked === i ? ' on' : ''}`} disabled={!joined || mineDone || !live || !!busy}
                  onClick={async () => { setPicked(i); const out = await send({ path: 'move', body: { kind: 'answer', data: { choice: i } } }, `c${i}`); if (!out || out.stale) setPicked(null); }}>
                  <span className="word-choice-n">{i + 1}</span><span>{c}</span>{busy === `c${i}` ? <Spin /> : null}
                </button>
              ))}
            </div>
          ) : joined && !mineDone && live ? <Entry key={st.n} placeholder={t('games.wordUi.shortAnswer')} label={t('games.wordUi.shortAnswer')} b={b} busy={busy} onSend={(text) => send({ path: 'move', body: { kind: 'answer', data: { text } } }, 'entry')} /> : null}
          <p className="word-note">{t(mineDone ? 'games.wordUi.answeredMine' : 'games.wordUi.answeredCount', { a: (st.answered || []).length, b: (game.players || []).length })}</p>
        </div>
      ) : null}
      {!game.consentRequired && String(game.phase).startsWith('judging-') ? <p className="word-judging" role="status"><Work />{t('games.word.judging.grading', { name: game.referee ? nameOf(game.referee.userId) : '', bot: botOf(game.referee?.userId) })}</p> : null}
      {shown ? <QuizReveal item={shown} format={st.format} meId={meId} nameOf={nameOf} /> : null}
    </>
  );
}
function QuizReveal({ item, format, meId, nameOf }) {
  const { t } = useT();
  const answer = format === 'choice' ? item.choices?.[item.answer] : item.answer;
  const mine = item.results?.[meId];
  const right = Object.entries(item.results || {}).filter(([, r]) => r.ok).sort((a, b) => b[1].pts - a[1].pts);
  return (
    <div className="word-reveal">
      <p className="word-quiz-q"><span>{item.n}</span>{item.q}</p>
      <p className="word-verdict ok"><Icon.Check size={14} />{t('games.wordUi.answer')} <b>{format === 'choice' ? `${item.answer + 1}. ${answer}` : answer}</b></p>
      {item.explain ? <p className="word-note">{item.explain}</p> : null}
      {mine ? <p className={`word-verdict ${mine.ok ? 'ok' : 'bad'}`}>{mine.ok ? <Icon.Check size={14} /> : <Icon.Close size={14} />}{t('games.wordUi.quizMine', { byChoice: format === 'choice', n: (mine.choice ?? -1) + 1, text: mine.text, ok: mine.ok, pts: mine.pts })}</p> : null}
      {right.length ? <p className="word-note">{t('games.wordUi.rightOnes', { names: right.map(([id]) => nameOf(Number(id))) })}</p> : null}
    </div>
  );
}

// ── 스무고개

function Twenty({ game, nameOf, meId, live, busy, send, b }) {
  const { t } = useT();
  const st = game.state || {};
  const [kind, setKind] = useState('ask');
  const myTurn = game.status === 'running' && game.phase === 'ask' && st.turn === meId;
  const log = st.log || [];
  const pending = game.status !== 'ended' && st.job && st.job.task !== 'make_twenty' ? st.job : null;
  return (
    <>
      {game.phase !== 'prepare' ? (
        <p className="word-twenty-left"><b>{t('games.wordUi.questionsLeft', { n: st.left })}</b>{game.status === 'running' && game.phase === 'ask' && st.turn !== meId ? <small>{t('games.wordUi.turnOf', { name: nameOf(st.turn) })}</small> : null}</p>
      ) : null}
      {log.length || pending ? (
        <ol className="word-log" aria-label={t('games.wordUi.logAria')}>
          {log.slice(-5).map((l, i) => (
            <li key={i} className={l.answer}>{l.kind === 'guess' ? <span className="q">{t('games.wordUi.guessQ')}</span> : null}<span className="t">{l.text}<small>{nameOf(l.by)}</small></span><b>{TWENTY_ANSWER_NAMES[l.answer] || ''}</b></li>
          ))}
          {pending ? <li className="pending">{pending.task === 'judge_guess' ? <span className="q">{t('games.wordUi.guessQ')}</span> : null}<span className="t">{pending.text}<small>{nameOf(pending.userId)}</small></span><b>{game.consentRequired || game.status === 'paused' ? t('games.wordUi.waitAnswer') : <><Work />{t('games.wordUi.answering')}</>}</b></li> : null}
        </ol>
      ) : null}
      {game.phase === 'vote' && st.answer ? <p className="word-note">{t('games.wordUi.voteNote', { answer: st.answer })}</p> : null}
      {myTurn && live ? <>
        <SlideGroup className="word-seg" role="radiogroup" aria-label={t('games.wordUi.actionGroup')}>
          <button type="button" role="radio" aria-checked={kind === 'ask'} className={kind === 'ask' ? 'on' : ''} onClick={() => setKind('ask')}>{t('games.wordUi.ask')}</button>
          <button type="button" role="radio" aria-checked={kind === 'guess'} className={kind === 'guess' ? 'on' : ''} onClick={() => setKind('guess')}>{t('games.wordUi.guess')}</button>
        </SlideGroup>
        <Entry key={`${game.turnSeq}-${kind}`} autoFocus placeholder={kind === 'ask' ? t('games.wordUi.askPlaceholder') : t('games.wordUi.answer')} label={kind === 'ask' ? t('games.wordUi.ask') : t('games.wordUi.answer')} b={b} busy={busy} maxLength={80}
          onSend={(text) => send({ path: 'move', body: { kind, data: { text } } }, 'entry')} />
      </> : null}
    </>
  );
}

/** 끝난 판의 점수 줄(높은 순) */
function Scores({ game, nameOf, face, meId }) {
  const { t } = useT();
  const rows = scoreRows(game);
  const winners = new Set(game.result?.winners || []);
  if (!rows.length || game.result?.stopped && !rows.some((r) => r.score)) return null;
  return (
    <ul className="game-rows" aria-label={t('games.wordUi.scores')}>
      {rows.map((r) => (
        <li key={r.userId} className={`game-row${winners.has(r.userId) ? ' win' : ''}`}>
          {face(r.userId)}<span className="game-row-name">{nameOf(r.userId)}{r.userId === meId ? <small>{t('games.you')}</small> : null}</span>
          <span className="game-row-val"><b>{r.score}</b>{game.type === 'wordchain' ? t('games.wordUi.unitWords', { n: r.score }) : t('games.wordUi.unitPoints', { n: r.score })}</span>
        </li>
      ))}
    </ul>
  );
}

// 봇 이름 한 줄: 내 봇 · 별칭이 있으면 별칭(카드 심판 줄과 같은 이름, 누구 봇인지는 작게) · 없으면 "○○님의 봇"(PA3c-25)
function BotName({ c }) {
  const { t } = useT();
  return (
    <>
      <b>{c.mine ? t('games.wordUi.myBot') : c.alias || t('games.wordUi.botOf', { name: c.name })}</b>
      {c.alias ? <small>{c.mine ? c.alias : t('games.wordUi.botOf', { name: c.name })}</small> : null}
      {c.ai ? <small className="plat-inline"><PlatformIcon id={c.ai} label={aiName(c.ai)} size={12} />{aiName(c.ai)}</small> : null}
    </>
  );
}

/**
 * 봇 고르기 줄(심판·진행자·심판 바꾸기 공용): 묶음 하나에 줄만 두고 고른 줄은 오른쪽 체크로 보여요. 고를 수 없는 봇은 한 줄로 접어요(누르면 이름과 짧은 까닭, DM-72).
 * none: { label, note } 를 주면 봇 말고 고를 것(심판 없이)의 줄을 더해요(값 'none'). busyId: 처리 중인 봇(그 줄에 스피너). empty: 고를 봇이 없을 때의 말.
 */
export function BotRows({ choices, label, value = null, onPick, disabled = false, busyId = null, none = null, empty = '' }) {
  const { t } = useT();
  const id = useId();
  const [open, setOpen] = useState(false);
  const can = choices.filter((c) => c.ok);
  const off = choices.filter((c) => !c.ok);
  const row = (key, body) => (
    <button key={key} type="button" role="radio" aria-checked={value === key} className={`gs-bot${value === key ? ' on' : ''}`} disabled={disabled} onClick={() => onPick(key)}>
      <span>{body}</span><span className="gs-bot-mark">{busyId === key ? <Spin /> : value === key ? <Icon.Check size={16} /> : null}</span>
    </button>
  );
  return (
    <div className="gs-bots">
      {can.length || none ? (
        <div role="radiogroup" aria-label={label}>
          {can.map((c) => row(c.id, <BotName c={c} />))}
          {none ? row('none', <><b>{none.label}</b>{none.note ? <small>{none.note}</small> : null}</>) : null}
        </div>
      ) : <p className="gs-bot-none" role="status">{empty || t('games.wordUi.noBots')}</p>}
      {off.length ? <>
        <button type="button" className="gs-rest" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen((v) => !v)}><span>{t('games.wordUi.offBots', { n: off.length })}</span><Icon.Chevron open={open} size={14} /></button>
        {open ? <ul id={id} className="gs-rest-list">{off.map((c) => <li key={c.id}><span><BotName c={c} /></span><small className="why">{c.short || c.reason}</small></li>)}</ul> : null}
      </> : null}
    </div>
  );
}

/** 심판 고르기 칸(설정 창·시트): 내 봇 · 고를 수 있는 사람의 봇. 고를 봇이 없으면 어디서 켜는지 알려요(올리기 단추는 부르는 쪽이 꺼요, MA3c-03). */
export function RefereePicker({ members, meId, value, onChange, disabled = false }) {
  const { t } = useT();
  return <BotRows choices={refereeChoices(members, meId)} label={t('games.wordUi.refereeBot')} value={value} onPick={onChange} disabled={disabled} />;
}
