// 폰 에이전트 대화 화면(AiParts.jsx AiChat)에 Mac AiChat 과 같게 더한 것(설계 agent-parity WP9):
//   RewindConfirm   [여기서부터 다시]의 확인(멈추는 일 한 줄·고친 파일도 되돌리기·충돌이면 기록만 되감기)
//   GoalLine        Codex 목표 줄([이어 하기]·[수정]·[지우기]) · SuggestChip: Claude 의 다음 요청 제안 칩
//   useChatFind     대화 안 찾기(찾는 줄·강조·이전·다음) · FindBar: 머리 아래 찾기 줄
//   SentQuotes      내 말에 붙인 고른 글(글쓴이·시각·글) · ContextNote: 채널 정보를 함께 보냄
//   ShellAttach     명령 결과가 다음 요청에 붙는지와 [다음 요청에서 빼기]
//   ShareSheet      홈 대화 답의 [공유](채널·다이렉트 메시지에 메시지나 질문으로, Mac SoloShareDialog 와 같은 길)
//   useAskUndo      저절로 허락한 승인의 [되돌리기] 상태(info.askUndo 인 Mac)
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { tTable } from '@app/lib/tTable.js';
import { useReread } from '@app/lib/useReread.js';
import { findCount, findRanges, stepIndex } from '@app/lib/chatFind.js';
import { MSG_LIMIT, whenText } from '@app/lib/format.js';
import { loadShareMembers, sendReviewedQuestion, sendReviewedReply, shareDestinations } from '@app/lib/soloShare.js';
import { quoteWho } from '@core/quotes.mjs';
import { activityPlainText } from '@core/activityRequest.mjs';
import { roomKind, roomWord } from '@core/roomTerms.mjs';
import { AutoTextarea, Busy, ConfirmSheet, ErrorLine, FailRow, Icon, IconButton, LoadingLine, Sheet, Switch, errorText, haptic } from './parts.jsx';
import { SearchField } from './tabParts.jsx';
import './aiChatMore.css';

// ---------- 여기서부터 다시

/**
 * 되감기 확인 판(Mac AiChat 의 ConfirmModal 과 같은 글). ask: { e, files, legacy, stops:{ jobs, repeats }, conflict } 또는 null.
 * onRun(files): 되감기(실패하면 던짐 — 충돌이면 부르는 쪽이 ask 를 conflict 로 바꿔요)
 */
export function RewindConfirm({ ask, onRun, onClose }) {
  const { t } = useT();
  const [files, setFiles] = useState(true);
  useEffect(() => { if (ask) setFiles(true); }, [ask?.e?.id, ask?.conflict]); // eslint-disable-line react-hooks/exhaustive-deps
  const last = useRef(ask);
  if (ask) last.current = ask;
  const a = ask || last.current; // 닫히는 동안에도 같은 글
  const jobs = a?.stops?.jobs || 0, repeats = a?.stops?.repeats || 0;
  const stops = jobs || repeats ? t('ai.chat.rewindStops', { work: 0, jobs, repeats }) : '';
  const title = !a ? '' : a.conflict ? t('ai.chat.rewindKeep', { conflict: a.conflict }) : [t('ai.chat.rewindAsk'), stops].filter(Boolean).join('\n');
  return (
    <ConfirmSheet open={!!ask} onClose={onClose} title={title} danger={false} confirm={a?.conflict ? t('ai.chat.rewindOnly') : t('ai.chat.rewindHere')}
      onConfirm={() => onRun(!a.conflict && a.files > 0 && files)}>
      {a && !a.conflict && a.files > 0 ? (
        <label className="ai-check"><input type="checkbox" checked={files} onChange={(e) => { haptic('select'); setFiles(e.target.checked); }} /><span>{t(a.legacy ? 'ai.chat.rewindFilesLegacy' : 'ai.chat.rewindFiles', { n: a.files })}</span></label>
      ) : null}
    </ConfirmSheet>
  );
}

// ---------- 목표 줄 · 다음 요청 제안

const GOAL_STATE = tTable('ai.chat.goalState', ['active', 'paused', 'blocked', 'usageLimited', 'budgetLimited', 'complete']);
const GOAL_RESTS = new Set(['paused', 'blocked', 'usageLimited']); // 스스로 이어 가지 않는 목표: [이어 하기]를 둬요(Mac 과 같음)

/** Codex 목표 줄(대화 위 한 줄). onResume: 같은 목표를 "/goal 목표"로 다시 보냄 · onEdit: 입력칸에 "/goal 목표" · onClear: 지우기 */
export function GoalLine({ goal, ready, working, onResume, onEdit, onClear }) {
  const { t } = useT();
  if (!goal?.objective) return null;
  return (
    <div className="ai-goal" role="status">
      <Icon.Pin size={13} /><span className="ai-goal-label">{t('ai.chat.goal')}</span>
      <span className="ai-goal-text">{goal.objective}</span>
      {GOAL_STATE[goal.status] ? <span className="ai-goal-state">{GOAL_STATE[goal.status]}</span> : null}
      <span className="ai-goal-acts">
        {GOAL_RESTS.has(goal.status) ? <Busy className="link-btn" disabled={!ready || working} onClick={onResume}>{t('ai.chat.goalResume')}</Busy> : null}
        <button type="button" className="link-btn" disabled={!ready} onClick={() => { haptic('tap'); onEdit(); }}>{t('common.edit')}</button>
        <Busy className="link-btn" disabled={!ready || working} onClick={onClear}>{t('ai.chat.clear')}</Busy>
      </span>
    </div>
  );
}

/** 빈 입력칸 위의 다음 요청 제안(Claude prompt_suggestion): 누르면 입력칸에 채워요(보내지는 않음, Mac 의 Tab 과 같음) */
export function SuggestChip({ text, onPick }) {
  const { t } = useT();
  if (!text) return null;
  return (
    <button type="button" className="ai-sugg" onClick={() => { haptic('tap'); onPick(text); }}>
      <span className="ai-sugg-l"><Icon.Sparkle size={12} />{t('ai.chat.sugg')}</span>
      <span className="ai-sugg-text">{text}</span>
    </button>
  );
}

// ---------- 대화 안 찾기

const FIND_ALL = 'ai-find';
const FIND_NOW = 'ai-find-now';
const setMarks = (name, ranges) => { try { if (typeof Highlight === 'function') CSS.highlights?.set(name, new Highlight(...ranges)); } catch { /* 강조를 모르는 화면은 옮기기만 */ } };
const dropMarks = () => { try { CSS.highlights?.delete(FIND_ALL); CSS.highlights?.delete(FIND_NOW); } catch { /* 없음 */ } };

/**
 * 대화 안 찾기(Mac AiChat 의 찾기 줄과 같은 규칙): 기록 칸(scroller)의 보이는 글에서 찾고, 찾은 자리를 강조하고, 이전·다음으로 옮겨요.
 * watch: 바뀌면 다시 찾을 것(기록·진행) · onMove: 찾은 자리로 옮기며 맨 아래 따라가기를 멈출 때
 */
export function useChatFind(scroller, watch, onMove) {
  const [find, setFind] = useState(null); // { query, cur, fresh }
  const [total, setTotal] = useState(0);
  const ranges = useRef([]);
  const move = useRef(onMove);
  move.current = onMove;
  const show = useCallback((i) => {
    const r = ranges.current[i];
    setMarks(FIND_NOW, r ? [r] : []);
    const el = r?.startContainer?.parentElement;
    if (!el) return;
    move.current?.();
    el.scrollIntoView({ block: 'center' });
  }, []);
  const query = find?.query || '';
  useEffect(() => {
    if (!find) return undefined;
    const raf = requestAnimationFrame(() => {
      const found = findRanges(scroller.current, query, { skip: (el) => el.classList.contains('day') || el.classList.contains('sr-only') }); // 날짜 줄과 화면 읽기용 글은 대화 글이 아님
      ranges.current = found;
      setTotal(found.length);
      setMarks(FIND_ALL, found);
      setFind((cur) => {
        if (!cur) return cur;
        const at = !found.length ? -1 : cur.cur < 0 || cur.cur >= found.length ? found.length - 1 : cur.cur; // 처음에는 맨 아래(새 것)부터
        if (at !== cur.cur || cur.fresh) requestAnimationFrame(() => show(at));
        else setMarks(FIND_NOW, found[at] ? [found[at]] : []);
        return at === cur.cur && !cur.fresh ? cur : { ...cur, cur: at, fresh: false };
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [query, !!find, ...watch]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => dropMarks(), []);
  const open = useCallback(() => setFind((cur) => cur || { query: '', cur: -1 }), []);
  const close = useCallback(() => { setFind(null); setTotal(0); ranges.current = []; dropMarks(); }, []);
  const step = useCallback((dir) => { haptic('select'); setFind((cur) => { if (!cur) return cur; const next = stepIndex(cur.cur, ranges.current.length, dir); requestAnimationFrame(() => show(next)); return { ...cur, cur: next }; }); }, [show]);
  const type = useCallback((q) => setFind({ query: q, cur: -1, fresh: true }), []);
  return { find, total, open, close, step, type };
}

/** 머리 아래의 찾기 줄: 찾을 말 · 몇 번째/모두 · 이전 · 다음 · 닫기 */
export function FindBar({ f }) {
  const { t } = useT();
  if (!f.find) return null;
  return (
    <div className="ai-find-bar" role="search">
      <SearchField value={f.find.query} onChange={f.type} label={t('ai.chat.find')} placeholder={t('ai.chat.find')} autoFocus />
      <span className="ai-find-count" aria-live="polite">{f.find.query.trim() ? findCount(f.find.cur, f.total) : ''}</span>
      <IconButton icon="ChevronUp" size={18} label={t('ai.chat.findPrev')} disabled={!f.total} onClick={() => f.step(-1)} />
      <IconButton icon="Down" size={18} label={t('ai.chat.findNext')} disabled={!f.total} onClick={() => f.step(1)} />
      <IconButton icon="Close" size={18} label={t('ai.chat.findClose')} onClick={f.close} />
    </div>
  );
}

// ---------- 내 말·답 줄에 더한 것

/** 내 말에 붙인 고른 글(Mac QuoteFold 와 같은 내용): 접힌 "선택한 메시지 N개", 누르면 글쓴이·시각·글. 고른 글의 내용을 모르는 옛 Mac 은 칩만 */
export function SentQuotes({ e, more = null }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const list = Array.isArray(e.quoted) ? e.quoted : [];
  const label = t('misc.quote.selected', { n: e.quotes });
  if (!list.length) return <span className="ai-files"><span className="ai-file"><Icon.Reply size={12} />{label}</span></span>;
  return (
    <div className={`ai-quotes${open ? ' open' : ''}`}>
      <button type="button" className="ai-quotes-head" aria-expanded={open} onClick={() => { haptic('select'); setOpen((v) => !v); }}>
        <Icon.Reply size={12} /><span>{label}</span><Icon.Chevron open={open} size={12} />
      </button>
      {open ? (
        <ol className="ai-quotes-list">
          {list.map((q, i) => (
            <li key={q.id ?? i}>
              <p className="ai-quotes-who"><b>{quoteWho(q, t)}</b>{q.at ? <span>{whenText(q.at)}</span> : null}</p>
              <p className="ai-quotes-text selectable">{activityPlainText(q.text, t)}</p>
            </li>
          ))}
          {e.quotedCut ? <li className="ai-quotes-cut">{more}</li> : null}
        </ol>
      ) : null}
    </div>
  );
}

const CONTEXT_FIELDS = tTable('ai.chat.contextField', ['artifacts', 'stage', 'members', 'links', 'decisions', 'tasks', 'guide', 'handover']);
/** 채널 정보를 함께 보냄(Mac ChannelContext 와 같은 글): 접힌 한 줄, 누르면 보낸 항목. dm: 다이렉트 메시지면 "다이렉트 메시지 정보" */
export function ContextNote({ info, dm = null }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  if (!info) return null;
  const word = roomWord(dm, '', t);
  const kind = roomKind(dm);
  const fields = (info.fields || []).map((key) => (key === 'room' ? t('ai.chat.contextRoom', { word, kind }) : CONTEXT_FIELDS[key])).filter(Boolean);
  const line = [...(info.mode === 'reuse' ? [] : fields), info.notices > 0 && t('ai.chat.contextNotices', { n: info.notices })].filter(Boolean).join(' · ');
  return (
    <div className="ai-context">
      <button type="button" className="ai-context-head" aria-expanded={open} onClick={() => { haptic('select'); setOpen((v) => !v); }}>
        <Icon.Chevron open={open} size={12} /><span>{t('ai.chat.contextSent', { word, kind })}</span>
      </button>
      {open ? <>
        {info.mode === 'reuse' ? <p className="ai-context-line">{t('ai.chat.contextReuse')}</p> : null}
        {line ? <p className="ai-context-line">{line}</p> : null}
      </> : null}
    </div>
  );
}

const SHELL_ATTACH = tTable('ai.chat.shellAttach', ['next', 'sending', 'sent', 'thread', 'retry', 'omitted', 'unknown']);
/** 명령 결과가 다음 요청에 붙는지(Mac 셸 줄의 한 줄)와, 붙을 것이면 [다음 요청에서 빼기] */
export function ShellAttach({ e, onOmit }) {
  const { t } = useT();
  const note = SHELL_ATTACH[e.attach];
  if (!note) return null;
  return (
    <span className="ai-shell-attach">
      <span>{note}</span>
      {onOmit && (e.attach === 'next' || e.attach === 'retry') ? <Busy className="link-btn" onClick={() => onOmit(e.id)}>{t('ai.chat.shellOmit')}</Busy> : null}
    </span>
  );
}

// ---------- 홈 대화 답 공유

const shareMax = () => 320; // 글 칸은 이만큼까지 늘고 그 뒤로는 칸 안에서 굴려요

/**
 * 답의 [공유](Mac SoloShareDialog 와 같은 길·같은 글): 보낼 곳(채널·다이렉트 메시지)을 고르고, 글을 고치고, 메시지나 질문(담당자 고르기)으로 보내요.
 * 같은 판에서 다시 보내면 같은 번호(clientId)라 서버가 두 번 올리지 않아요. text: 답 글(null 이면 닫힘) · rooms·spaces: 폰의 채널 목록 · api: room.api
 */
export function ShareSheet({ text, rooms, spaces, api, userId, onClose, toast }) {
  const { t, locale } = useT();
  const [query, setQuery] = useState('');
  const [dest, setDest] = useState(null);
  const [draft, setDraft] = useState('');
  const [asking, setAsking] = useState(false);
  const [members, setMembers] = useState(null);
  const [membersError, setMembersError] = useState(null);
  const [picked, setPicked] = useState([]);
  const [error, setError] = useState('');
  const again = useReread(); // 사람 목록 [다시 시도]: 다시 읽는 동안 실패 줄을 그대로 두고 ↻ 가 돌아요
  const clientId = useRef('');
  useEffect(() => {
    if (text == null) return;
    setQuery(''); setDest(null); setDraft(activityPlainText(text, t)); setAsking(false); setMembers(null); setPicked([]); setError('');
    clientId.current = crypto.randomUUID();
  }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  const options = useMemo(() => (text == null ? [] : shareDestinations(rooms || [], spaces || [], query)), [text, rooms, spaces, query, locale]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!dest || !asking) return undefined;
    let live = true;
    if (!again.again.current) { setMembers(null); setMembersError(null); }
    loadShareMembers(dest.id, userId, api).then((list) => { if (live) { setMembersError(null); setMembers(Array.isArray(list) ? list : []); if (list?.length === 1) setPicked([list[0].userId]); } }, (e) => { if (live) setMembersError(e); }).finally(() => { if (live) again.done(); });
    return () => { live = false; };
  }, [dest, asking, userId, api, again.tick]); // eslint-disable-line react-hooks/exhaustive-deps
  const choose = (r) => { haptic('select'); setDest(r); setAsking(false); setPicked([]); setError(''); clientId.current = crypto.randomUUID(); };
  const body = draft.trim();
  const canSend = !!dest && !!body && (!asking || picked.length > 0);
  const send = async () => {
    setError('');
    try {
      const opts = { clientId: clientId.current };
      const r = asking ? await sendReviewedQuestion(dest.id, body, { ...opts, questionTo: picked[0], ...(picked.length > 1 ? { targetUserIds: picked } : {}), needsDecision: false }, api) : await sendReviewedReply(dest.id, body, opts, api);
      if (!r?.messages?.[0]) throw new Error(t('chat.shareBox.noResult'));
      haptic('success');
      toast?.(asking ? t('ai.chat.questionSent') : t(dest.dm ? 'ai.chat.sharedDm' : 'ai.chat.sharedChannel'));
      onClose();
    } catch (e) { haptic('bad'); setError(errorText(e)); }
  };
  const toggle = (id) => { haptic('select'); setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id])); };
  return (
    <Sheet open={text != null} onClose={onClose} title={t('chat.soloShare.title')} full={!dest}>
      {!dest ? (
        <div className="ai-share-pick">
          <SearchField value={query} onChange={setQuery} label={t('chat.soloShare.toList')} placeholder={t('chat.soloShare.search')} />
          {options.length ? (
            <ul className="ai-share-list" aria-label={t('chat.soloShare.toList')}>
              {options.map((r) => <li key={r.id}><button type="button" className="ai-share-row" onClick={() => choose(r)}>{r.dm ? <Icon.Person size={18} /> : <Icon.Chat size={18} />}<span><b>{r.name}</b><small>{r.audience}</small></span></button></li>)}
            </ul>
          ) : <p className="sheet-note" role="status">{query ? t('chat.soloShare.noMatch', { query }) : t('chat.soloShare.noDest')}</p>}
        </div>
      ) : (
        <div className="ai-share-box">
          <button type="button" className="ai-share-to" aria-label={`${dest.name}, ${t('chat.soloShare.change')}`} onClick={() => { haptic('tap'); setDest(null); }}>
            {dest.dm ? <Icon.Person size={16} /> : <Icon.Chat size={16} />}<b>{dest.name}</b><small>{dest.audience}</small><Icon.Close size={12} />
          </button>
          <AutoTextarea className="ai-share-text" rows={4} max={shareMax} maxLength={MSG_LIMIT} value={draft} aria-label={t('chat.shareBox.ariaContent')} onChange={(e) => setDraft(e.target.value)} />
          <Switch label={t('chat.soloShare.asQuestion')} checked={asking} onChange={(on) => { setAsking(on); setPicked([]); }} />
          {asking ? (
            membersError ? <FailRow error={membersError} text={t('chat.soloShare.membersFail')} onRetry={again.reread} />
              : !members ? <p className="sheet-note" role="status"><LoadingLine active text={t('chat.soloShare.membersLoading')} /></p>
                : !members.length ? <p className="sheet-note" role="status">{t('chat.soloShare.noMembers')}</p>
                  : <ul className="ai-share-people" aria-label={t('chat.shareBox.pickOwner')}>{members.map((m) => <li key={m.userId}><label className="ai-check"><input type="checkbox" checked={picked.includes(m.userId)} onChange={() => toggle(m.userId)} /><span>{m.name}</span></label></li>)}</ul>
          ) : null}
          {error ? <ErrorLine text={error} /> : null}
          <Busy className="btn lg wide primary" disabled={!canSend} onClick={send}>{t(asking ? 'chat.shareBox.sendQuestion' : 'chat.shareBox.sendMessage')}</Busy>
        </div>
      )}
    </Sheet>
  );
}

// ---------- 승인 되돌리기

/**
 * 저절로 허락한 승인의 [되돌리기] 상태(Mac approvalUndo.view 와 같은 번호): on 이면 처음과 모르는 번호를 볼 때 Mac 에 물어요(2초에 한 번까지).
 * → AiSteps.jsx AskUndo 의 값 { state(token), want(token), run(token) } 또는 null(옛 Mac)
 */
export function useAskUndoState(remote, on, toast, scope) {
  const { t } = useT();
  const [view, setView] = useState({ live: new Set(), undone: new Set() });
  const asked = useRef(0);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const place = scope?.kind === 'room' ? `room:${scope.roomId}` : scope ? `solo:${scope.key}` : ''; // 대화가 바뀌면 그 대화 것으로 다시 읽어요(객체가 새로 만들어져도 다시 읽지 않게 글로)
  const read = useCallback(async () => {
    asked.current = Date.now();
    try {
      const v = await remote.approvals.undos(scopeRef.current);
      setView({ live: new Set(v?.live || []), undone: new Set(v?.undone || []) });
    } catch { /* 다음에 다시 물어요 */ }
  }, [remote, place]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (on) void read(); }, [on, read]);
  const viewRef = useRef(view);
  viewRef.current = view;
  return useMemo(() => (!on ? null : {
    state: (token) => (view.undone.has(token) ? 'done' : view.live.has(token) ? 'can' : ''),
    want: (token) => { const v = viewRef.current; if (!v.live.has(token) && !v.undone.has(token) && Date.now() - asked.current > 2000) void read(); },
    run: async (token) => {
      try {
        const r = await remote.approvals.undo(token);
        if (r?.undone) setView((v) => ({ live: new Set([...v.live].filter((x) => x !== token)), undone: new Set([...v.undone, token]) }));
        else await read();
      } catch (e) { haptic('bad'); toast?.(errorText(e) || t('mobile.message.tryLater'), 'bad'); }
    },
  }), [on, view, read, remote, toast, t]);
}
