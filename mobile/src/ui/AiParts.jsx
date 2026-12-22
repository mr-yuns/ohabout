// 홈 대화(내 AI)·채널 AI 화면이 함께 쓰는 부품. 실행은 내 Mac이 하고(room.remote, docs/remote-ai.md 6절), 폰은 보내고·실시간으로 보고·멈춥니다.
//   useMacs        내 Mac 목록과 지금 보낼 Mac(켜짐·꺼짐이 바뀌면 다시 그림)
//   useAiScope     한 범위(홈 대화·채널의 내 AI)의 기록·진행·도구 활동(aiFeed.js 의 ScopeFeed: 'stale' 이면 다시 watch,
//                  앱이 앞에 오거나 Mac이 다시 켜지면 다시 구독, 오래 열어 두면 Mac이 잊기 전에 다시 지켜봄)
//   MacBanner      "내 Mac이 꺼져 있어요" 띠 · MacPick: Mac이 여러 대면 고르기
//   AiChat         대화 화면(내 말 말풍선·AI 답 카드·접은 일 한 줄·실시간 단계 줄·입력칸 위 승인·할 일 칸·멈추기·지난 대화 위로 불러오기·작은 그림 첨부)
//   (단계 줄·접은 일·승인 칸은 AiSteps.jsx)
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Markdown } from '@app/lib/markdown.jsx';
import { activityLine, clock as clockOf } from '@app/lib/format.js';
import { toWire } from '@app/lib/listInput.js';
import { questionAnswer, QUESTION_STATE_LABEL, steerFits } from '@app/lib/aiParts.js';
import { waitsForMe } from '@app/lib/aiDoing.js';
import { useAiView } from '@app/lib/aiView.js';
import { copyText } from '@app/lib/copy.js';
import { awayFromBottom } from '@app/lib/toBottom.js';
import { useListInput } from '@app/lib/useListInput.js';
import AgentIcon from '@app/components/AgentIcon.jsx';
import { agentIconOf } from '@app/lib/agentCatalog.js';
import { Choice, Header, Icon, IconButton, LoadingLine, NavRow, RetryButton, Section, Sheet, SheetAction, Skeleton, Spinner, composerMax, errorText, haptic, pasteWillCut, useAutoGrow, useRoom, usePull, useScreenFail } from './parts.jsx';
import { ApprovalContext } from './Approvals.jsx';
import { Rule } from './AgentDetail.jsx';
import ImageViewer from './ImageViewer.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { createI18n, packsVersion, t as tNow } from '@core/i18n/index.mjs';
import { switchLine } from '@core/workspaceSwitch.mjs';
import { afterSent, replacesLink, resendStatus, retryAction, aiName, attachArg, attachFor, attachInfoFor, attachReset, fileProblems, fileRoom, forgetMacFiles, imageProblem, uploadMemo } from './aiState.js';
import { readMacOnce } from './macRead.js';
import { sniffImage } from '../../../app/electron/previewKind.mjs';
import { shellStatus } from '../../../app/electron/ai/shellText.mjs';
import { fileSize } from '@app/lib/format.js';
import { ChangedRow, ReviewContext, ReviewSheet } from './Review.jsx';
import { AiDock, DockProvider, LiveParts, LiveText, TaskBoard, TodoStrip, TurnParts, useDock } from './AiSteps.jsx';
import { LimitCard, StatusStrip, TasksOpen } from './AiTasks.jsx';
import { autoNote, bgEntryText, bgSummary, clock, foldBgEdits } from '@app/lib/aiTasks.js';
import { liveSegments, placeSteers } from '@app/lib/steerOrder.js';
import { ScopeFeed } from './aiFeed.js';
import { AgentOpen, rememberScope, scopeName as scopeKeyOf } from './agentOpen.js';
import { agentRefOfTask } from '@app/lib/agentPane.js';
import { autoNoteAgent } from '@app/lib/agentDetail.js';
import { GRACE_MS } from './connNotice.js';
import { LimitGroups, LimitNote, useLimitsRefresh } from './AiLimits.jsx';
import { platformOf, summaryLine, warnLine } from './aiLimits.js';
import './composer.css';
import './conversations.css'; // 첨부 타일의 미리보기(.up-preview), 새 작업 시트가 채널 화면보다 먼저 열려도
import { Shimmer } from '@app/ui/Shimmer.jsx';

const TEXT_MAX = 20000;
const NO_TASKS = [];
// 끝난 진행 요약(note): 폰이 만든 것은 noteBad 로 알리고, Mac 이 보낸 것(Mac 언어)은 꼬리 낱말로 알아봐요(ko·en 둘 다, 옛 패턴 포함).
let badWords = null; // 모듈이 뜰 때가 아니라 처음 쓸 때 만들어요(언어와 상관없이 ko·en 둘). 언어 팩을 나중에 받으면 다시 만들어요.
let badWordsAt = -1;
const NOTE_BAD_WORDS = () => (badWordsAt === packsVersion() && badWords) || (badWordsAt = packsVersion(), badWords = ['ko', 'en'].flatMap((l) => ['error', 'denied', 'stopped'].map((k) => createI18n(l).t(`ai.tail.${k}`, { n: '\u0001' }).replace('\u0001', '').trim())));
const NOTE_BAD_OLD = /실패|거절|멈춤/; // hangul-ok: Mac 이 보낸 한국어 요약의 꼬리를 알아보는 옛 패턴
const noteBad = (e) => e.noteBad === true || NOTE_BAD_WORDS().some((w) => e.note.includes(w)) || NOTE_BAD_OLD.test(e.note);

// ---------- 내 Mac

/** 내 Mac 목록(remote.macs)과 지금 보낼 Mac(remote.mac). Mac 설정에서 폰의 내 AI를 끄면 off. */
export function useMacs(remote) {
  const [, redraw] = useReducer((n) => n + 1, 0);
  const [off, setOff] = useState(false);
  useEffect(() => {
    const onMacs = () => redraw();
    const onSettings = (s) => setOff(s?.remoteAi === false);
    remote.on('macs', onMacs);
    remote.on('settings', onSettings);
    return () => { remote.off('macs', onMacs); remote.off('settings', onSettings); };
  }, [remote]);
  // 다시 붙는 동안(앱 전환·짧은 끊김) Mac 목록이 잠깐 비었다 돌아옵니다. 그사이 "내 Mac 꺼짐" 띠가 깜빡이지 않게
  // 마지막으로 켜져 있던 Mac을 GRACE_MS 동안 그대로 보여 줍니다(그 뒤에도 없으면 꺼짐으로 바꿈).
  const live = remote.mac;
  const last = useRef(live);
  const [hold, setHold] = useState(false);
  useEffect(() => {
    if (live) { last.current = live; setHold(false); return undefined; }
    if (!last.current) return undefined;
    setHold(true);
    const t = setTimeout(() => { last.current = null; setHold(false); }, GRACE_MS);
    return () => clearTimeout(t);
  }, [live?.sid]); // eslint-disable-line react-hooks/exhaustive-deps
  // gen: 보낼 Mac 이 (다시) 켜질 때마다 오름(remote.macGen). 같은 Mac 이 다시 시작돼도 오르므로 목록을 다시 받는 데 씁니다.
  return { macs: remote.macs, mac: live || (hold ? last.current : null), live: !!live, gen: remote.macGen || 0, picked: remote.picked, off };
}

/** Mac이 없거나 꺼져 있을 때 화면 위의 띠. 고른 Mac만 꺼져 있고 다른 Mac이 켜져 있으면 고르기를 권합니다. */
export function MacBanner({ remote, macs, mac, off = false }) {
  const { t } = useT();
  const [pick, setPick] = useState(false);
  if (mac && !off) return null;
  const pickedOff = !mac && remote.picked && macs.some((m) => m.online);
  const name = macs.find((m) => m.sid === remote.picked)?.device || 'Mac';
  return (
    <div className="mac-banner" role="status">
      <span className="mac-banner-icon" aria-hidden="true"><Icon.Laptop size={18} /></span>
      <span className="mac-banner-text">
        <b>{off ? t('mobile.aiParts.macOffPhone') : pickedOff ? t('mobile.aiParts.pickedOff', { name }) : t('mobile.aiParts.macOff')}</b>
        <span>{off ? t('mobile.aiParts.macSetting') : pickedOff ? t('mobile.aiParts.otherOn') : !macs.length ? t('mobile.aiParts.noMacSub') : t('mobile.aiParts.macClosedSub')}</span>
      </span>
      {pickedOff ? <button type="button" className="btn sm" onClick={() => setPick(true)}>{t('bots.st.otherMac')}</button> : null}
      <MacSheet open={pick} remote={remote} macs={macs} onClose={() => setPick(false)} />
    </div>
  );
}

function MacSheet({ open, remote, macs, onClose }) {
  const { t } = useT();
  const choose = (sid) => { remote.pickMac(sid); onClose(); };
  return (
    <Sheet open={open} onClose={onClose} title={t('mobile.aiParts.sendMac')}>
      <Section>
        <Choice name="mac" checked={!remote.picked} onChange={() => choose(null)} label={t('account.profile.auto')} hint={t('mobile.aiParts.autoHint')} />
        {macs.map((m) => (
          <Choice key={m.sid} name="mac" checked={remote.picked === m.sid} onChange={() => choose(m.sid)} label={m.device || 'Mac'} hint={t(m.online ? 'chat.fmt.aiOnline' : 'chat.fmt.aiOffline')} />
        ))}
      </Section>
    </Sheet>
  );
}

/** 머리줄 바로 아래 한 줄: Mac이 두 대 이상이면 지금 보낼 Mac 이름을 누르고 고릅니다. */
export function MacPick({ remote, macs, mac }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  if (macs.length < 2) return null;
  return (
    <>
      <button type="button" className="mac-row" onClick={() => { haptic('tap'); setOpen(true); }} aria-label={t('mobile.aiParts.sendMacAria', { name: mac?.device || t('mobile.aiParts.none') })}>
        <span className={`mac-dot${mac ? ' on' : ''}`} aria-hidden="true" />
        <span className="mac-row-label">{t('mobile.aiParts.runMac')}</span>
        <span className="mac-row-name">{mac?.device || t('mobile.aiParts.noMacOn')}{!remote.picked && mac ? ` · ${t('account.profile.auto')}` : ''}</span>
        <Icon.Down size={14} />
      </button>
      <MacSheet open={open} remote={remote} macs={macs} onClose={() => setOpen(false)} />
    </>
  );
}

/**
 * 에이전트 탭 큰 제목 아래 한 줄(B7): "● MacBook Pro · 연결됨 ⌄". Mac 알약·사용 한도 줄·가운데 빈 상자 대신 이 줄 하나예요.
 * 누르면 Mac 시트: 꺼져 있으면 까닭 한 줄과 Mac 연결 안내, Mac 이 여럿이면 보낼 Mac 고르기, 켜져 있으면 사용 한도(시트를 당기면 다시 읽어요).
 */
export function MacLine({ remote, macs, mac, off = false, limits = null, onRefresh = null, onGuide = null }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const on = !!mac && !off;
  const pickedOff = !off && !mac && remote.picked && macs.some((m) => m.online);
  const pickedName = macs.find((m) => m.sid === remote.picked)?.device || 'Mac';
  const name = off ? t('mobile.aiParts.phoneOff') : mac ? (mac.device || t('mobile.aiParts.myMac'))
    : pickedOff ? t('mobile.aiParts.pickedOff', { name: pickedName }) : macs.length ? t('mobile.aiParts.macOffShort') : t('mobile.aiParts.noMacShort');
  const status = t(on ? 'bots.connStatus.ok' : 'chat.fmt.notConnected');
  const why = on ? '' : off ? t('mobile.aiParts.macSetting') : pickedOff ? t('mobile.aiParts.otherOn') : !macs.length ? t('mobile.aiParts.noMacSub') : t('mobile.aiParts.macClosedSub');
  const close = () => setOpen(false);
  const choose = (sid) => { remote.pickMac(sid); close(); };
  return (
    <>
      <button type="button" className={`big-sub-btn mac-line${on ? ' on' : ''}`} aria-haspopup="dialog" aria-expanded={open} aria-label={t('mobile.aiParts.chipAria', { name, status })} onClick={() => { haptic('tap'); setOpen(true); }}>
        <span className={`mac-dot${on ? ' on' : ''}`} aria-hidden="true" />
        <span>{on ? `${name} · ${status}` : name}</span>
        <Icon.Down size={14} />
      </button>
      <Sheet open={open} onClose={close} title={t('mobile.aiParts.myMac')} onPull={on ? onRefresh : null}>
        {why ? <p className="sheet-note">{why}</p> : null}
        {macs.length > 1 ? (
          <Section title={t('mobile.aiParts.sendMac')}>
            <Choice name="mac" checked={!remote.picked} onChange={() => choose(null)} label={t('account.profile.auto')} hint={t('mobile.aiParts.autoHint')} />
            {macs.map((m) => <Choice key={m.sid} name="mac" checked={remote.picked === m.sid} onChange={() => choose(m.sid)} label={m.device || 'Mac'} hint={t(m.online ? 'chat.fmt.aiOnline' : 'chat.fmt.aiOffline')} />)}
          </Section>
        ) : null}
        {on && limits?.platforms?.length ? <Section title={t('ai.chat.limits')}><LimitGroups data={limits} /></Section> : null}
        {!on && !pickedOff && onGuide ? <Section><NavRow icon="Laptop" title={t('mobile.mac.guide')} onClick={() => { close(); onGuide(); }} /></Section> : null}
      </Sheet>
    </>
  );
}

// ---------- 한 범위의 기록과 진행

/**
 * 한 범위의 기록·진행(aiFeed.js 의 ScopeFeed). 화면이 열려 있는 동안 듣고, 닫히면 Mac에 그만 본다고 알립니다.
 * @param {{ room: object, remote: object, scope: {kind:'solo',key:string}|{kind:'room',roomId:number} }} o
 */
export function useAiScope({ room, remote, scope }) {
  const scopeKey = scope.kind === 'solo' ? `solo:${scope.key}` : `room:${scope.roomId}`;
  const feed = useMemo(() => new ScopeFeed({ remote, room, scope }), [remote, room, scopeKey]);
  const [state, setState] = useState(feed.state);
  useEffect(() => {
    setState(feed.state);
    const off = feed.subscribe(setState);
    feed.start();
    return () => { off(); feed.stop(); };
  }, [feed]);
  // reload: 당겨서 새로고침(U-119). 읽지 못하면 던져요(보이던 기록은 그대로, 까닭은 problem 줄).
  const reload = useCallback(async () => {
    if (!remote.mac) throw Object.assign(new Error('offline'), { code: 'offline' });
    await feed.load();
    if (feed.state.problem) throw new Error(feed.state.problem);
  }, [feed, remote]);
  return { ...state, busy: state.live.on || !!state.activity, load: feed.load, reload, loadOlder: feed.loadOlder, send: feed.send, stop: feed.stopRun, drop: feed.drop, dropTag: feed.dropTag, attachStore: feed.attach, stopTask: feed.stopTask, limitAction: feed.limitAction, steerQueued: feed.steerQueued };
}

// ---------- 기록 줄과 진행 칸

// 답에는 이름·시각 줄을 두지 않아요(설계 agent-activity P5, Mac 과 같음): 누구의 대화인지는 머리글의 플랫폼 이름이, 시각은 내 말 아래가 알려요.

// 스스로 이어 답한 차례 위의 조용한 한 줄 "‘폰 화면 점검’ 끝남 · 4분 12초 ›"(설계 agent-activity P3): 누르면 작업 시트
function AutoNote({ e }) {
  const list = useContext(TasksOpen);
  const board = useContext(BoardList);
  const openAgent = useContext(AgentOpen);
  const text = autoNote(e, board);
  // 끝난 보조 에이전트가 하나면 그 상세 화면으로 바로, 여럿이거나 모르면 작업 시트(설계 agent-activity P4)
  const one = openAgent ? autoNoteAgent(e, board) : null;
  const open = one ? () => openAgent(agentRefOfTask(one)) : list;
  return open
    ? <button type="button" className="ai-auto-note link" onClick={() => { haptic('select'); open(); }}><Icon.Bot size={13} /><span>{text}</span><Icon.Right size={12} /></button>
    : <p className="ai-auto-note"><Icon.Bot size={13} /><span>{text}</span></p>;
}
const BoardList = React.createContext([]); // 작업판 줄(끝남 줄의 걸린 시간에 씀)

// 차례 사이 편집 묶음의 줄들(답 카드 안·답 없이 남은 회색 줄 안): "‘폰 화면 점검’이 파일 2개를 고쳤어요 · a.mjs, b.mjs". 되돌리기는 Mac 에서만(폰은 보기만).
function BgEditList({ items }) {
  return <ul className="ai-bg-edit-list">{items.map((x) => <li key={x.id}>{bgEntryText(x)}</li>)}</ul>;
}

// 답 없이 남은 차례 사이 편집(결정 D2): 회색 한 줄 "파일 9개가 바뀌었어요 ›", 누르면 묶음별 글
function BgEditsLine({ e }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const sum = bgSummary(e.items);
  return (
    <div className={`ai-bg-edits${open ? ' open' : ''}`}>
      <button type="button" className="ai-bg-edits-head" aria-expanded={open} onClick={() => { haptic('select'); setOpen(!open); }}>
        <Icon.Edit size={13} className="ai-kind" /><span className="ai-bg-edits-text"><span>{t('ai.tasks.filesChanged', { n: sum.n })}</span>{sum.tasks.map((x, i) => <span key={i}>{i ? `, ${x}` : ` · ${x}`}</span>)}</span><Icon.Chevron open={open} size={12} />
      </button>
      {open ? <BgEditList items={e.items} /> : null}
    </div>
  );
}

function Files({ files }) {
  if (!files?.length) return null;
  return (
    <span className="ai-files">
      {files.map((f, i) => <span key={i} className="ai-file"><Icon.Clip size={12} />{f.name}</span>)}
    </span>
  );
}

/** AI 가 물은 질문의 읽기 전용 카드(Mac 의 QuestionPart 와 같은 내용): 질문·보기(설명·미리보기)·여러 개 고르기·고른 답·직접 입력 */
export function QuestionCard({ p }) {
  const { t } = useT();
  if (!p?.questions?.length || p.state === 'asking') return null;
  return (
    <div className="ai-q" role="group" aria-label={t('ai.parts.question')}>
      <p className="ai-q-head"><Icon.Info size={13} /> <b>{t('ai.parts.question')}</b> <span>{QUESTION_STATE_LABEL[p.state] || ''}</span></p>
      {p.questions.map((q) => {
        const a = questionAnswer(q, p.answers?.[q.id]);
        return (
          <div key={q.id} className="ai-q-one">
            {q.header || q.multi ? <p className="ai-q-label">{[q.header, q.multi ? t('ai.parts.multi') : ''].filter(Boolean).join(' · ')}</p> : null}
            <p className="ai-q-text selectable">{q.question}</p>
            {q.options?.length ? (
              <ul className="ai-q-options">
                {q.options.map((o) => {
                  const on = a.picked.includes(o.label);
                  return (
                    <li key={o.label} className={on ? 'on' : ''}>
                      {on ? <Icon.Check size={13} className="ai-tool-ok" /> : <span className="ai-q-dot" />}
                      <span><b>{o.label}</b>{o.description ? <small>{o.description}</small> : null}{o.preview ? <pre className="ai-q-preview">{o.preview}</pre> : null}</span>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {a.typed ? <p className="ai-q-typed selectable"><small>{q.options?.length ? t('ai.parts.typed') : t('ai.parts.answer')}</small>{a.typed}</p> : null}
          </div>
        );
      })}
    </div>
  );
}


// 끝난 차례의 일: Mac 이 줄인 조각(e.parts)을 보내 줬으면 Mac 처럼 접은 한 줄·단계 줄로, 옛 Mac·옛 기록(조각 없음)은 지금까지처럼 한 일 요약(note) 한 줄로 그립니다.
// 일하는 중에 끼워 넣은 말로 나눈 차례(@app/lib/steerOrder.js)의 마지막 줄은 앞 묶음에서 일을 이미 그렸으면 요약 한 줄을 다시 두지 않아요.
function Work({ e, ai, me, mode, answer }) {
  if (e.parts?.length) return <TurnParts id={e.id} parts={e.parts} took={e.took || 0} answer={answer} mode={mode} dropped={e.partsDropped || 0} counts={e.counts || null} ai={ai} me={me} failed={e.type === 'error'} />;
  if (!e.note || e.turnParts?.length) return null;
  return e.type === 'error' ? <p className="ai-note"><Icon.Tool size={13} /> {e.note}</p>
    : <p className="ai-note">{noteBad(e) ? <Icon.Info size={13} className="ai-tool-bad" /> : <Icon.Check size={13} className="ai-tool-ok" />} {e.note}</p>;
}

// 대화 요약본(Claude 이어 쓰기 요약문, 내 말 줄의 compact): 말풍선 대신 보조 에이전트 화면과 같은 접힌 구분 줄(Mac 과 같음). 누르면 요약 원문을 펼쳐요.
function CompactEntry({ e }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const text = String(e.text || '').trim();
  // 펼친 요약 원문은 고르고 복사할 수 있게(selectable). Mac 이 글을 상한에서 잘라 보냈으면(cut) 내 말 말풍선처럼 끝에 '…앞부분만 보여요'.
  const body = text ? <><span className="selectable">{text}</span>{e.cut ? <span className="ai-cut">{t('mobile.aiParts.cut')}</span> : null}</> : '';
  return <div className="ai-compact-line"><Rule label={t('ai.agentLog.compacted')} body={body} open={open} onToggle={() => setOpen((v) => !v)} /></div>;
}

/** 기록 한 줄: 내 말은 오른쪽 말풍선, AI 답은 카드, 오류는 빨간 카드, 세션·셸 알림은 가운데 작은 줄, 대화 요약본은 접힌 구분 줄 */
export const AiEntry = React.memo(function AiEntry({ e: entry, ai, me, onRetry, onDrop, extra = null, toast = null }) {
  const { t } = useT();
  // 알릴 내용 없이 끝난 Codex 자동화(quiet): Mac 이 보낸 글은 Mac 언어라, 이 폰 언어의 한 줄로 그려요(표시를 모르는 옛 폰은 그 글을 그대로 보임).
  const e = entry.type === 'ai' && entry.quiet ? { ...entry, text: t('agents.codex.quietRun') } : entry;
  // 답 글 복사: 답 카드마다 아래에 작은 복사 아이콘(Claude 앱처럼, 소유자 결정). 글은 골라 복사할 수도 있어요.
  const copy = async (text) => { const ok = await copyText(text); toast?.(ok ? t('ai.task.copied') : t('chat.msg.copyFailed'), ok ? '' : 'bad'); };
  const copyRow = (text) => (text ? <div className="ai-actions"><IconButton icon="Copy" size={18} label={t('ai.task.copy')} onClick={() => { void copy(text); }} /></div> : null);
  const mode = useAiView(); // 끝난 차례를 보이는 방식(간단히·보통·자세히), 이 폰 하나에 한 값
  const when = e.at ? clockOf(e.at) : '';
  if (e.type === 'me' && e.compact) return <CompactEntry e={e} />;
  if (e.type === 'me') {
    return (
      <div className={`ai-row me${e.failed ? ' failed' : ''}`}>
        <div className="ai-bubble selectable">
          <Files files={e.files} />
          <span className="ai-bubble-text">{e.text}</span>
          {e.cut ? <span className="ai-cut">{t('mobile.aiParts.cut')}</span> : null}
        </div>
        <span className="ai-meta">
          {e.failed ? <><Icon.Info size={13} /> {t('mobile.aiParts.failedSend', { reason: e.failed })}</> : e.local && !e.sent ? <><Spinner small /> {t('chat.msg.pending.sending')}</> : [e.steered && t('ai.chat.steered'), e.scheduled && t('ai.chat.scheduledRun'), when].filter(Boolean).join(' · ')}
        </span>
        {extra ? extra(e) : null}
        {e.failed ? (
          <span className="ai-retry">
            <RetryButton disabled={!onRetry} onClick={() => onRetry?.(e)}>{t('home.svc.resend')}</RetryButton>
            <button type="button" className="link-btn quiet" onClick={() => onDrop(e.id)}>{t('home.memo.remove')}</button>
          </span>
        ) : null}
      </div>
    );
  }
  // 일하는 중에 내 말을 끼워 넣은 차례에서 그 말 앞까지 한 일(Mac 과 같은 자리). 답·바뀐 파일은 차례의 마지막 줄에 그대로.
  // 첫 끼워 넣은 말의 자리가 앞에서 뺀 단계 안이면 일 없이 "앞의 N단계 생략" 한 줄만(말풍선 위에)
  if (e.type === 'aiSteps') {
    return <div className="ai-row ai"><div className="ai-card">{e.parts?.length ? <Work e={e} ai={ai} me={me} mode={mode} answer={false} /> : e.partsDropped > 0 ? <p className="ai-step-text dropped">{t('mobile.aiParts.dropped', { n: e.partsDropped })}</p> : null}</div></div>;
  }
  if (e.type === 'ai') {
    return (
      <div className="ai-row ai">
        <div className="ai-card">
          {/* 요청 없이 이어 온 답(Mac 과 같은 줄): 백그라운드 작업이 끝나 스스로 답함 → "‘X’ 끝남 · 4분 12초 ›" */}
          {e.auto === true ? <AutoNote e={e} /> : null}
          <Work e={e} ai={ai} me={me} mode={mode} answer={!!e.text} />
          {/* shownText: 끼워 넣은 말로 나눈 차례에서 앞 묶음에 이미 보인 답을 뺀 글(@app/lib/steerOrder.js). 복사는 원래 글 */}
          <Markdown html text={e.shownText ?? e.text} names={[]} me={me?.name} />
          {e.cut ? <p className="ai-cut">{t('mobile.aiParts.longCut')}</p> : null}
          {e.stopped ? <p className="ai-tag-line">{t('ai.status.stopped')}</p> : e.partial ? <p className="ai-tag-line">{t('mobile.aiParts.partial')}</p> : null}
          {e.changed || e.bgEdits ? <ChangedRow e={e} between={e.bgEdits ? bgSummary(e.bgEdits, Array.isArray(e.changedNames) ? e.changedNames : []).n : 0} more={e.bgEdits ? <BgEditList items={e.bgEdits} /> : null} /> : null}
          <ToolImages refs={e.images} />
          {(e.questions || []).map((q) => <QuestionCard key={q.id} p={q} />)}
          {e.parts?.length || e.turnParts?.length ? null : (e.notices || []).map((n, i) => <p key={i} className={`ai-notice ${n.tone}`}>{n.text}</p>)}
          {extra ? extra(e) : null}
          {copyRow(e.text)}
        </div>
      </div>
    );
  }
  if (e.type === 'bgEdits') return <div className="ai-row ai"><BgEditsLine e={e} /></div>;
  // ! 셸 줄(Mac 의 ShellEntry 와 같은 모양): 명령은 "!" 표시를 단 내 말 자리(명령 없이 출력만 온 기록은 빼고), 출력은 코드 상자, 아래 왼쪽에 끝난 모양 한 줄
  if (e.type === 'shell') {
    const running = e.state === 'running';
    const status = running ? t('ai.chat.shellRunning') : shellStatus(e) || t('ai.chat.shellDone');
    const bad = !running && (e.stopped || e.timedOut || (typeof e.exitCode === 'number' && e.exitCode !== 0));
    return (
      <div className="ai-row me ai-shell">
        {e.command ? <div className="ai-shell-cmd selectable"><span className="shell-mark" aria-hidden="true">!</span><span className="mono">{e.command}</span></div> : null}
        {e.output ? <pre className="ai-step-pre ai-shell-out selectable">{e.output}</pre> : null}
        <span className="ai-meta">
          {running ? <Spinner small /> : bad ? <Icon.Info size={13} /> : <Icon.Check size={13} />}
          {[status, when].filter(Boolean).join(' · ')}
        </span>
      </div>
    );
  }
  if (e.type === 'error' && e.stopped) {
    // 내가 멈춘 것은 오류가 아니라 Mac 처럼 회색 안내로, 멈추기 전까지 쓴 답(said)과 한 일 요약(note)은 그대로 둡니다.
    return (
      <div className="ai-row ai">
        <div className="ai-card">
          <Work e={e} ai={ai} me={me} mode={mode} answer />
          {e.said ? <Markdown html text={e.said} names={[]} me={me?.name} /> : null}
          <p className="ai-stop-line"><Icon.Info size={13} /> {e.text || t('mobile.aiParts.stopDefault')}</p>
          {copyRow(e.said)}
        </div>
      </div>
    );
  }
  // 한도로 멈춘 줄: 빨간 오류 대신 조용한 한 줄(이어 가기는 입력칸 위 카드가 맡음, Mac 과 같음)
  if (e.type === 'error' && e.limit) {
    return <div className="msg-system ai-limit-row"><span><Icon.Clock size={13} />{Number(e.limit.resetAt) > 0 ? t('ai.limitWait.line', { time: clock(Number(e.limit.resetAt)) }) : t('ai.limitWait.lineUnknown')}</span></div>;
  }
  if (e.type === 'error') {
    return (
      <div className="ai-row ai">
        <div className="ai-card danger" role="alert"><p className="ai-err"><Icon.Info size={15} />{e.text || t('mobile.aiState.runFailed')}</p></div>
      </div>
    );
  }
  // 플랫폼을 바꾼 구분 줄은 바뀐 플랫폼의 아이콘을 글 앞에 둬요(Mac 과 같음, 머리줄 플랫폼 칩과 같은 아이콘).
  if (e.type === 'session' && e.wsSwitch) return <div className="msg-system ws-switch-line"><span><AgentIcon icon={agentIconOf(e.wsSwitch.to)} label={e.wsSwitch.name || aiName(e.wsSwitch.to)} size={13} />{switchLine({ name: e.wsSwitch.name || aiName(e.wsSwitch.to), count: e.wsSwitch.count }, t)}</span></div>;
  return <div className="msg-system"><span>{e.type === 'session' && e.resume ? t('ai.limitWait.resumed') : e.text}</span></div>;
});

/**
 * 도구 결과 이미지(Mac 이 보관한 참조): Mac 에서 작은 그림을 받아 보이고, 누르면 이미지 보기(ImageViewer)로 크게.
 * 크게 볼 때는 작은 그림을 먼저 보이면서 Mac 에서 선명한 그림(remote.ai.full)을 받아 바꿔 끼워요. 받지 못하면 "Mac에서 볼 수 있어요".
 */
export function ToolImages({ refs }) {
  const list = [...new Set(refs || [])].slice(0, 8);
  if (!list.length) return null;
  return <div className="ai-images">{list.map((r) => <ToolImage key={r} r={r} />)}</div>;
}
const imageCache = new Map(); // 참조 → Promise<data URL>(같은 그림을 다시 받지 않게, 40개까지)
const fullCache = new Map(); // 참조 → Promise<선명한 data URL>(그림 하나가 1MB 가까이 돼 4개까지만)
function fullImage(remote, r) {
  if (!fullCache.has(r)) {
    fullCache.set(r, remote.ai.full(r).catch((e) => { fullCache.delete(r); throw e; }));
    while (fullCache.size > 4) fullCache.delete(fullCache.keys().next().value);
  }
  return fullCache.get(r);
}
function ToolImage({ r }) {
  const { t } = useT();
  const room = useRoom();
  const [src, setSrc] = useState(null);
  const [failed, setFailed] = useState(false);
  const [big, setBig] = useState(false);
  useEffect(() => {
    let alive = true;
    const remote = room?.remote;
    if (!remote?.ai?.image) { setFailed(true); return undefined; }
    if (!imageCache.has(r)) {
      imageCache.set(r, remote.ai.image(r).catch((e) => { imageCache.delete(r); throw e; }));
      while (imageCache.size > 40) imageCache.delete(imageCache.keys().next().value);
    }
    imageCache.get(r).then((s) => alive && setSrc(s), () => alive && setFailed(true));
    return () => { alive = false; };
  }, [r, room]);
  const remote = room?.remote;
  const loadFull = useCallback(() => fullImage(remote, r), [remote, r]);
  const close = useCallback(() => setBig(false), []);
  if (failed) return <span className="ai-image missing">{t('mobile.aiParts.imgOnMac')}</span>;
  if (!src) return <span className="ai-image wait" aria-label={t('mobile.aiParts.imgLoading')} />;
  return (
    <>
      <button type="button" className="ai-image" onClick={() => { haptic('select'); setBig(true); }}><img src={src} alt={t('mobile.aiParts.imgAlt')} /></button>
      {big ? <ImageViewer src={src} alt={t('mobile.aiParts.imgAlt')} title={t('ai.parts.resultImage')} loadFull={remote?.ai?.full ? loadFull : null} onClose={close} /> : null}
    </>
  );
}

/**
 * 화면 읽기 프로그램에 답의 시작과 끝만 한 번씩 알리는 글(Mac 의 streamNote 와 같은 문구). 처음 읽는 동안(loading)에 맞춰진 상태와
 * 다른 대화로 바꾼 것은 알리지 않아요. → 숨은 aria-live 자리에 둘 글
 */
export function useLiveNote(scopeKey, on, loading) {
  const { t } = useT();
  const [note, setNote] = useState('');
  const was = useRef(null);
  useEffect(() => {
    const prev = was.current;
    was.current = loading ? null : { scopeKey, on };
    if (!prev || loading || prev.scopeKey !== scopeKey) setNote('');
    else if (on !== prev.on) setNote(t(on ? 'ai.chat.streamStart' : 'ai.chat.streamEnd'));
  }, [scopeKey, on, loading, t]);
  return note;
}

/**
 * 지금 진행 칸: 단계 줄을 온 차례대로(글·생각·도구·고친 파일·알림·승인 대기 한 줄).
 * 이 칸 안에서 움직이는 표시는 한 번에 하나만 둬요(Mac 과 같은 규칙, docs/design/principles.md 8절). 도는 O 고리는 입력칸 위 상태 줄에만 있고 도구 줄은 멈춘 종류 아이콘이에요:
 * ① 생각 중이면 반짝 글씨 "생각하는 중"만 ② 도는 도구도 생각도 없으면 맨 아래 진행 줄을 반짝 글씨로.
 * strip: 상태 줄이 지금 하는 일을 보이면 이 진행 줄은 두지 않아요(Mac 과 같음). waiting: 사람의 답(승인·질문)을 기다리는 중인지(상태 줄과 같은 값).
 * 기다리는 승인 카드는 입력칸 위 승인 칸(AiDock)에 있고, 여기에는 그 자리의 한 줄만 남아요. 할 일은 입력칸 위 줄(TodoStrip)이 맡아요.
 */
export function LiveCard({ ai, scope = null, live, activity, me, steered = null, strip = false, waiting = waitsForMe(live.parts), toast = null }) {
  const { t } = useT();
  const parts = live.parts;
  // 이 차례에 끼워 넣은 내 말(steered): 그때까지 한 일 다음에 말풍선, 그 뒤의 일은 그 아래 카드에(Mac 과 같은 자리)
  const segs = liveSegments(parts, steered, { dropped: live.droppedIds }); // 자리가 받지 않은(앞에서 뺀) 조각이면 맨 앞
  const tail = segs.at(-1).parts;
  const hasText = parts.some((p) => p.kind === 'text' && !p.sub && p.text);
  const runningTool = parts.some((p) => (p.kind === 'tool' || p.kind === 'diff') && p.status === 'running');
  const thinking = !runningTool && !hasText && !waiting && parts.some((p) => p.kind === 'thinking' && !p.done); // 생각 줄 자체가 반짝이므로 진행 줄은 두지 않음
  if (!live.on && !parts.length && !activity) return null;
  const dropped = live.dropped > 0 ? <p className="ai-step-text dropped">{t('mobile.aiParts.dropped', { n: live.dropped })}</p> : null;
  return (
    <>
    {segs.slice(0, -1).map((seg, k) => (
      <React.Fragment key={seg.me.id}>
        {seg.parts.length || (k === 0 && dropped) ? <div className="ai-row ai live"><div className="ai-card">{k === 0 ? dropped : null}<LiveParts parts={seg.parts} on={false} ai={ai} scope={scope} me={me} awaiting={waiting} /></div></div> : null}
        <AiEntry e={seg.me} ai={ai} me={me} toast={toast} />
      </React.Fragment>
    ))}
    <div className="ai-row ai live" aria-live="polite">
      <div className="ai-card">
        {segs.length === 1 ? dropped : null}
        <LiveParts parts={tail} on={live.on} ai={ai} scope={scope} me={me} awaiting={waiting} />
        <ToolImages refs={parts.flatMap((p) => (Array.isArray(p.images) ? p.images : []))} />
        {parts.filter((p) => p.kind === 'question').map((q) => <QuestionCard key={q.id} p={q} />)}
        {/* 진행 줄은 한 단계만 "~하는 중"(엔진이 알린 단계가 있으면 그것만, 없으면 요청 이름). 두 문장을 이어 붙이지 않아요(G4).
            승인을 기다리는 동안은 승인 칸이 곧 표시라 반짝 글씨를 두지 않아요(한 자리에 표시 하나). */}
        {activity && !strip && !runningTool && !thinking && !waiting ? <p className="ai-activity"><Shimmer text={activityLine(activity)} /></p> : null}
      </div>
    </div>
    </>
  );
}

// ---------- 입력칸

/**
 * 내 AI 에 보낼 그림 하나(128KB 이하, Mac 이 받는 크기): 작업 입력칸(AiComposer)과 새 작업 시트(HomeAi StartBox, PH-018)가 같이 써요.
 * onProblem: 보낼 수 없는 파일의 까닭(그림이 아님·너무 큼). → { image: { name, bytes, url } | null, setImage, pick(file) }
 */
export function useAiImage(onProblem) {
  const { t } = useT();
  const [image, setImage] = useState(null); // { name, bytes, url }
  useEffect(() => () => { if (image?.url) URL.revokeObjectURL(image.url); }, [image]);
  const pick = async (file) => {
    const why = imageProblem(file);
    if (why) { onProblem(why); return; }
    const bytes = new Uint8Array(await file.arrayBuffer());
    let url = '';
    try { url = URL.createObjectURL(file); } catch { /* 미리보기 없이 */ }
    setImage({ name: file.name || t('mobile.aiParts.imgDefault'), bytes, url });
  };
  return { image, setImage, pick };
}

/**
 * [그림 첨부] 단추와 숨은 파일 고르개(그림 한 장). onFiles 를 주면 [파일 첨부]: 종류를 가리지 않고 여러 개를 한 번에(새 Mac 의 새 작업 시트, PH-018 후속)
 */
export function AiAttachButton({ disabled = false, onFile, onFiles = null }) {
  const { t } = useT();
  const picker = useRef(null);
  const pickFiles = (e) => { const list = [...(e.target.files || [])]; e.target.value = ''; if (list.length) onFiles(list); };
  return (
    <>
      <button type="button" className="icon-btn composer-attach-tool" disabled={disabled} onClick={() => { haptic('tap'); picker.current?.click(); }} aria-label={t(onFiles ? 'mobile.aiParts.attachFiles' : 'mobile.aiParts.attach')}><Icon.Clip size={20} /></button>
      {onFiles
        ? <input ref={picker} type="file" multiple hidden onChange={pickFiles} />
        : <input ref={picker} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />}
    </>
  );
}

/**
 * 새 작업에 첨부할 여러 파일(PH-018 후속): Mac 이 알려 준 한도(limits = info.attach)로 고르고, 그림인지는 내용 앞머리로 봐요(Mac 과 같은 sniffImage).
 * 내용은 보낼 때 조각씩 읽어요(여기서는 앞머리 12바이트만). onProblem: 첨부하지 못한 까닭.
 * → { files: [{ key, name, blob, size, image, url }], add(list), remove(key), clear() }
 */
export function useAiFiles(limits, onProblem) {
  const [files, setFiles] = useState([]);
  const seq = useRef(0);
  const urls = useRef(new Set());
  useEffect(() => () => { for (const u of urls.current) URL.revokeObjectURL(u); }, []);
  const drop = (f) => { if (f.url) { URL.revokeObjectURL(f.url); urls.current.delete(f.url); } };
  const add = async (list) => {
    const { add: ok, problem } = fileProblems(list, files.length, limits, files.reduce((n, f) => n + f.size, 0));
    if (problem) onProblem(problem);
    const next = [];
    for (const blob of ok) {
      let image = false;
      try { image = !!sniffImage(new Uint8Array(await blob.slice(0, 12).arrayBuffer())); } catch { /* 읽지 못하면 파일로 */ }
      let url = '';
      if (image) { try { url = URL.createObjectURL(blob); urls.current.add(url); } catch { /* 미리보기 없이 */ } }
      next.push({ key: `f${(seq.current += 1)}`, name: blob.name || 'file', blob, size: blob.size, image, url });
    }
    if (next.length) setFiles((cur) => [...cur, ...next].slice(0, limits.count));
  };
  const remove = (key) => setFiles((cur) => cur.filter((f) => (f.key === key ? (drop(f), false) : true)));
  const clear = () => setFiles((cur) => { cur.forEach(drop); return []; });
  return { files, add, remove, clear };
}

/** 첨부한 파일 타일(채널 입력칸과 같은 정사각형 타일·같은 CSS): 그림은 미리보기, 그 밖은 아이콘·이름·크기, 오른쪽 위 [×]. 보내는 중에는 진행 표시를 겹치고 뺄 수 없어요 */
export function AiFileTiles({ files, busy = false, onRemove }) {
  const { t } = useT();
  if (!files.length) return null;
  return (
    <ul className="composer-files">
      {files.map((f) => (
        <li key={f.key} className={`up-tile${f.url ? ' is-image' : ' is-file'}${busy ? ' pending' : ''}`}>
          <span className="up-open" role="img" aria-label={`${f.name} · ${fileSize(f.size)}`}>
            {f.url ? <img className="up-preview" src={f.url} alt="" draggable={false} /> : (
              <>
                <Icon.Doc size={18} />
                <span className="up-name">{f.name}</span>
                <span className="up-meta">{fileSize(f.size)}</span>
              </>
            )}
          </span>
          {busy ? <span className="up-busy" aria-hidden="true"><Spinner small /></span> : (
            <button type="button" className="up-x" onClick={() => onRemove(f.key)} aria-label={t('mobile.aiParts.removeImage', { name: f.name })}><Icon.Close size={12} sw={2} /></button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** 붙인 그림 칩: 작은 미리보기 · 이름 · [×] */
export function AiImageChip({ image, onRemove }) {
  const { t } = useT();
  if (!image) return null;
  return (
    <div className="ai-pick">
      {image.url ? <img src={image.url} alt="" /> : <Icon.Clip size={16} />}
      <span className="up-name">{image.name}</span>
      <button type="button" className="up-x" onClick={onRemove} aria-label={t('mobile.aiParts.removeImage', { name: image.name })}><Icon.Close size={12} sw={2} /></button>
    </div>
  );
}

const NO_FILES = { size: 0, count: 0 };

/**
 * 이 Mac 에서 이 범위의 입력칸에 붙일 수 있는 것(Mac 정보 info.attach → aiState attachFor): { limits: 여러 파일의 한도 또는 null(옛 Mac: 그림 한 장), sid: 그 Mac }.
 * 작업(solo)은 info.attach 가 있는 Mac, 채널의 내 AI(room)는 info.attach.room 도 있는 Mac 만. Mac 이 바뀌거나 다시 켜지면 다시 읽고,
 * Mac 이 잠깐 끊기면(파일 고르기 창·앱 전환) 마지막으로 받은 값을 그대로 써요(attachInfoFor).
 */
function useAttachLimits(remote, mac, kind) {
  const [got, setGot] = useState(null); // { sid, info }
  const sid = mac?.sid || '';
  const gen = remote?.macGen;
  useEffect(() => {
    if (!sid || typeof remote?.info !== 'function') return undefined;
    let live = true;
    // 같은 Mac 이 다시 켜지면(gen) 다시 읽되, 그동안은 받아 둔 값을 그대로 써서 첨부해 둔 파일이 사라지지 않게
    readMacOnce(remote, 'info', () => remote.info()).then((v) => { if (live) setGot({ sid, info: v }); }, () => { /* 읽지 못하면 받아 둔 값 그대로 */ });
    return () => { live = false; };
  }, [remote, sid, gen]);
  const shown = attachInfoFor(got, sid);
  const limits = useMemo(() => attachFor(shown.info, kind), [shown.info, kind]);
  // steer: 일하는 중 지금 보내기를 받는 Mac(info.steer). 옛 Mac 이면 일하는 중 보낸 말은 늘 대기열로
  return { limits, sid: shown.sid, steer: shown.info?.steer === true };
}

/**
 * 내 AI 입력칸: 글과 첨부. 일하는 중에 글이 비어 있으면 보내기 자리가 멈추기 단추가 됩니다.
 * limits(이 Mac 이 이 범위에 여러 파일을 받으면, useAttachLimits): 새 작업 시트와 같은 [파일 첨부]·파일 타일·진행 줄·실패한 파일 이름·다시 시도 때 받은 번호 다시 쓰기.
 * 없으면(옛 Mac) 예전처럼 128KB 이하 그림 하나. macSid: 이 첨부가 가리키는 Mac(실제로 다른 Mac 을 고르면 파일을 비우고 알려요).
 * 실패하면 글·그림을 칸에 되채우고(파일은 칸에 남음) 그 실패 줄과 이어 둬요(store.links): 줄의 [다시 보내기](retryRef)는 그 내용을 받은 번호·같은 묶음으로 다시 보내고,
 * 같은 내용을 칸으로 다시 보내면 그 실패 줄을 지워요(replacesLink → onDropTag).
 * store: 이어 둔 내용·받은 번호의 보관(대화 화면이 실패 줄과 같은 수명의 ScopeFeed.attach 를 넘겨, 입력칸만 다시 그려져도 남게). 없으면 입력칸 안에. 어느 쪽으로 보내든 성공하면 칸에 그대로 남은 같은 글·그림·파일은 비워 같은 말이 두 번 가지 않아요.
 */
export function AiComposer({ disabled, busy, queued = 0, placeholder, onSend, onStop, toast, foot = null, chip = null, limits = null, macSid = '', retryRef = null, onDropTag = null, store: given = null, queueAction = null }) {
  const { t } = useT();
  const [text, setText] = useState('');
  const { image, setImage, pick } = useAiImage((why) => toast(why, 'bad'));
  const attach = useAiFiles(fileRoom(limits, !!image) || NO_FILES, (why) => { haptic('bad'); toast(why, 'bad'); });
  const [filing, setFiling] = useState(null); // 파일을 Mac 에 보내는 중: { n, total, pct }
  // 다시 시도: Mac 이 이미 받아 준 첨부 번호를 파일마다 기억해 다시 올리지 않아요(uploadMemo: 그 Mac 의 것만, 보내면 새로)
  // memo: { sid, batch, ids: Map(첨부 타일 key → 첨부 번호) } · links: 실패 줄의 표(tag) → 이어 둔 내용 { tag, body, typed, list, img }
  const own = useRef(null);
  const store = given || (own.current ||= { links: new Map(), memo: null });
  // 실제로 다른 Mac 을 골랐을 때만 파일을 비우고 알려요. Mac 이 잠깐 끊긴 것(macSid 그대로)은 그대로 둬요
  const owner = useRef('');
  useEffect(() => {
    if (attachReset(owner.current, macSid, limits)) {
      if (attach.files.length && owner.current && owner.current !== macSid) toast(t('mobile.aiParts.filesClearedMac'), 'bad');
      attach.clear();
      store.memo = null;
      forgetMacFiles(store.links); // 파일이 있던 실패 줄은 이어 둔 내용을 지워, [다시 보내기]가 글만 보내지 않고 입력칸에서 다시 보내라고 알려요
    }
    if (macSid) owner.current = macSid;
  }, [macSid, !!limits]); // eslint-disable-line react-hooks/exhaustive-deps
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const input = useRef(null);
  const listRef = useListInput(); // 목록 자동 서식(@app/lib/useListInput.js)
  const setInput = useCallback((el) => { input.current = el; listRef(el); }, [listRef]);
  useAutoGrow(input, text, composerMax); // 대화방 입력칸과 같은 높이 한도
  const over = text.length > TEXT_MAX;
  const canSend = !disabled && !sending && !!text.trim() && !over;
  // 보내기 하나(칸으로 보내기·실패 줄 다시 보내기가 같이 씀). c: { body, typed, list, img }
  const run = async (c) => {
    haptic('tap');
    setSending(true);
    const tag = `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    try {
      const memo = c.list.length ? (store.memo = uploadMemo(store.memo, macSid)) : null;
      const onProgress = ({ file, files, sent, total }) => setFiling({ n: file + 1, total: files, pct: total ? Math.floor((sent * 100) / total) : 100 });
      await onSend(c.body, attachArg({ list: c.list, img: c.img, memo, onProgress }), tag);
      store.memo = null; // 이 범위로 보낸 것이 성공하면 Mac 이 받아 둔 파일을 지우므로(첨부 없는 보내기도) 번호를 잊어요
      // 칸에 그대로 남은 같은 글·그림·파일은 비워요(실패 줄로 다시 보냈을 때 칸의 되채운 것이 또 가지 않게). 그사이 새로 쓴 것은 둬요
      setText((now) => afterSent({ text: now, image: null }, c).text);
      setImage((now) => afterSent({ text: '', image: now }, c).image);
      for (const key of afterSent({ text: '', image: null }, c).remove) attach.remove(key);
    } catch (e) {
      haptic('bad');
      if (e?.code === 'bad_request' && !e?.file) store.memo = null; // Mac 이 받아 둔 번호를 찾지 못함(30분 지남·Mac 다시 켬): 다음엔 다시 올려요
      toast(e?.file ? t('mobile.aiParts.fileSendFailed', { name: e.file, reason: errorText(e) }) : errorText(e), 'bad');
      // 보내지 못했으면(내 AI 를 고르지 않은 대화·Mac 꺼짐 등) 쓴 글과 그림을 칸에 되돌립니다. 그사이 새로 쓴 글이 있으면 덮지 않습니다.
      setText((now) => (now ? now : c.typed));
      // 그림 미리보기 주소는 칸을 비울 때 풀렸으므로 같은 바이트로 다시 만듭니다.
      if (c.img) setImage((now) => {
        if (now) return now;
        let url = '';
        try { url = URL.createObjectURL(new Blob([c.img.bytes])); } catch { /* 미리보기 없이 */ }
        return { ...c.img, url };
      });
      store.links.set(tag, { ...c, tag }); // 이 실패 줄과 이어 둠(파일 타일은 칸에 남아 있어요)
    } finally {
      setSending(false);
      setFiling(null);
    }
  };
  const submit = async () => {
    if (!canSend) return;
    const c = { body: toWire(text).trim(), typed: text, list: limits ? attach.files : [], img: image }; // 글머리표 "• " 는 마크다운 "- " 로
    // 되채운 내용(같은 글·같은 그림·같은 파일)을 칸으로 다시 보내면 이어 둔 실패 줄은 지워요(같은 말이 줄의 [다시 보내기]로 또 가지 않게). 새로 쓴 다른 말이면 줄은 둬요
    for (const l of [...store.links.values()]) if (replacesLink(l, c)) { store.links.delete(l.tag); onDropTag?.(l.tag); }
    // 여러 파일은 다 보낼 때까지 타일에 진행을 겹쳐 두고(뺄 수 없음), 보내면 빼요. 실패하면 그대로 남아 다시 보낼 수 있어요
    setText('');
    setImage(null);
    await run(c);
  };
  // 실패 줄의 [다시 보내기]: 그 줄과 이어 둔 내용(글·그림·파일)을 그대로 다시 보내요. 'send' 보냄 · 'busy' 보내는 중(줄은 그대로) · 'none' 이어 둔 내용 없음(resendStatus)
  const resend = (tag) => {
    const c = store.links.get(tag);
    const status = resendStatus(c, sending);
    if (status !== 'send') return status;
    store.links.delete(tag);
    onDropTag?.(tag);
    run(c);
    return status;
  };
  useEffect(() => {
    if (!retryRef) return undefined;
    retryRef.current = resend;
    return () => { if (retryRef.current === resend) retryRef.current = null; };
  });
  const stop = async () => {
    haptic('tap');
    setStopping(true);
    try { await onStop(); } catch (e) { toast(errorText(e), 'bad'); } finally { setStopping(false); }
  };
  const showStop = busy && !text.trim();
  return (
    <div className={`composer ai-composer${disabled ? ' off' : ''}`}>
      {/* queueAction(새 Mac 이 지금 끼워 넣을 수 있을 때): 첫 대기 요청을 지금 보내는 글자 단추 { label, run } (Mac 입력칸의 ⌘Enter) */}
      {queued > 0 ? <p className="ai-queued">{t('mobile.aiParts.queued', { n: queued })}{queueAction ? <> · <button type="button" className="link-btn" disabled={disabled || !!queueAction.pending} onClick={queueAction.run}>{queueAction.label}</button></> : null}</p> : null}
      {filing ? <p className="ai-queued" role="status">{t('mobile.aiParts.fileSending', filing)}</p> : null}
      {/* 그림 칩은 옛 Mac 의 그림 한 장(새 Mac 이면 [파일 첨부]로 붙여 타일로 보여요. Mac 정보를 받기 전에 붙인 그림은 그대로 함께 보내요) */}
      <AiImageChip image={image} onRemove={() => setImage(null)} />
      {/* Mac 작업 화면 입력칸과 같은 카드: 위에 (첨부한 파일 타일, 채널 입력칸과 같은 자리) 글 칸, 아래 도구 줄 [첨부] · (승인 방식 칩, foot) ……… (플랫폼 칩, chip) · 보내기/멈추기(ui/composer.css) */}
      <div className="composer-card">
        {limits ? <AiFileTiles files={attach.files} busy={sending} onRemove={attach.remove} /> : null}
        <div className="composer-text">
        <textarea
          ref={setInput} className="composer-input" rows={1} value={text} disabled={disabled} placeholder={placeholder}
          aria-label={placeholder} enterKeyHint="enter" maxLength={TEXT_MAX + 1} onChange={(e) => setText(e.target.value)}
          onPaste={(e) => { const pasted = e.clipboardData?.getData('text/plain') || ''; if (pasted && pasteWillCut(e.currentTarget, pasted, TEXT_MAX)) { haptic('bad'); toast(t('mobile.composer.pasteCut', { max: TEXT_MAX }), 'bad'); } }}
        />
        </div>
        <div className="composer-tools">
          <AiAttachButton disabled={disabled || (!!limits && sending)} {...(limits ? { onFiles: attach.add } : { onFile: pick })} />
          {foot}
          <span className="grow" />
          {/* 플랫폼 칩과 보내기(멈추기)는 한 묶음: 한 줄에 다 안 들어가면 둘이 함께 다음 줄 오른쪽으로 내려가요(tasks.css .ai-composer-end) */}
          <span className="ai-composer-end">
            {chip}
            {showStop ? (
              <button type="button" className="composer-send stop" disabled={disabled || stopping} onClick={stop} aria-label={t('ai.chat.stop')}>
                {stopping ? <Spinner small /> : <span className="stop-square" aria-hidden="true" />}
              </button>
            ) : (
              <button type="button" className={`composer-send${canSend ? ' ready' : ''}`} disabled={!canSend} onMouseDown={(e) => e.preventDefault()} onClick={submit} aria-label={t('composer.send')}>
                {sending ? <Spinner small /> : <Icon.Up size={17} sw={2.4} />}
              </button>
            )}
          </span>
        </div>
      </div>
      {over ? <p className="inline-error">{t('mobile.aiParts.tooLong', { n: TEXT_MAX })}</p> : null}
    </div>
  );
}

// ---------- 대화 화면

/**
 * 홈 대화·채널의 내 AI 대화 화면.
 * @param {object} p
 * @param {object} p.scope { kind:'solo', key } · { kind:'room', roomId }
 * @param {string} p.ai claude · codex(모르면 '')
 * @param {React.ReactNode} p.title @param {React.ReactNode} p.sub @param {React.ReactNode} p.intro 기록이 없을 때 첫 안내
 */
// head: 머리 아래 줄(작업 공간 칩) · composer: 입력칸 대신 둘 것(작업 공간이 없을 때 [작업 공간 열기])
// entryExtra(e): 기록 줄 아래에 덧붙일 것(작업 공간의 넘겨받은 요청 줄·[방에 올리기], 3b). 홈 대화는 주지 않아요.
// onRefresh: 당길 때 기록과 함께 다시 읽을 것(작업 공간 정보 등, 실패하면 던짐)
export function AiChat({ room, scope, ai = '', title, sub, intro, placeholder, me, toast, onBack, head = null, composer = null, composeReady = true, entryExtra = null, info = null, composerFoot = null, composerChip = null, infoActions = null, onRefresh = null, onAgent = null }) {
  const { t } = useT();
  const [infoOpen, setInfoOpen] = useState(false);
  const [review, setReview] = useState(null); // 변경 사항 시트 열림 { scope, paths, n }(Review.jsx)
  const openReview = useCallback((r) => { setInfoOpen(false); setReview({ scope: 'uncommitted', ...r, n: Date.now() }); }, []);
  const remote = room.remote;
  const { macs, mac, off } = useMacs(remote);
  const attach = useAttachLimits(remote, mac, scope.kind); // 이 Mac 이 이 입력칸에 여러 파일을 받는지(옛 Mac 은 그림 한 장)
  const composerRetry = useRef(null); // 입력칸이 이어 둔 실패 줄을 다시 보내는 함수(AiComposer resend)
  const { data: limits, refresh: refreshLimits } = useLimitsRefresh(room, mac?.sid || '', !!mac && !off); // 이 에이전트의 사용 한도(한도를 모르는 에이전트는 정보 시트에만 "볼 수 없어요")
  const limit = platformOf(limits, ai);
  const s = useAiScope({ room, remote, scope });
  // 그릴 기록: 차례 사이 편집 줄은 다음 답의 바뀐 파일 줄에 합치거나 회색 한 줄로 묶어요(설계 agent-activity D2, 저장은 그대로)
  // 일하는 중에 끼워 넣은 내 말은 보낸 자리(그때까지 한 일 다음)에(@app/lib/steerOrder.js, Mac 과 같음). 도는 차례의 것은 진행 칸 사이에(steered).
  const liveSid = s.live.on ? s.live.streamId || null : null;
  const { rows, live: steered } = useMemo(() => placeSteers(foldBgEdits(s.entries), { liveStreamId: liveSid }), [s.entries, liveSid]);
  // 입력칸 위 상태 줄의 작업 시트(대화 안 "‘X’ 끝남" 줄도 열어요) · 끝남 글은 내 마지막 말 뒤에 끝난 작업만
  const [tasksOpen, setTasksOpen] = useState(false);
  const openTasks = useMemo(() => (s.extra.tasks.length ? () => setTasksOpen(true) : null), [s.extra.tasks.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const lastMeAt = useMemo(() => { for (let i = s.entries.length - 1; i >= 0; i--) if (s.entries[i].type === 'me' && !s.entries[i].compact) return Date.parse(s.entries[i].at || '') || 0; return 0; }, [s.entries]); // 대화 요약본은 내 요청이 아님
  const approvals = useContext(ApprovalContext);
  const dock = useDock(approvals, scope, s.live.parts); // 기다리는 승인·질문·계획은 입력칸 위 칸에 모음
  const scroller = useRef(null);
  const nearBottom = useRef(true);
  const keepFrom = useRef(null);
  const [older, setOlder] = useState(false);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (keepFrom.current !== null) { el.scrollTop = el.scrollHeight - keepFrom.current; keepFrom.current = null; return; }
    if (nearBottom.current) el.scrollTop = el.scrollHeight;
  }, [s.entries, s.live, s.activity, s.notice]);
  useEffect(() => {
    const keep = () => { const el = scroller.current; if (el && nearBottom.current) el.scrollTop = el.scrollHeight; };
    window.addEventListener('resize', keep);
    // 입력칸 위 칸(상태 줄·승인 칸·할 일 줄)이 생기거나 접혀 기록 칸 크기만 바뀌어도 맨 아래를 지켜요(설계 agent-activity P7)
    const ro = typeof ResizeObserver === 'function' && scroller.current ? new ResizeObserver(keep) : null;
    ro?.observe(scroller.current);
    return () => { window.removeEventListener('resize', keep); ro?.disconnect(); };
  }, []);

  const loadOlder = async () => {
    if (older || !s.cursor) return;
    setOlder(true);
    const el = scroller.current;
    try {
      keepFrom.current = el ? el.scrollHeight - el.scrollTop : null;
      if (!(await s.loadOlder())) keepFrom.current = null;
    } catch (e) {
      keepFrom.current = null;
      toast(errorText(e), 'bad');
    } finally {
      setOlder(false);
    }
  };
  // 맨 아래에서 조금만 올라와도 둥근 '맨 아래로' 단추(Mac 에이전트 화면과 같은 기준, lib/toBottom.js)
  const [away, setAway] = useState(false);
  const onScroll = (e) => {
    const el = e.currentTarget;
    nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    const isAway = awayFromBottom(el);
    if (isAway !== away) setAway(isAway);
    if (el.scrollTop < 160) loadOlder();
  };
  const toBottom = () => {
    const el = scroller.current;
    if (!el) return;
    haptic('tap');
    nearBottom.current = true;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };
  // att: 옛 그림 한 장 또는 여러 파일(AiComposer), aiFeed.send 가 둘 다 받아요
  const send = async (text, att, tag) => {
    nearBottom.current = true;
    return s.send(text, att, tag);
  };
  // 지금 끼워 넣을 수 있는지(Mac 의 info.steer 이고 일하는 중일 때 범위 상태 extra.steer): 'now' 지금 하는 일에 · 'plan' Codex 계획 카드에 고칠 점으로 · '' 끝난 뒤 보내요(옛 Mac·ACP·검토 등)
  const steerMode = attach.steer && s.busy ? s.extra.steer || '' : '';
  // 승인·질문 카드에 답을 기다리는 동안 끼워 넣었으면 그때 떠 있던 카드 번호들: 그 카드 밑에 "답한 뒤 에이전트가 봐요" 한 줄(Mac 과 같음)
  const [steerNote, setSteerNote] = useState(null);
  const noteSteered = () => { if (steerMode === 'now' && dock.list.length) setSteerNote(new Set(dock.list.map((d) => d.id))); };
  // 입력칸의 보내기: 일하는 중이고 끼워 넣을 수 있으면 첨부 없는 글은 지금 하는 일에 넣어요(Mac 입력칸의 보내기 단추·⌘Enter 와 같음). 못 넣으면 대기열로 가고 알려요.
  const composerSend = async (text, att, tag) => {
    const now = !!steerMode && !att;
    const r = await send(text, now ? { now: true } : att, tag);
    if (!now) return;
    if (r?.steered) noteSteered();
    else if (!r?.idle) toast(t('ai.steerFallback')); // idle: 차례가 막 끝나 Mac 이 바로 보냈어요(Mac 입력칸처럼 알리지 않음)
  };
  // [지금 보내기]는 보내는 동안 막아요(빨리 두 번 눌러 대기 요청 두 개가 끼워 넣어지지 않게, Mac 도 본 번호로 한 번 더 확인)
  const [promoting, setPromoting] = useState(false);
  const promotingRef = useRef(false);
  // 첫 대기 요청을 지금 넣을 수 있는지는 Mac 대기 줄과 같은 판단(steerFits): 대기 중에 플랫폼을 바꾼 요청이면 처음부터 [지금 보내기] 없이 "차례를 기다려요"만
  const queueFits = s.queueSteer && steerFits({ canSteer: true, steerAi: s.queueAi }, s.extra);
  const queueAction = steerMode && queueFits ? {
    label: t(steerMode === 'plan' ? 'mobile.aiParts.sendQueuedPlan' : 'mobile.aiParts.sendQueuedNow'),
    pending: promoting,
    run: async () => {
      if (promotingRef.current) return;
      promotingRef.current = true;
      setPromoting(true);
      haptic('tap');
      nearBottom.current = true;
      try {
        const r = await s.steerQueued();
        if (r.steered) noteSteered();
        else if (!r.changed) toast(t('ai.chat.queuedBusy')); // changed: 그사이 첫 요청이 바뀜(새 대기 줄이 와요)
      } catch (e) { toast(errorText(e), 'bad'); } finally { promotingRef.current = false; setPromoting(false); }
    },
  } : null;
  const shownPlaceholder = !s.busy ? placeholder : steerMode === 'plan' ? t('mobile.aiParts.planFeedback') : steerMode ? placeholder : t('ai.chat.busyAfter');
  // 실패 줄의 [다시 보내기]: 입력칸이 보낸 줄(tag)이면 그 글·첨부를 함께(받은 번호·같은 묶음), 표 없는 옛 줄만 예전처럼 글만(retryAction)
  const retry = (e) => {
    const action = retryAction(e.tag, e.tag ? composerRetry.current?.(e.tag) : undefined);
    if (action === 'done') return;
    if (action === 'busy') { toast(t('chat.sendingBody')); return; } // 보내는 중: 줄은 그대로 두고 끝나면 다시 누르게
    if (action === 'later') { toast(t('mobile.aiParts.resendLater'), 'bad'); return; } // 입력칸이 없음(작업 공간 열기 등): 이어 둔 내용은 남아 있어요
    if (action === 'missing') { toast(t('mobile.aiParts.resendFromComposer'), 'bad'); return; } // 글만 보내 파일이 말없이 빠지지 않게
    s.drop(e.id);
    send(e.text).catch((err) => toast(errorText(err), 'bad'));
  };

  const offline = !mac || off;
  // 보조 에이전트 상세 화면(설계 agent-activity P4): 대화 위에 밀어 넣고, 그 화면이 읽을 이 대화의 지금 모습을 적어 둬요(agentOpen.js).
  useEffect(() => { rememberScope(scope, { entries: s.entries, parts: s.live.parts, tasks: s.extra.tasks, skew: s.skew, send, ready: !offline, stopTask: s.noTaskStop ? null : s.stopTask }); });
  const openAgent = useMemo(() => (onAgent && remote?.tasks?.log ? (ref) => { haptic('select'); setTasksOpen(false); onAgent(ref, scope); } : null), [onAgent, remote, scopeKeyOf(scope)]); // eslint-disable-line react-hooks/exhaustive-deps
  // 아래 끝(최신 끝)에서 위로 밀어 올리면 새로고침(U-119, 방·스레드와 같은 edge 'bottom'): 기록·진행을 다시 받고, 화면이 준 것(onRefresh)도 함께.
  // 실패(기록을 읽지 못함·당기기 실패)는 대화 안에 줄을 그리지 않고 앱 맨 위 안내 띠로 알려요(↻ = 다시 읽기).
  const pull = usePull(() => Promise.all([s.reload(), onRefresh ? onRefresh() : null]), { edge: 'bottom' });
  // 읽지 못한 까닭은 본문 상자 대신 앱 맨 위 안내 띠 하나(↻ = 다시 읽기, B9). Mac 이 꺼져 있으면 위 Mac 띠가 이미 알려요
  useScreenFail(s.problem && !offline ? s.problem : '', s.load);
  // 할 일이 하나뿐인 정보 시트(작업 공간: '변경 사항 검토' 한 줄)는 ⋯ 대신 그 단추를 바로 둬요(U-124).
  const onlyReview = !info && !infoActions;
  const empty = !s.loading && !s.problem && !s.entries.length && !s.live.on && !s.live.parts.length;
  // 상태 줄의 지금 차례 글: 일하는 중이면 시계, 승인·질문의 답을 기다리면 그 글(승인 칸에 카드가 있으면 카드가 곧 표시라 두지 않음, LiveText 와 같은 규칙)
  const liveWaiting = dock.list.length > 0 || waitsForMe(s.live.parts);
  const liveShown = s.live.on && !(liveWaiting && dock.list.length > 0);
  const liveNote = useLiveNote(scopeKeyOf(scope), s.live.on, s.loading);
  return (
    <DockProvider value={dock.ctx}>
    <ReviewContext.Provider value={openReview}>
    <TaskBoard tasks={s.extra.tasks} skew={s.skew} heardAt={s.heardAt} idle={!s.live}>
    <TasksOpen.Provider value={openTasks}>
    <AgentOpen.Provider value={openAgent}>
    <BoardList.Provider value={s.extra.tasks}>
    <div className="screen ai-screen">
      <Header title={title} sub={sub} onBack={onBack} right={onlyReview
        ? <IconButton icon="Doc" label={t('review.open')} onClick={() => openReview({ scope: 'uncommitted' })} />
        : <IconButton icon="More" label={t('session.info.title')} onClick={() => setInfoOpen(true)} />} />
      <Sheet open={infoOpen} onClose={() => setInfoOpen(false)} title={t('session.info.title')}>
        {/* 위: 이 작업이 무엇인지(카드로 묶은 사실), 아래: 할 수 있는 일. 사실 줄이 동작 줄 밑에 구분 없이 붙어 있던 것(2026-12-14 소유자 지적) */}
        {info ? (
          <dl className="ai-facts ai-facts-card">
            {info.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
            {limit ? <div><dt>{t('ai.chat.limits')}</dt><dd>{summaryLine(limit).replace(`${limit.name} · `, '')}</dd></div> : null}
          </dl>
        ) : null}
        {/* 변경 사항 검토는 문서 아이콘(이름 바꾸기의 연필과 겹치지 않게) */}
        <SheetAction icon="Doc" onClick={() => openReview({ scope: 'uncommitted' })}>{t('review.open')}</SheetAction>
        {infoActions ? <><hr className="sheet-sep" />{infoActions(() => setInfoOpen(false))}</> : null}
      </Sheet>
      <ReviewSheet req={review} onClose={() => setReview(null)} remote={remote} scope={scope} send={send} ready={!offline} toast={toast} />
      <MacPick remote={remote} macs={macs} mac={mac} />
      <MacBanner remote={remote} macs={macs} mac={mac} off={off} />
      {/* 사용 한도 줄은 Mac 처럼 경고 구간에 들었을 때만(평소에는 정보 시트에서 봄). 대화 위 띠가 늘 두 줄로 붙어 있던 것(최종 검토 S15) */}
      {limit && warnLine(limit, limits?.warnAt) ? <LimitNote data={limits} ai={ai} className="ai-limit" onRefresh={refreshLimits} /> : null}
      {head}
      <div className="msg-area">
        <p className="sr-only" aria-live="polite">{liveNote}</p>
        <div className="scroll messages ai-thread" ref={scroller} onScroll={onScroll} {...pull.bind}>
          {offline && !s.entries.length && !s.loading ? <p className="sec-empty">{t('mobile.aiHome.whenMacOn')}</p> : null}
          {s.loading && !offline ? <Skeleton rows={4} kind="messages" /> : null}
          {s.cursor ? <div className="older" aria-live="polite"><LoadingLine active={older} text={t('mobile.aiParts.older')} idle={<button type="button" className="link-btn" onClick={loadOlder}>{t('mobile.aiParts.olderIdle')}</button>} /></div> : null}
          {empty ? <div className="ai-intro">{intro}</div> : null}
          {rows.map((e) => <AiEntry key={e.id} e={e} ai={ai} me={me} onRetry={composeReady && !offline ? retry : null} onDrop={s.drop} extra={entryExtra} toast={toast} />)}
          <LiveCard ai={ai} scope={scope} live={s.live} activity={s.activity} me={me} steered={steered} strip={liveShown} waiting={liveWaiting} toast={toast} />
          {s.notice ? <p className="inline-error" role="alert"><Icon.Info size={16} /> {s.notice}</p> : null}
          {pull.indicator}
        </div>
        {away ? <button type="button" className="to-bottom" onClick={toBottom} aria-label={t('mobile.room.toBottom')}><Icon.Down size={18} /></button> : null}
      </div>
      <AiDock dock={dock} approvals={approvals} note={steerNote && dock.current && steerNote.has(dock.current.id) ? t('ai.chat.steerAfterAnswer') : ''} />
      {s.live.on ? <TodoStrip parts={s.live.parts} /> : null}
      {/* 백그라운드 작업판과 한도 기다림(설계 agent-visibility 3.5·4.6): 한도 기다림이 있으면 그 카드가 작업판 자리(도는 작업이 있으면 함께) */}
      {s.extra.wait ? <LimitCard wait={s.extra.wait} skew={s.skew} onAction={s.noLimitAction ? null : (a) => s.limitAction(a)} toast={toast} /> : null}
      {/* 상태 줄 하나(설계 agent-activity P2): 지금 차례 + 백그라운드 작업판. 한도 기다림 카드가 있으면 도는 작업이 있을 때만 작업판을 함께 셉니다. */}
      <StatusStrip live={liveShown ? <LiveText key={s.live.streamId} since={s.live.since} waiting={liveWaiting} parts={s.live.parts} dockIds={dock.ctx.ids} activity={s.activity} /> : null} waiting={liveWaiting}
        tasks={!s.extra.wait || s.extra.wait.state === 'running' || s.extra.tasks.some((x) => ['running', 'waiting', 'paused'].includes(x.state) && !x.fg) ? s.extra.tasks : NO_TASKS}
        skew={s.skew} since={lastMeAt} scope={typeof scope === 'object' ? JSON.stringify(scope) : String(scope)} open={tasksOpen} onOpen={setTasksOpen} onStop={s.noTaskStop ? null : (x) => s.stopTask(x.id)} toast={toast} />
      {(typeof composer === 'function' ? composer({ hasLog: s.entries.length > 0 }) : composer) || <AiComposer disabled={offline || !composeReady} busy={s.busy} queued={s.queued} queueAction={queueAction} placeholder={shownPlaceholder} onSend={composerSend} onStop={s.stop} toast={toast} foot={composerFoot} chip={composerChip} limits={attach.limits} macSid={attach.sid} retryRef={composerRetry} onDropTag={s.dropTag} store={s.attachStore} />}
    </div>
    </BoardList.Provider>
    </AgentOpen.Provider>
    </TasksOpen.Provider>
    </TaskBoard>
    </ReviewContext.Provider>
    </DockProvider>
  );
}
