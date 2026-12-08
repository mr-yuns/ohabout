// 홈 대화(내 AI)·채널 AI 화면이 함께 쓰는 부품. 실행은 내 Mac이 하고(room.remote, docs/remote-ai.md 6절), 폰은 보내고·실시간으로 보고·멈춥니다.
//   useMacs        내 Mac 목록과 지금 보낼 Mac(켜짐·꺼짐이 바뀌면 다시 그림)
//   useAiScope     한 범위(홈 대화·채널의 내 AI)의 기록·진행·도구 활동(aiFeed.js 의 ScopeFeed: 'stale' 이면 다시 watch,
//                  앱이 앞에 오거나 Mac이 다시 켜지면 다시 구독, 오래 열어 두면 Mac이 잊기 전에 다시 지켜봄)
//   MacBanner      "내 Mac이 꺼져 있어요" 띠 · MacPick: Mac이 여러 대면 고르기
//   AiChat         대화 화면(내 말 말풍선·AI 답 카드·실시간 글·도구 한 줄·멈추기·지난 대화 위로 불러오기·작은 그림 첨부)
import React, { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Markdown } from '@app/lib/markdown.jsx';
import { activityLine, clock } from '@app/lib/format.js';
import { toWire } from '@app/lib/listInput.js';
import { nestParts, questionAnswer, QUESTION_STATE_LABEL, runSummary, toolMeta } from '@app/lib/aiParts.js';
import { useListInput } from '@app/lib/useListInput.js';
import AgentIcon from '@app/components/AgentIcon.jsx';
import { agentIconOf } from '@app/lib/agentCatalog.js';
import { Choice, Empty, ErrorState, Header, Icon, IconButton, LoadingLine, Section, Sheet, Skeleton, Spinner, composerMax, errorText, haptic, pasteWillCut, useAutoGrow, useRoom } from './parts.jsx';
import { ApprovalCard, ApprovalContext } from './Approvals.jsx';
import ImageViewer from './ImageViewer.jsx';
import { useT } from '@app/lib/i18n.jsx';
import { createI18n, t as tNow } from '@core/i18n/index.mjs';
import { switchLine } from '@core/workspaceSwitch.mjs';
import { aiName, approvalSubject, imageProblem, liveText } from './aiState.js';
import { ScopeFeed } from './aiFeed.js';
import { GRACE_MS } from './connNotice.js';
import { LimitNote, useLimits } from './AiLimits.jsx';
import { platformOf, summaryLine } from './aiLimits.js';

const TEXT_MAX = 20000;
// 끝난 진행 요약(note): 폰이 만든 것은 noteBad 로 알리고, Mac 이 보낸 것(Mac 언어)은 꼬리 낱말로 알아봐요(ko·en 둘 다, 옛 패턴 포함).
let badWords = null; // 모듈이 뜰 때가 아니라 처음 쓸 때 한 번 만들어요(언어와 상관없이 ko·en 둘)
const NOTE_BAD_WORDS = () => (badWords ||= ['ko', 'en'].flatMap((l) => ['error', 'denied', 'stopped'].map((k) => createI18n(l).t(`ai.tail.${k}`, { n: '\u0001' }).replace('\u0001', '').trim())));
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
      {pickedOff ? <button type="button" className="btn small" onClick={() => setPick(true)}>{t('bots.st.otherMac')}</button> : null}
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
 * 에이전트 탭 본문의 빈 화면: Mac이 없거나 꺼져 있으면 무엇이 없는지 한 문장으로 알리고, 할 수 있는 일이 있을 때만 단추 하나를 둡니다.
 * (대화 화면은 입력칸 위에 띠(MacBanner)로 알립니다. 탭은 본문 전체가 비므로 띠 대신 빈 화면으로 씁니다.)
 */
function MacEmpty({ remote, macs, mac, off }) {
  const { t } = useT();
  const [pick, setPick] = useState(false);
  const pickedOff = !off && !mac && remote.picked && macs.some((m) => m.online);
  const name = macs.find((m) => m.sid === remote.picked)?.device || 'Mac';
  const [title, text] = off ? [t('mobile.aiParts.offTitle'), t('mobile.aiParts.macSetting')]
    : pickedOff ? [t('mobile.aiParts.pickedOff', { name }), t('mobile.aiParts.otherOn')]
      : !macs.length ? [t('mobile.aiParts.noMacTitle'), t('mobile.aiParts.noMacSub')]
        : [t('mobile.aiParts.macClosedTitle'), t('mobile.aiParts.macClosedSub')];
  const action = pickedOff ? <button type="button" className="btn" onClick={() => { haptic('tap'); setPick(true); }}>{t('mobile.aiParts.pickOther')}</button> : null;
  return (
    <>
      <Empty icon="Laptop" title={title} action={action}>{text}</Empty>
      <MacSheet open={pick} remote={remote} macs={macs} onClose={() => setPick(false)} />
    </>
  );
}

/** 에이전트 탭 본문: Mac이 없거나 꺼져 있을 때만 빈 화면으로 알립니다. 켜져 있으면 연결 상태는 머리줄의 MacChip 이 맡아요. */
export function MacConnection({ remote, macs, mac, off = false }) {
  if (!mac || off) return <MacEmpty remote={remote} macs={macs} mac={mac} off={off} />;
  return null;
}

/**
 * 에이전트 탭 머리줄 왼쪽: 초록 점 + 보낼 Mac 이름. 본문에 따로 두던 "실행할 Mac · 연결됨" 줄을 대신해요.
 * Mac이 두 대 이상이면 눌러서 보낼 Mac을 고르고(꺾쇠 표시), 한 대뿐이면 상태만 보여요.
 */
export function MacChip({ remote, macs, mac, off = false }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const on = !!mac && !off;
  const name = off ? t('mobile.aiParts.phoneOff') : mac ? (mac.device || t('mobile.aiParts.myMac')) : macs.length ? t('mobile.aiParts.macOffShort') : t('mobile.aiParts.noMacShort');
  const status = t(on ? 'bots.connStatus.ok' : 'chat.fmt.notConnected');
  const inner = <><span className={`mac-dot${on ? ' on' : ''}`} aria-hidden="true" /><span className="mac-chip-name">{name}</span></>;
  if (macs.length < 2) return <span className="mac-chip" role="status" aria-label={t('mobile.aiParts.chipAria', { name, status })}>{inner}<Icon.Down size={14} /></span>;
  return (
    <>
      <button type="button" className="mac-chip" onClick={() => { haptic('tap'); setOpen(true); }} aria-label={t('mobile.aiParts.chipAriaChange', { name, status })}>
        {inner}<Icon.Down size={14} />
      </button>
      <MacSheet open={open} remote={remote} macs={macs} onClose={() => setOpen(false)} />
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
  return { ...state, busy: state.live.on || !!state.activity, load: feed.load, loadOlder: feed.loadOlder, send: feed.send, stop: feed.stopRun, drop: feed.drop };
}

// ---------- 기록 줄과 진행 칸

// AI 답의 머리 줄 앞 표시: Mac 과 같은 플랫폼 로고(16px)를 이름 앞에 둡니다. 답은 카드 없이 본문 폭 그대로 씁니다(Mac 의 내 AI 답과 같은 모양).
function AiAvatar({ ai }) {
  return <span className="ai-mark" aria-hidden="true"><AgentIcon icon={agentIconOf(ai)} label={aiName(ai)} size={16} /></span>;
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

/** 기록 한 줄: 내 말은 오른쪽 말풍선, AI 답은 카드, 오류는 빨간 카드, 세션·셸 알림은 가운데 작은 줄 */
export const AiEntry = React.memo(function AiEntry({ e, ai, me, onRetry, onDrop, extra = null }) {
  const { t } = useT();
  const when = e.at ? clock(e.at) : '';
  if (e.type === 'me') {
    return (
      <div className={`ai-row me${e.failed ? ' failed' : ''}`}>
        <div className="ai-bubble selectable">
          <Files files={e.files} />
          <span className="ai-bubble-text">{e.text}</span>
          {e.cut ? <span className="ai-cut">{t('mobile.aiParts.cut')}</span> : null}
        </div>
        <span className="ai-meta">
          {e.failed ? <><Icon.Info size={13} /> {t('mobile.aiParts.failedSend', { reason: e.failed })}</> : e.local && !e.sent ? <><Spinner small /> {t('chat.msg.pending.sending')}</> : when}
        </span>
        {extra ? extra(e) : null}
        {e.failed ? (
          <span className="ai-retry">
            <button type="button" className="link-btn" onClick={() => onRetry(e)}>{t('home.svc.resend')}</button>
            <button type="button" className="link-btn quiet" onClick={() => onDrop(e.id)}>{t('home.memo.remove')}</button>
          </span>
        ) : null}
      </div>
    );
  }
  if (e.type === 'ai') {
    return (
      <div className="ai-row ai">
        <div className="ai-card">
          <div className="ai-head"><AiAvatar ai={ai} /><b>{aiName(ai)}</b>{when ? <time>{when}</time> : null}</div>
          {e.note ? <p className="ai-note">{noteBad(e) ? <Icon.Info size={13} className="ai-tool-bad" /> : <Icon.Check size={13} className="ai-tool-ok" />} {e.note}</p> : null}
          <Markdown html text={e.text} names={[]} me={me?.name} />
          {e.cut ? <p className="ai-cut">{t('mobile.aiParts.longCut')}</p> : null}
          {e.stopped ? <p className="ai-tag-line">{t('ai.status.stopped')}</p> : e.partial ? <p className="ai-tag-line">{t('mobile.aiParts.partial')}</p> : null}
          {e.changed ? <p className="ai-tag-line">{t('mobile.aiParts.changedFiles', { n: e.changed })}</p> : null}
          <ToolImages refs={e.images} />
          {(e.questions || []).map((q) => <QuestionCard key={q.id} p={q} />)}
          {(e.notices || []).map((n, i) => <p key={i} className={`ai-notice ${n.tone}`}>{n.text}</p>)}
          {extra ? extra(e) : null}
        </div>
      </div>
    );
  }
  if (e.type === 'error' && e.stopped) {
    // 내가 멈춘 것은 오류가 아니라 Mac 처럼 회색 안내로, 멈추기 전까지 쓴 답(said)과 한 일 요약(note)은 그대로 둡니다.
    return (
      <div className="ai-row ai">
        <div className="ai-card">
          <div className="ai-head"><AiAvatar ai={ai} /><b>{aiName(ai)}</b>{when ? <time>{when}</time> : null}</div>
          {e.note ? <p className="ai-note"><Icon.Tool size={13} /> {e.note}</p> : null}
          {e.said ? <Markdown html text={e.said} names={[]} me={me?.name} /> : null}
          <p className="ai-stop-line"><Icon.Info size={13} /> {e.text || t('mobile.aiParts.stopDefault')}</p>
        </div>
      </div>
    );
  }
  if (e.type === 'error') {
    return (
      <div className="ai-row ai">
        <div className="ai-card danger" role="alert"><p className="ai-err"><Icon.Info size={15} />{e.text || t('mobile.aiState.runFailed')}</p></div>
      </div>
    );
  }
  if (e.type === 'session' && e.wsSwitch) return <div className="msg-system"><span>{switchLine({ name: e.wsSwitch.name || aiName(e.wsSwitch.to), count: e.wsSwitch.count }, t)}</span></div>;
  return <div className="msg-system"><span>{e.text}</span></div>;
});

// 실행 중인 도구는 강조색 스피너(Mac 도구 줄과 같은 색 뜻: 'AI가 일하는 중'). 승인을 기다리는 동안은 멈춰 나를 기다리므로
// Mac 과 같은 멈춘 시계(waiting)로 그려요(원칙 8절 시간 표 "승인 기다림: 정지", 최종 검토 G4).
const STATUS_ICON = (s, t) => (s === 'waiting' ? <Icon.Clock size={14} className="ai-tool-wait" role="img" aria-hidden={false} aria-label={t('ai.parts.awaiting')} /> : s === 'running' ? <Spinner small accent /> : s === 'error' || s === 'denied' ? <Icon.Info size={14} className="ai-tool-bad" /> : s === 'stopped' ? <Icon.Info size={14} /> : <Icon.Check size={14} className="ai-tool-ok" />);
const shownStatus = (status, waiting) => (waiting && status === 'running' ? 'waiting' : status);

/**
 * 도구 활동 한 줄: Mac 의 접은 줄과 같은 요약(@app/lib/aiParts.js 의 runSummary). 끝났으면 "명령 2개 실행함 · 파일 3개 읽음",
 * 하는 중이면 "명령을 실행하는 중 · npm test", 실패·거절·멈춤은 뒤에 따로. 보조 AI 안에서 한 일은 Mac 처럼 세지 않습니다. 누르면 모두 펼침
 */
export function ToolLine({ parts, waiting = false }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const tools = parts.filter((p) => p.kind === 'tool' || p.kind === 'diff');
  if (!tools.length) return null;
  const s = runSummary(nestParts(tools).top);
  return (
    <div className="ai-tools">
      <button type="button" className="ai-tool-line" aria-expanded={open} onClick={() => { haptic('select'); setOpen(!open); }}>
        {STATUS_ICON(shownStatus(s.status, waiting), t)}
        <span className="ai-tool-label">{s.label}</span>
        {s.target ? <span className="ai-tool-target">{s.target}</span> : null}
        {s.tail.map((t) => <span key={t.status} className={`ai-tool-count ${t.status}`}>{t.text}</span>)}
        <Icon.Chevron open={open} size={13} />
      </button>
      {open ? (
        <ul className="ai-tool-list">
          {tools.map((p) => (
            <li key={p.id}>
              {STATUS_ICON(shownStatus(p.status, waiting), t)}
              <span className="ai-tool-label">{p.kind === 'diff' ? (p.created ? t('mobile.aiState.fileCreate') : t('chat.approval.tools.edit')) : p.label || p.tool}</span>
              <span className="ai-tool-target">{p.kind === 'diff' ? p.file : p.target}</span>
              {p.kind === 'diff' ? <span className="ai-diff-n"><span className="add">+{p.added}</span> <span className="del">−{p.removed}</span></span> : null}
              {toolMeta(p) ? <span className={`ai-tool-count${Number.isInteger(p.exit) && p.exit !== 0 ? ' error' : ''}`}>{toolMeta(p)}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      <ToolImages refs={tools.flatMap((p) => p.images || [])} />
    </div>
  );
}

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
 * 지금 진행 칸: 실시간 글, 생각 중, 도구 한 줄, 할 일, 알림, 승인 대기.
 * 움직이는 표시는 한 번에 하나만 둬요(Mac 과 같은 규칙, docs/design/principles.md 8절):
 * ① 실행 중인 도구 줄이 있으면 그 줄의 강조색 스피너만 ② 없고 생각 중이면 반짝 글씨 "생각하는 중"만
 * ③ 둘 다 아니면 맨 아래 진행 줄을 반짝 글씨로. 답 글이 흐르는 동안은 자라는 글이 곧 표시라 따로 두지 않아요.
 */
export function LiveCard({ ai, scope = null, live, activity, me }) {
  const { t } = useT();
  const seenApprovals = useRef(new Set()); // 이 진행 칸에서 승인 목록에 한 번이라도 있었던 요청
  const approvals = useContext(ApprovalContext);
  const parts = live.parts;
  const text = liveText(parts);
  const waiting = parts.filter((p) => p.kind === 'approval' && p.state === 'pending');
  const runningTool = parts.some((p) => (p.kind === 'tool' || p.kind === 'diff') && p.status === 'running');
  const thinking = !runningTool && !text && !waiting.length && parts.some((p) => p.kind === 'thinking' && !p.done);
  const todo = [...parts].reverse().find((p) => p.kind === 'todo');
  const notices = parts.filter((p) => p.kind === 'notice');
  if (!live.on && !parts.length && !activity) return null;
  return (
    <div className="ai-row ai live" aria-live="polite">
      <div className="ai-card">
        <div className="ai-head"><AiAvatar ai={ai} /><b>{aiName(ai)}</b></div>
        {text ? <Markdown html text={text} names={[]} me={me?.name} streaming={live.on} /> : thinking ? <p className="ai-thinking"><span className="ai-shimmer">{t('ai.thinking.now')}</span></p> : null}
        <ToolLine parts={parts} waiting={waiting.length > 0} />
        {todo?.items?.length ? (
          <ul className="ai-todo" aria-label={t('mobile.aiParts.todoAria', { done: todo.items.filter((i) => i.status === 'done').length, total: todo.items.length })}>
            {todo.items.map((i, n) => <li key={n} className={i.status}>{i.status === 'done' ? <Icon.Check size={13} /> : i.status === 'in_progress' ? <span className="ai-todo-dot now" /> : <span className="ai-todo-dot" />}<span>{i.text}</span></li>)}
          </ul>
        ) : null}
        {parts.filter((p) => p.kind === 'question').map((q) => <QuestionCard key={q.id} p={q} />)}
        {notices.map((n) => <p key={n.id} className={`ai-notice ${n.tone || ''}`}>{n.text}</p>)}
        {waiting.map((w) => {
          const full = approvals.list?.find((x) => x.id === w.approvalId);
          if (full) seenApprovals.current.add(w.approvalId);
          // 목록에 있다가 빠진 요청은 방금 답한 것: Mac 이 진행 칸을 고칠 때까지 잠깐 남는 '기다림'을 다시 그리지 않아요
          // (시트를 닫는 순간 대체 카드가 번쩍 비치던 것). 목록이 아직 모르는 요청만 대체 줄로 보여요.
          if (!full && seenApprovals.current.has(w.approvalId)) return null;
          return full ? <React.Fragment key={w.id}><ApprovalCard a={full} onRespond={approvals.respond} onOpen={approvals.open} /><p className="ai-wait-line"><Icon.Clock size={14} />{t('ai.parts.awaiting')}</p></React.Fragment> : (
          <div key={w.id} className="ai-wait">
            <Icon.Shield size={16} />
            <span className="ai-wait-text"><b>{t('chat.turn.aiWaitApproval', { subject: approvalSubject({ ai, scope }) })}</b><span>{w.summary || w.tool}</span></span>
            <button type="button" className="btn small primary" onClick={() => approvals.open(w.approvalId)}>{t('common.ok')}</button>
          </div>
          );
        })}
        {/* 진행 줄은 한 단계만 "~하는 중"(엔진이 알린 단계가 있으면 그것만, 없으면 요청 이름). 두 문장을 이어 붙이지 않아요(G4).
            승인을 기다리는 동안은 승인 카드가 곧 표시라 반짝 글씨를 두지 않아요(한 자리에 표시 하나). */}
        {activity && !runningTool && !thinking && !waiting.length ? <p className="ai-activity"><span className="ai-shimmer">{activityLine(activity)}</span></p> : null}
      </div>
    </div>
  );
}

// ---------- 입력칸

/** 내 AI 입력칸: 글과 128KB 이하의 그림 하나. 일하는 중에 글이 비어 있으면 보내기 자리가 멈추기 단추가 됩니다. */
export function AiComposer({ disabled, busy, queued = 0, placeholder, onSend, onStop, toast }) {
  const { t } = useT();
  const [text, setText] = useState('');
  const [image, setImage] = useState(null); // { name, bytes, url }
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const input = useRef(null);
  const picker = useRef(null);
  const listRef = useListInput(); // 목록 자동 서식(@app/lib/useListInput.js)
  const setInput = useCallback((el) => { input.current = el; listRef(el); }, [listRef]);
  useAutoGrow(input, text, composerMax); // 대화방 입력칸과 같은 높이 한도
  useEffect(() => () => { if (image?.url) URL.revokeObjectURL(image.url); }, [image]);

  const pick = async (file) => {
    const why = imageProblem(file);
    if (why) { toast(why, 'bad'); return; }
    const bytes = new Uint8Array(await file.arrayBuffer());
    let url = '';
    try { url = URL.createObjectURL(file); } catch { /* 미리보기 없이 */ }
    setImage({ name: file.name || t('mobile.aiParts.imgDefault'), bytes, url });
  };
  const over = text.length > TEXT_MAX;
  const canSend = !disabled && !sending && !!text.trim() && !over;
  const submit = async () => {
    if (!canSend) return;
    haptic('tap');
    setSending(true);
    const t = toWire(text).trim(); // 글머리표 "• " 는 마크다운 "- " 로
    const typed = text;
    const img = image;
    setText('');
    setImage(null);
    try {
      await onSend(t, img ? { name: img.name, bytes: img.bytes } : null);
    } catch (e) {
      haptic('bad');
      toast(errorText(e), 'bad');
      // 보내지 못했으면(내 AI 를 고르지 않은 대화·Mac 꺼짐 등) 쓴 글과 그림을 칸에 되돌립니다. 그사이 새로 쓴 글이 있으면 덮지 않습니다.
      setText((now) => (now ? now : typed));
      // 그림 미리보기 주소는 칸을 비울 때 풀렸으므로 같은 바이트로 다시 만듭니다.
      if (img) setImage((now) => {
        if (now) return now;
        let url = '';
        try { url = URL.createObjectURL(new Blob([img.bytes])); } catch { /* 미리보기 없이 */ }
        return { ...img, url };
      });
    } finally {
      setSending(false);
    }
  };
  const stop = async () => {
    haptic('tap');
    setStopping(true);
    try { await onStop(); } catch (e) { toast(errorText(e), 'bad'); } finally { setStopping(false); }
  };
  const showStop = busy && !text.trim();
  return (
    <div className={`composer ai-composer${disabled ? ' off' : ''}`}>
      {queued > 0 ? <p className="ai-queued">{t('mobile.aiParts.queued', { n: queued })}</p> : null}
      {image ? (
        <div className="ai-pick">
          {image.url ? <img src={image.url} alt="" /> : <Icon.Clip size={16} />}
          <span className="up-name">{image.name}</span>
          <button type="button" className="up-x" onClick={() => setImage(null)} aria-label={t('mobile.aiParts.removeImage', { name: image.name })}><Icon.Close size={12} sw={2} /></button>
        </div>
      ) : null}
      <div className="composer-row">
        <button type="button" className="composer-attach" disabled={disabled} onClick={() => { haptic('tap'); picker.current?.click(); }} aria-label={t('mobile.aiParts.attach')}><Icon.Plus size={22} sw={1.9} /></button>
        <input ref={picker} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) pick(f); }} />
        <div className="composer-field">
          <textarea
            ref={setInput} rows={1} value={text} disabled={disabled} placeholder={disabled ? t('mobile.aiParts.macOffPlaceholder') : placeholder}
            aria-label={placeholder} enterKeyHint="enter" maxLength={TEXT_MAX + 1} onChange={(e) => setText(e.target.value)}
            onPaste={(e) => { const pasted = e.clipboardData?.getData('text/plain') || ''; if (pasted && pasteWillCut(e.currentTarget, pasted, TEXT_MAX)) { haptic('bad'); toast(t('mobile.composer.pasteCut', { max: TEXT_MAX }), 'bad'); } }}
          />
          {/* 보내기·멈추기는 입력칸 안 오른쪽(대화방 입력창과 같은 자리) */}
          {showStop ? (
            <button type="button" className="composer-send stop" disabled={disabled || stopping} onClick={stop} aria-label={t('flow.panel.task.stop')}>
              {stopping ? <Spinner small /> : <span className="stop-square" aria-hidden="true" />}
            </button>
          ) : (
            <button type="button" className={`composer-send${canSend ? ' ready' : ''}`} disabled={!canSend} onMouseDown={(e) => e.preventDefault()} onClick={submit} aria-label={t('composer.send')}>
              {sending ? <Spinner small /> : <Icon.Up size={17} sw={2.4} />}
            </button>
          )}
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
export function AiChat({ room, scope, ai = '', title, sub, intro, placeholder, me, toast, onBack, head = null, composer = null, entryExtra = null, info = null }) {
  const { t } = useT();
  const [infoOpen, setInfoOpen] = useState(false);
  const remote = room.remote;
  const { macs, mac, off } = useMacs(remote);
  const limits = useLimits(room, mac?.sid || '', !!mac && !off); // 이 에이전트의 사용 한도(한도를 모르는 에이전트는 정보 시트에만 "볼 수 없어요")
  const limit = platformOf(limits, ai);
  const s = useAiScope({ room, remote, scope });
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
    return () => window.removeEventListener('resize', keep);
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
  const onScroll = (e) => {
    const el = e.currentTarget;
    nearBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    if (el.scrollTop < 160) loadOlder();
  };
  const send = async (text, image) => {
    nearBottom.current = true;
    await s.send(text, image);
  };
  const retry = (e) => { s.drop(e.id); send(e.text).catch((err) => toast(errorText(err), 'bad')); };

  const offline = !mac || off;
  const empty = !s.loading && !s.problem && !s.entries.length && !s.live.on && !s.live.parts.length;
  return (
    <div className="screen ai-screen">
      <Header title={title} sub={sub} onBack={onBack} right={info ? <IconButton icon="More" label={t('session.info.title')} onClick={() => setInfoOpen(true)} /> : null} />
      {info ? (
        <Sheet open={infoOpen} onClose={() => setInfoOpen(false)} title={t('session.info.title')}>
          <dl className="ai-facts">
            {info.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
            <div><dt>{t('mobile.aiParts.runMac')}</dt><dd>{mac?.device || 'Mac'}</dd></div>
            {limit ? <div><dt>{t('ai.chat.limits')}</dt><dd>{summaryLine(limit).replace(`${limit.name} · `, '')}</dd></div> : null}
          </dl>
        </Sheet>
      ) : null}
      <MacPick remote={remote} macs={macs} mac={mac} />
      <MacBanner remote={remote} macs={macs} mac={mac} off={off} />
      {limit ? <LimitNote data={limits} ai={ai} className="ai-limit" /> : null}
      {head}
      <div className="msg-area">
        <div className="scroll messages ai-thread" ref={scroller} onScroll={onScroll}>
          {s.problem && !s.entries.length ? <ErrorState text={s.problem} onRetry={s.load} /> : null}
          {s.problem && s.entries.length ? <p className="inline-error" role="alert"><Icon.Info size={16} /> {s.problem} <button type="button" className="link-btn" onClick={s.load}>{t('common.retry')}</button></p> : null}
          {s.loading && !offline ? <Skeleton rows={4} kind="messages" /> : null}
          {s.cursor ? <div className="older" aria-live="polite"><LoadingLine active={older} text={t('mobile.aiParts.older')} idle={<button type="button" className="link-btn" onClick={loadOlder}>{t('mobile.aiParts.olderIdle')}</button>} /></div> : null}
          {empty ? <div className="ai-intro">{intro}</div> : null}
          {s.entries.map((e) => <AiEntry key={e.id} e={e} ai={ai} me={me} onRetry={retry} onDrop={s.drop} extra={entryExtra} />)}
          <LiveCard ai={ai} scope={scope} live={s.live} activity={s.activity} me={me} />
          {s.notice ? <p className="inline-error" role="alert"><Icon.Info size={16} /> {s.notice}</p> : null}
        </div>
      </div>
      {composer || <AiComposer disabled={offline} busy={s.busy} queued={s.queued} placeholder={placeholder} onSend={send} onStop={s.stop} toast={toast} />}
    </div>
  );
}
