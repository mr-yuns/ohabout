// 내 AI 말풍선 안의 조각들: 생각·도구·고친 파일·할 일·답 글·승인 대기·알림.
// Claude Code·Codex 앱처럼 생각·도구·diff 는 한 줄 요약으로 접어 두고(누르면 펼침), 답 글은 펼친 채 보여 줍니다.
// 같은 종류의 도구가 연달아 나오면 한 줄("파일 3개 읽음")로 묶고, 글 사이에 이어진 일은 다시 한 줄("명령 2개 실행함 · 파일 3개 읽음")로 접습니다(Orca 처럼).
// 답 끝에는 바뀐 파일을 카드 하나("파일 N개 바뀜")로 모읍니다. 조각 객체가 같으면 다시 그리지 않습니다(memo).
import React, { createContext, memo, useContext, useEffect, useRef, useState } from 'react';
import { BusyButton, Modal } from '../ui.jsx';
import { Icon } from '../lib/icons.jsx';
import { DockPager, DockPagerCtx } from './DockPager.jsx';
import { ChoiceCard } from '../dialogs/ChoiceDialog.jsx';
import { FormCard } from '../dialogs/FormDialog.jsx';
import { LocalFiles, Markdown, PathLink, localFileRef, looksLikeFile } from '../lib/markdown.jsx';
import { externalLinkProps, splitUrlTail } from '../lib/externalLink.js';
import { aiImageSource, thumbOf } from '../lib/fileSource.js';
import { sentenceLines } from '../lib/lines.js';
import { usePacedText } from '../lib/pacedReveal.js';
import { approvalContext } from '../lib/flow.js';
import { flowStartText, foreignNotes } from '../../core/flowStart.mjs';
import { handoffText } from '../../core/botHandoff.mjs';
import { roomKind, thisRoom } from '../../core/roomTerms.mjs';
import { useT } from '../lib/i18n.jsx';
import { LIVE_STATES, bgEntryText, bgSummary, partTaskState, span, stateWord } from '../lib/aiTasks.js';
import { APPROVAL_STATE, foreignChoices, isFlowCard, approvalRoomName, approvalSubject, dockedGroup, dockedWaitKind, dockedWaitText, dockStep, shownTarget, STATUS_LABEL, agentStats, changedFiles, diffRows, groupLabel, groupParts, groupStatus, keepLines, nestParts, planStateLabel, questionAnswer, QUESTION_STATE_LABEL, runParts, runSummary, thinkingLabel, thinkingTitle, todoLabel, toolMeta, turnFold, workLabel } from '../lib/aiParts.js';
import { partMatches } from '../lib/chatFind.js';
import { ApprovalDetail, RememberChoice, allowLabel, approveAnswer, describeApproval, toolLabel } from '../dialogs/ApprovalDialog.jsx';
import { Shimmer } from '../ui/Shimmer.jsx';
import LiveRows from './LiveRows.jsx';
import { agentRefOf } from '../lib/agentPane.js';

// 답 글: 바뀐 글만 다시 해석합니다. 답·생각 글은 빈 줄 덩어리(chunked)로 나눠, 쓰는 중에도 끝난 덩어리는 다시 해석하지 않아요(PERF-w7).
// 내 에이전트의 답: 짧은 꾸밈 태그(<kbd>·<sub> 등)도 요소로 그려요(받은 채널 글은 글자 그대로, lib/markdown.jsx html).
export const MemoMarkdown = memo((props) => <Markdown html {...props} />);
// 쓰는 중인 답 글: 고른 속도로 단어씩 드러내고 막 드러난 단어만 짧게 나타나요(lib/pacedReveal.js, 소유자 결정 2026-12-17).
// live: 아직 이 조각에 글이 오는 중(마지막 조각). 아니면 남은 글을 짧게 마저 드러내요. 드러내는 동안은 미완성 꼬리(** 등)를 그리지 않아요(streaming).
export const PacedMarkdown = memo(function PacedMarkdown({ text, live, className }) {
  const paced = usePacedText(text, live);
  return <MemoMarkdown conversation chunked text={paced.text} className={className} streaming={live || paced.text.length < text.length} fade={paced.fade} />;
});
// 보조 AI 칸 id → 그 보조 AI 가 한 일(PartList 가 넣어 줌). 보조 AI 칸을 펼치면 아래에 묶어 보입니다.
const SubParts = createContext(null);

// 대화 안 찾기(⌘F)의 찾는 말: 찾는 동안 그 말이 든 접힌 칸(생각·도구·고친 파일)을 펼쳐 보입니다(lib/chatFind.js).
export const FindQuery = createContext('');
// 쓰는 중인 답의 스크롤 칸({ list, stick, sync }, 내 AI 창이 줍니다). 있으면 쓰는 중인 답도 보이는 줄만 그려요(components/LiveRows.jsx, PERF-w7 순위 2).
export const LiveScroll = createContext(null);
const useFoundAny = (list) => { const q = useContext(FindQuery); return list.some((p) => partMatches(p, q)); };
// 이어진 일을 접은 줄(run)은 안의 조각 가운데 하나라도 찾는 말을 품으면 펼칩니다.
const useFound = (p) => useFoundAny(p.kind === 'run' ? p.items : [p]);

// AI 가 고치거나 만든 파일을 열어 보는 곳(내 AI 창이 줍니다: { open(path), folder }). 없으면 열기 단추를 두지 않습니다.
// 답 글 속 파일 링크·경로(lib/markdown.jsx)도 같은 곳으로 엽니다.
export const FileOpener = LocalFiles;
// 바뀐 파일 카드의 [검토]: 그 차례의 파일로 변경 사항 창을 엽니다(내 AI 창이 줍니다: (files) => void). 없으면 단추를 두지 않습니다.
export const ReviewOpen = createContext(null);
// 열어 볼 수 있는 고침 조각: 이 방에 고른 폴더 안이고, 끝났고, 내용을 가린 파일(비밀값)이 아닌 것
const openable = (p, folder) => !!folder && String(p.path || '').startsWith(`${folder.replace(/\/$/, '')}/`) && !p.hidden && !p.sub && p.status === 'done';
/** 답 하나에서 내 AI 가 만들거나 고친 파일(이 방의 폴더 안에서 열어 볼 수 있는 것만, 경로마다 하나) */
export function fileParts(parts, folder) {
  const seen = new Set();
  return (parts || []).filter((p) => p.kind === 'diff' && openable(p, folder) && !seen.has(p.path) && seen.add(p.path));
}

// 펼침 상태는 말풍선이 진행 → 기록으로 바뀌어도(다시 그려져도) 이어지게, 조각 번호로 기억합니다(이 창이 켜져 있는 동안만).
// 직접 펼치거나 접지 않은 칸은 initial 을 그때그때 따릅니다(보기 방식을 자세히로 바꾸면 생각·고친 내용이 바로 펼쳐짐).
const opened = new Map();
function useOpen(key, initial = false) {
  const [, redraw] = useState(0);
  const open = opened.has(key) ? opened.get(key) : initial;
  const toggle = () => { opened.set(key, !open); redraw((n) => n + 1); };
  return [open, toggle];
}

// 끝난 차례를 보이는 방식(lib/aiView.js): 'compact'(일을 한 줄로 접음)·'normal'(지금까지의 모양)·'verbose'(묶지 않고 생각·고친 내용을 펼침).
// 기록 목록만 이 값을 줍니다. 지금 쓰는 중인 답은 늘 보통으로 그립니다(보기 방식과 상관없이 같은 모양).
export const PartsView = createContext('normal');

// 같은 답 안에 승인 카드가 떠 있으면 true: 그동안 도는 도구 줄은 실제로 멈춰 나를 기다리므로 정지 시계로 그려요(원칙 8절 '승인 기다림: 정지').
const Awaiting = createContext(false);

// 입력칸 위 승인 칸에 올라가 있는 승인 요청 번호들({ ids: Set, focus(id) }): 말풍선 안에는 그 자리의 한 줄만 남기고, 누르면 승인 칸으로 갑니다.
export const Docked = createContext(null);

// 작업판(범위 상태 extra.tasks)의 작업 번호 → 칸. 보조 AI·백그라운드 명령 줄이 차례가 끝난 뒤에도 지금 상태(돌고 있음·실패·한도)를 보입니다. 모르면 null.
export const TaskBoardCtx = createContext(null);
// 보조 에이전트 줄의 [자세히]가 상세 창을 여는 길(설계 agent-activity P4, lib/agentPane.js). 없으면 단추를 그리지 않아요.
export const AgentOpen = createContext(null);

// 줄 앞의 표시: 끝난 줄도 도는 줄도 흐린 종류 아이콘(Claude·Codex 앱처럼 조용히). 종류를 모르면 도구 아이콘.
// 도는 표시(O 고리)는 입력칸 위 상태 줄 하나에만 둬요(2026-12-22 소유자 결정, 원칙 8절).
const KIND_ICON = { read: Icon.Doc, search: Icon.Search, command: Icon.Terminal, web: Icon.Globe, mcp: Icon.Plug, agent: Icon.Bot, hook: Icon.Bolt, imageView: Icon.Image, imageGen: Icon.Image, edit: Icon.Edit, run: Icon.Layers };
export function StatusMark({ status, kind = '' }) {
  const { t } = useT();
  const awaiting = useContext(Awaiting);
  if (status === 'running' && awaiting) return <Icon.Clock size={14} className="part-dim" role="img" aria-hidden={false} aria-label={t('ai.parts.awaiting')} />;
  if (status === 'error') return <Icon.Close size={14} className="part-bad" />;
  if (status === 'denied') return <Icon.Shield size={14} className="part-bad" />;
  if (status === 'stopped') return <Icon.Info size={14} className="part-dim" />;
  const Kind = KIND_ICON[kind] || Icon.Tool;
  // 도는 줄은 모양이 끝난 줄과 같아서 화면 읽기 프로그램에는 "하는 중"을 읽어 줘요
  const working = status === 'running' ? { role: 'img', 'aria-hidden': false, 'aria-label': t('ai.parts.working') } : {};
  return <Kind size={14} className="part-dim part-kind" {...working} />;
}

// 펼치고 접는 한 줄. head 는 늘 보이는 요약, children 은 펼쳤을 때만 그립니다.
// 머리 줄은 글 길이만큼만 차지하고 펼침 표시(⌄)는 글 바로 뒤에 둡니다(넓은 창에서 줄 끝으로 떨어져 보이지 않게).
// extra: 머리글 오른쪽에 둘 단추(머리글 단추 안에 단추를 넣지 않게 옆에 둡니다)
// match: 대화 안 찾기의 찾는 말이 든 칸(찾는 동안 펼침)
// 보조 에이전트 상세(AgentPane)의 한 일 묶음 줄도 이 줄을 써요.
export function Fold({ k, head, children, initial = false, className = '', extra = null, match = false, caretFirst = false }) {
  const [own, toggle] = useOpen(k, initial);
  const open = own || match;
  const btn = (
    <button type="button" className="part-head" aria-expanded={open} onClick={toggle}>
      {caretFirst && children && <span className="part-caret">{<Icon.Chevron open={open} size={12} />}</span>}
      {head}
      {!caretFirst && children && <span className="part-caret">{<Icon.Chevron open={open} size={12} />}</span>}
    </button>
  );
  return (
    <div className={`part ${className}${open ? ' open' : ''}`}>
      {extra ? <div className="part-head-row">{btn}{extra}</div> : btn}
      {open && children && <div className="part-body">{children}</div>}
    </div>
  );
}

// 생각 칸: 머리에 지금 제목(Codex 생각 요약의 **제목**)을 두고, 펼치면 생각 글을 작은 Markdown 으로(굵게·목록·코드가 별표 그대로 보이지 않게).
const ThinkingPart = memo(function ThinkingPart({ p, k }) {
  useT(); // 언어를 바꾸면 다시 그림
  const title = thinkingTitle(p.text);
  // 생각 줄은 보기 방식과 상관없이 닫힌 채(> 표시) 시작해요(2026-12-16 소유자: 열린 채 쌓이면 보기 어려움). 누르면 펼쳐요.
  return (
    <Fold k={k} match={useFound(p)} className="part-think" head={<>
      <Icon.Bulb size={14} className="part-dim" />
      {p.done ? <span className="part-label">{thinkingLabel(p)}</span> : <Shimmer className="part-label" text={title || thinkingLabel(p)} />}
      {p.done && title && <span className="part-target" title={title}>{title}</span>}
    </>}>
      {p.text ? <MemoMarkdown conversation chunked text={p.text} className="part-think-text ai-text chat-prose" /> : null}
    </Fold>
  );
});

/** 도구 결과의 이미지 작은 그림 줄: 누르면 크게 봅니다(내 에이전트 대화에서만). 받지 못하면 "이미지를 찾지 못했어요". */
export function ToolImages({ images, label }) {
  const { t } = useT();
  const opener = useContext(FileOpener);
  label = label || t('ai.parts.image');
  if (!images?.length) return null;
  return (
    <div className="part-images">
      {images.map((im, i) => <ToolImage key={im.ref} im={im} name={`${label} ${i + 1}`} onOpen={opener?.image ? () => opener.image(im.ref, `${label} ${i + 1}`) : null} />)}
    </div>
  );
}
function ToolImage({ im, name, onOpen }) {
  const { t } = useT();
  const [src, setSrc] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    if (!window.room?.aiImage) { setFailed(true); return undefined; }
    thumbOf(aiImageSource, { id: im.ref }).then((s) => alive && setSrc(s), () => alive && setFailed(true));
    return () => { alive = false; };
  }, [im.ref]);
  if (failed) return <span className="part-image missing">{sentenceLines(t('ai.parts.imageMissing'))}</span>;
  const img = src ? <img src={src} alt={name} draggable={false} /> : <i className="part-image-wait" aria-label={t('ai.parts.imageLoading', { name })} />;
  return onOpen ? <button type="button" className="part-image" title={t('ai.parts.imageOpen', { name })} onClick={onOpen}>{img}</button> : <span className="part-image">{img}</span>;
}

// 출력의 한 줄에서 웹 주소와 파일 경로(찾기·읽기·목록 결과의 "경로:줄:")를 눌러 열 수 있게 나눕니다(내 에이전트 대화에서만 파일).
const OUT_TOKEN = /https?:\/\/[^\s"'<>()]+|(?:^|(?<=[\s"'(=]))(?:\/|\.{1,2}\/)?(?:[\p{L}\p{N}_.@+-]+\/)*[\p{L}\p{N}_.@+-]+\.[A-Za-z0-9]{1,8}(?::\d+(?::\d+)?)?(?=$|[\s:"',)])/gu;
function OutputLine({ line, opener, paths }) {
  const parts = [];
  let last = 0;
  for (const m of line.matchAll(OUT_TOKEN)) {
    const t = m[0];
    if (m.index > last) parts.push(line.slice(last, m.index));
    if (/^https?:/.test(t)) {
      const { url, tail } = splitUrlTail(t);
      parts.push(<a key={m.index} className="link" title={url} {...externalLinkProps(url, (u) => window.room.openExternal(u))}>{url}</a>, tail);
    } else {
      const ref = paths && opener && (t.startsWith('/') || looksLikeFile(t)) ? localFileRef(t, opener.folder, opener.allowed) : null;
      // 있는 파일일 때만 링크로(답 글의 맨 경로와 같이 메인에 한 번에 모아 물음)
      parts.push(ref ? <PathLink key={m.index} r={ref} text={t} files={opener} /> : t);
    }
    last = m.index + t.length;
  }
  if (last < line.length) parts.push(line.slice(last));
  return parts;
}
// 출력(앞뒤만 남긴 것): 줄마다 주소·경로를 링크로. 아주 긴 출력은 링크를 찾지 않고 글자 그대로(화면이 느려지지 않게).
function ToolOutput({ text, paths }) {
  const opener = useContext(FileOpener);
  if (text.length > 20000) return <pre className="code-block part-pre part-out selectable">{text}</pre>;
  return <pre className="code-block part-pre part-out selectable">{text.split('\n').map((l, i) => <React.Fragment key={i}>{i > 0 && '\n'}<OutputLine line={l} opener={opener} paths={paths} /></React.Fragment>)}</pre>;
}

// 도구 칸을 펼친 안: 명령은 "$ 명령" 머리, 결과는 주소·경로를 눌러 여는 글, 잘린 결과는 [전체 보기], 결과 이미지는 작은 그림 줄
function ToolBody({ p }) {
  const { t } = useT();
  const opener = useContext(FileOpener);
  if (!p.input && !p.output && !p.images?.length) return null;
  const command = p.group === 'command' || p.tool === 'command' || p.tool === 'Bash';
  const paths = ['read', 'search', 'command', 'other', 'mcp'].includes(p.group);
  return (
    <>
      {p.input && (command ? <pre className="code-block part-pre part-cmd selectable"><span className="part-prompt" aria-hidden="true">$ </span>{p.input}</pre> : <pre className="code-block part-pre selectable">{p.input}</pre>)}
      <ToolImages images={p.images} label={p.group === 'imageGen' ? t('ai.parts.madeImage') : t('ai.parts.resultImage')} />
      {p.output && <>
        <div className="part-out-head"><span className="mini-label">{t('ai.parts.result')}</span>{p.full && opener?.output && <button type="button" className="link-btn" onClick={() => opener.output(p.full, t('ai.parts.fullResult', { name: p.label || t('ai.parts.tool') }))}>{t('ai.parts.viewAll')}</button>}</div>
        <ToolOutput text={p.output} paths={paths} />
      </>}
    </>
  );
}

// 보조 AI·백그라운드 명령 줄의 작업 상태 꼬리: "돌고 있음 · 2분 10초"(10초마다 다시 그림), 끝나면 "실패"·"한도로 멈춤"(잘 끝난 것은 꼬리 없음)
function TaskTail({ p }) {
  const board = useContext(TaskBoardCtx);
  const st = partTaskState(p, board);
  const live = LIVE_STATES.has(st);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!live) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 10e3);
    return () => clearInterval(timer);
  }, [live]);
  if (!st || st === 'done') return null;
  const since = board?.get(p.task.id)?.startedAt || p.startedAt || 0;
  return <span className={`part-state task-${st}`}>{stateWord(st)}{live && since ? ` · ${span(now - since)}` : ''}</span>;
}

const ToolPart = memo(function ToolPart({ p, k }) {
  const { t } = useT();
  const kids = useContext(SubParts)?.kids.get(p.id);
  const boardTask = useContext(TaskBoardCtx)?.get(p.task?.id);
  // 진행 요약(task_progress.summary): 작업판의 최신 요약이 있으면 그것을, 없으면 조각에 붙은 메모를 씁니다.
  const note = boardTask?.summary || p.note;
  const tail = p.group === 'agent' ? agentStats(kids || [], boardTask && (boardTask.tools || boardTask.tokens) ? { tools: boardTask.tools || 0, tokens: boardTask.tokens || 0, ms: 0 } : p.stats) : '';
  const taskLive = LIVE_STATES.has(partTaskState(p, useContext(TaskBoardCtx)));
  // 보조 AI 칸: 펼치면 그 보조 AI 가 한 일(도구·고친 파일·글)과 맡긴 일·결과를 보입니다.
  const body = kids?.length || note ? (
    <>
      {note && <p className="part-note">{note}</p>}
      {kids?.length > 0 && <div className="part-sub"><PartList parts={kids} sid={`${k}/sub`} runs={false} /></div>}
      <ToolBody p={p} />
    </>
  ) : p.input || p.output || p.images?.length ? <ToolBody p={p} /> : null;
  const opener = useContext(FileOpener);
  const meta = toolMeta(p);
  // 대상 열기: 다룬 파일(읽은 파일·본 이미지·만든 이미지)은 미리보기로, 읽은 웹 페이지는 브라우저로(머리 단추 안에 단추를 넣지 않게 옆에 둠)
  const file = opener && p.path && p.status !== 'running' ? localFileRef(p.path, opener.folder, opener.allowed) : null;
  const openAgent = useContext(AgentOpen);
  const extra = file ? <button type="button" className="link-btn part-open" title={t('ai.parts.openFile', { path: `${p.path}${p.line ? `:${p.line}` : ''}` })} onClick={() => opener.open(file.abs, p.line || 0, p.line || 0)}>{t('ai.parts.open')}</button>
    : p.url ? <a className="link-btn part-open" title={p.url} {...externalLinkProps(p.url, (u) => window.room.openExternal(u))}>{t('ai.parts.open')}</a>
    : p.group === 'agent' && openAgent ? <button type="button" className="link-btn part-open" title={t('ai.agentLog.openLabel', { name: p.target || p.label })} onClick={() => openAgent(agentRefOf(p))}>{t('ai.agentLog.open')}</button> : null;
  return (
    <Fold k={k} match={useFound(p)} extra={extra} className={`part-tool${p.sub ? ' sub' : ''}${kids?.length ? ' has-sub' : ''}`} head={<>
      <span className="part-mark">{<StatusMark status={p.status} kind={p.group} />}{taskLive && p.status !== 'running' && <i className="part-live-dot" aria-hidden="true" />}</span>
      <span className="part-label" title={p.label}>{p.sub ? '↳ ' : ''}{p.label}</span>
      {p.target && <span className="part-target" title={p.target}>{shownTarget(p.target)}</span>}
      {p.images?.length > 0 && <span className="part-state">{t('ai.parts.imageCount', { n: p.images.length })}</span>}
      {meta && <span className={`part-state${Number.isInteger(p.exit) && p.exit !== 0 ? ' error' : ''}`}>{meta}</span>}
      {tail && <span className="part-state">{tail}</span>}
      {p.task?.id ? <TaskTail p={p} /> : null}
      {STATUS_LABEL[p.status] && p.status !== 'running' && !(p.task?.id && p.status === 'stopped') && <span className={`part-state ${p.status}`}>{STATUS_LABEL[p.status]}</span>}
    </>}>{body}</Fold>
  );
});

const GroupPart = memo(function GroupPart({ g, k }) {
  useT(); // 언어를 바꾸면 다시 그림
  const status = groupStatus(g); // 멈춘 것이 있으면 멈춤, 실패·거절은 따로(초록 체크로 보이지 않게)
  const running = status === 'running';
  const label = groupLabel(g);
  return (
    <Fold k={k} match={useFound(g)} className="part-group" head={<>
      <StatusMark status={status} kind={g.group} />
      <span className="part-label" title={label}>{label}</span>
      {!running && <span className="part-target">{g.items.map((x) => shownTarget(x.target)).filter(Boolean).slice(0, 3).join(', ')}{g.items.length > 3 ? ' …' : ''}</span>}
    </>}>
      <div className="part-list">{g.items.map((x) => <ToolPart key={x.id} p={x} k={`${k}/${x.id}`} />)}</div>
    </Fold>
  );
});

// 고친 내용: 줄 번호를 아는 diff(Claude 가 실제로 적용한 것·Codex unified diff)는 옛·새 줄 번호 칸을 두고, 건너뛴 곳은 "⋯" 줄로.
// 넣은 줄·지운 줄은 +/− 표시와 색으로(글자 앞의 +/− 는 칸으로 떼어 복사할 때 섞이지 않게). 같은 줄은 흐리게.
// 변경 사항 창(ReviewPane.jsx)만 쓰는 것: headless(맨 앞 묶음 머리의 "⋯" 줄을 두지 않음, 창이 묶음 머리를 따로 그림),
// comment({ add(row), below(row), label }): 줄을 가리키면(포커스해도) + 단추로 그 줄에 의견을 달고, 줄 아래에 쓰는 칸·단 의견을 그림.
export function DiffText({ text, onLine = null, headless = false, comment = null }) {
  const { t } = useT();
  const { rows: all, numbered } = diffRows(text);
  const rows = headless && all[0]?.kind === 'hunk' ? all.slice(1) : all;
  return (
    <div className={`code-block part-pre diff-view selectable${numbered ? ' numbered' : ''}${comment ? ' commentable' : ''}`} role="table" aria-label={t('ai.parts.diffLabel')}>
      {rows.map((r, i) => (r.kind === 'hunk' ? (
        <div key={i} className="diff-row diff-hunk" role="row"><span className="diff-gut" aria-hidden="true">⋯</span>{numbered && <span className="diff-gut" aria-hidden="true" />}<span className="diff-mark" aria-hidden="true" /><span className="diff-text">{r.text}</span></div>
      ) : (
        <React.Fragment key={i}>
          <div className={`diff-row${r.kind === 'add' ? ' diff-add' : r.kind === 'del' ? ' diff-del' : r.kind === 'meta' ? ' diff-meta' : ''}`} role="row">
            {numbered && <span className="diff-gut" aria-hidden="true">{r.old || ''}</span>}
            {numbered && (onLine && r.new ? <button type="button" className="diff-gut link" tabIndex={-1} title={t('ai.parts.openLine', { n: r.new })} onClick={() => onLine(r.new)}>{r.new}</button> : <span className="diff-gut" aria-hidden="true">{r.new || ''}</span>)}
            <span className="diff-mark" aria-hidden="true">{r.kind === 'add' ? '+' : r.kind === 'del' ? '−' : ''}</span>
            <span className="diff-text">{r.text || '\u200b'}</span>
            {comment && r.kind !== 'meta' && (r.new || r.old) ? <button type="button" className="diff-note-add" aria-label={comment.label(r)} title={comment.label(r)} onClick={() => comment.add(r)}><Icon.Plus size={12} /></button> : null}
          </div>
          {comment ? comment.below(r) : null}
        </React.Fragment>
      )))}
    </div>
  );
}

const DiffPart = memo(function DiffPart({ p, k }) {
  const { t } = useT();
  const opener = useContext(FileOpener);
  const can = opener && openable(p, opener.folder);
  const extra = can ? <button type="button" className="link-btn part-open" title={t('ai.parts.openEdited', { path: p.path })} onClick={() => opener.open(p.path)}>{t('ai.parts.open')}</button> : null;
  // 실패·거절한 고침: 왜 안 됐는지(도구가 돌려준 글, 예: "String to replace not found")를 diff 아래에 보입니다.
  const why = ['error', 'denied'].includes(p.status) && p.output ? p.output : '';
  // 고친 내용도 닫힌 채 시작해요(자세히 보기는 묶지 않고 한 줄씩 보일 뿐, 줄마다 펼치지는 않음, 2026-12-16 소유자)
  return (
    <Fold k={k} match={useFound(p)} className="part-diff" extra={extra} head={<>
      {p.status === 'running' || ['error', 'denied', 'stopped'].includes(p.status) ? <StatusMark status={p.status} kind="edit" /> : <Icon.Edit size={14} className="part-dim" />}
      <span className="part-label">{p.sub ? t('ai.parts.editedSub') : t('ai.parts.edited')}</span>
      <span className="part-target mono" title={p.file}>{p.file}</span>
      <DiffCount added={p.added} removed={p.removed} />
      {p.hidden && <span className="part-state">{t('ai.parts.hidden')}</span>}
      {STATUS_LABEL[p.status] && p.status !== 'running' && <span className={`part-state ${p.status}`}>{STATUS_LABEL[p.status]}</span>}
    </>}>{p.diff || why ? <>
      {p.diff ? <DiffText text={p.diff} onLine={can ? (line) => opener.open(p.path, line) : null} /> : null}
      {why && <><div className="mini-label">{p.status === 'denied' ? t('ai.parts.deniedWhy') : t('ai.parts.failedWhy')}</div><pre className="code-block part-pre part-out part-why selectable">{why}</pre></>}
    </> : null}</Fold>
  );
});

// 일한 조각 하나(묶음·도구·고친 파일·답한 승인): 맨 위 목록과 접은 줄 안이 함께 씁니다.
// 조각 객체가 같으면 다시 그리지 않아요(쓰는 중인 답에 조각이 붙을 때 앞선 줄까지 다시 그리지 않게, PERF-w7).
const WorkPart = memo(function WorkPart({ p, k }) {
  if (p.kind === 'approval') return <ApprovalPart p={p} />; // 이미 답한 승인 줄(기다리는 카드는 접지 않음)
  if (p.kind === 'group') return <GroupPart g={p} k={k} />;
  if (p.kind === 'diff') return <DiffPart p={p} k={k} />;
  return <ToolPart p={p} k={k} />;
});

// 이어진 일이 모두 같은 종류면 그 종류 아이콘, 섞였으면 겹친 칸 아이콘(고친 파일은 edit)
function runKind(items) {
  const kinds = new Set(items.flatMap((x) => (x.kind === 'group' ? x.items : [x])).map((x) => (x.kind === 'diff' ? 'edit' : x.kind === 'approval' ? 'run' : x.group)));
  return kinds.size === 1 ? [...kinds][0] : 'run';
}

// 글 사이에 이어진 일(2개 이상)을 접은 한 줄: "명령 2개 실행함 · 파일 3개 읽음", 하는 중이면 "명령을 실행하는 중 · npm test".
// 펼치면 원래 줄들(같은 종류 묶음 포함)을 그대로 보입니다. 안의 줄은 맨 위에 있을 때와 같은 번호로 펼침 상태를 기억합니다.
const RunPart = memo(function RunPart({ r, k, sid }) {
  useT(); // 언어를 바꾸면 다시 그림
  const s = runSummary(r.items);
  return (
    <Fold k={k} match={useFound(r)} className="part-run" head={<>
      <StatusMark status={['error', 'denied'].includes(s.status) ? 'done' : s.status} kind={runKind(r.items)} />
      <span className="part-label" title={s.text}>{s.label}</span>
      {s.target && <span className="part-target" title={s.target}>{shownTarget(s.target)}</span>}
      {s.tail.map((t) => <span key={t.status} className={`part-state ${t.status}`}>{t.text}</span>)}
    </>}>
      <div className="part-list">{r.items.map((p) => <WorkPart key={p.id} p={p} k={`${sid}:${p.id}`} />)}</div>
    </Fold>
  );
});

const TodoPart = memo(function TodoPart({ p }) {
  const { t } = useT();
  const done = p.items.filter((it) => it.status === 'done').length;
  const all = p.items.length > 0 && done === p.items.length;
  return (
    <div className="part part-todo">
      <div className="part-todo-head"><Icon.List size={14} className="part-dim" /><b>{todoLabel(p.items)}</b>{all && <small>{t('ai.parts.allDone')}</small>}</div>
      <div className="part-todo-bar" aria-hidden="true"><i style={{ width: `${p.items.length ? (done / p.items.length) * 100 : 0}%` }} /></div>
      <ul className="part-todos">
        {p.items.map((it, i) => (
          <li key={i} className={it.status}>
            <span className="todo-box" aria-hidden="true">{it.status === 'done' ? <Icon.Check size={12} /> : it.status === 'running' ? <i className="todo-now" /> : null}</span>
            <span className="selectable">{it.text}</span>
          </li>
        ))}
      </ul>
    </div>
  );
});

/** 고친 줄 수 "+2 −1": 고친 파일 칸과 승인 칸이 같은 모양으로 씁니다. */
export function DiffCount({ added = 0, removed = 0 }) {
  if (!(added > 0 || removed > 0)) return null;
  return <span className="part-count">{added > 0 && <b className="add">+{added}</b>}{added > 0 && removed > 0 && ' '}{removed > 0 && <b className="del">−{removed}</b>}</span>;
}
/** 승인 칸의 바꿀 내용(줄마다 "+ "·"- "·"  ")에서 넣는 줄·지우는 줄 수 */
export function approvalDiffCount(detail) {
  let added = 0;
  let removed = 0;
  for (const l of String(detail || '').split('\n')) { if (l.startsWith('+ ')) added++; else if (l.startsWith('- ')) removed++; }
  return { added, removed };
}

// 고칠 내용 칸의 색 뜻: 머리글("수정할 내용")과 나눠 짧게 둡니다(좁은 칸에서 머리글이 넘치지 않게).

// 승인 대기 칸: 이 Mac 의 주 창에서만 [거절]/[승인]을 누를 수 있습니다(답은 메인 프로세스가 사람이 실제로 누른 입력인지 확인한 뒤 받음).
function ApprovalCard({ p, req, onToast }) {
  const { t } = useT();
  const whereIn = thisRoom(req?.dm, '에서', t); // hangul-ok: josa arg of the core helper
  const [remember, setRemember] = useState(false);
  const [rule, setRule] = useState(false); // 다시 묻지 않기(엔진이 준 규칙 제안이 있을 때)
  const [dest, setDest] = useState(req?.rule?.dest || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!req) {
    return (
      <div className="ai-approval">
        <div className="ai-approval-head"><Icon.Shield size={16} /><b>{APPROVAL_STATE.pending}</b><DockPager /></div>
        <p className="ai-approval-sum tool">{toolLabel(p)}{p.summary ? ` · ${p.summary}` : ''}</p>
        <p className="hint">{sentenceLines(t('ai.parts.approveInMain'))}</p>
      </div>
    );
  }
  const { title, detail, label } = describeApproval(req);
  const { asked, warn } = approvalContext(req);
  async function answer(a) {
    setBusy(true);
    setError('');
    try {
      await window.room.respondApproval(req.id, a);
    } catch (e) {
      setError(e.message);
      onToast?.(e.message, null, 'error');
    } finally {
      setBusy(false);
    }
  }
  // 남의 글 확인 카드(3a-2): 승인 창·폰 시트와 같은 세 단추와 설명(core/flowStart.mjs: [취소]·[실행](위험)·[매번 묻기로 실행](기본)). 계속 허용은 없어요.
  if (isFlowCard(req)) {
    return (
      <div className="ai-approval pending" tabIndex={-1} data-request-id={req.id} role="group" aria-label={title}>
        <div className="ai-approval-head"><Icon.Shield size={16} /><b>{title}</b><DockPager /></div>
        <p className="ai-approval-sum">{req.flow?.handoff ? handoffText(t).gateLabel : flowStartText(t).foreignTask} · 「{req.flow?.title || req.detail || ''}」</p>
        {foreignNotes(req.flow?.askMode, req.flow?.foreign, t).map((line) => <p key={line} className="approval-reason">{sentenceLines(line)}</p>)}
        {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
        <div className="ai-approval-foot">
          <span className="grow" />
          {foreignChoices(t).map((c) => <button key={c.answer} type="button" className={`btn sm${c.primary ? ' primary' : ''}${c.danger ? ' danger' : ''}`} disabled={busy} onClick={() => answer(c.answer === 'run' ? 'once' : c.answer)}>{c.label}</button>)}
        </div>
      </div>
    );
  }
  return (
    <div className="ai-approval pending" tabIndex={-1} data-request-id={req.id} role="group" aria-label={title}>
      <div className="ai-approval-head"><Icon.Shield size={16} /><b>{title}</b><DockPager /></div>
      {/* 도구·요약: 승인 칸 안에서는 기록 한 줄이 같은 글을 이미 보여 숨겨요(styles.css .ai-dock .ai-approval-sum.tool) */}
      <p className="ai-approval-sum tool">{toolLabel(req)}{req.summary ? ` · ${req.summary}` : ''}</p>
      {asked && <p className="approval-reason warn">{sentenceLines(warn)}</p>}
      {/* 묻는 까닭(보호 파일에 닿을 수 있어 앱이 물을 때, Codex 가 알려 준 까닭 등). 승인 창(ApprovalDialog)과 같은 글 */}
      {req.reason && <p className="approval-reason">{sentenceLines(req.reason)}</p>}
      {req.outside &&<p className="approval-reason warn">{sentenceLines(t(typeof req.roomId === 'string' ? 'ai.parts.outsideTask' : 'ai.parts.outsideRef'))}</p>}
      {req.truncated && <p className="approval-reason warn">{sentenceLines(t('ai.parts.tooLong'))}</p>}
      {/* 1~3줄의 명령·내용은 접기 머리("실행할 명령 · 1줄 ⌄") 없이 코드만(제목이 이미 무엇인지 말함, 최종 검토 M3·N3) */}
      {detail && !req.diff && req.lines > 0 && req.lines <= 3 && <ApprovalDetail text={detail} />}
      {detail && !(!req.diff && req.lines > 0 && req.lines <= 3) && (
        <Fold k={`approval:${req.id}`} initial={req.lines <= 12} className="part-plain" head={req.diff ? <><span className="part-label" title={label}>{label}</span><DiffCount {...approvalDiffCount(detail)} /></> : <span className="part-label" title={label}>{label}{req.lines > 0 ? ` · ${t('ai.parts.lines', { n: req.lines })}` : ''}</span>}>
          {/* 좁은 칸에서는 머리글이 잘리므로 색의 뜻(범례)은 펼친 안쪽 첫 줄에 따로 둡니다. */}
          {req.diff && <div className="hint">{t('ai.parts.diffLegend')}</div>}
          <ApprovalDetail text={detail} diff={req.diff} />
        </Fold>
      )}
      {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
      <div className="ai-approval-foot">
        <RememberChoice req={req} remember={remember} onRemember={setRemember} rule={rule} dest={dest} onRule={setRule} onDest={setDest} tip={typeof req.roomId === 'string' ? t('ai.parts.noAskTask') : t('ai.parts.noAskRoom', { where: whereIn, kind: roomKind(req.dm) })} />
        <span className="grow" />
        {/* 거절은 보통 단추, 주 단추([한 번 승인])는 줄 오른쪽 끝(폰 승인 시트와 같은 단추·차례). */}
        <button type="button" className="btn sm" disabled={busy} onClick={() => answer('deny')}>{t('ui.reject')}</button>
        <button type="button" className="btn sm primary" disabled={busy || req.truncated} onClick={() => answer(approveAnswer(req, { remember, rule, dest }))}>{allowLabel(req, { remember, rule })}</button>
      </div>
    </div>
  );
}

// 계획 승인 카드(Claude 계획 모드의 ExitPlanMode): 계획을 Markdown 으로 보이고, [승인하고 진행](다음 승인 방식 고르기)·[계속 계획].
// Claude Code 의 "Yes, and auto-accept edits / Yes, and manually approve edits / No, keep planning" 과 같은 선택입니다.
const planModes = (t) => [['plan-default', t('ai.parts.planAsk'), t('ai.parts.planAskDesc')], ['plan-acceptEdits', t('ai.parts.planAuto'), t('ai.parts.planAutoDesc')]];
// 긴 계획은 처음에 접어 두고(앞부분만), [전체 펼치기]로 모두 봅니다.
export const PLAN_FOLD_LINES = 40;
function PlanCard({ p, req, onToast }) {
  const { t } = useT();
  const [next, setNext] = useState('plan-default');
  const [all, setAll] = useState(false);
  const lines = String(req?.detail || '').split('\n').length;
  const long = lines > PLAN_FOLD_LINES;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!req) {
    return (
      <div className="ai-approval ai-plan">
        <div className="ai-approval-head"><Icon.CheckAll size={16} /><b>{t('ai.parts.planCheck')}</b><DockPager /></div>
        <p className="hint">{sentenceLines(t('ai.parts.approveInMain'))}</p>
      </div>
    );
  }
  async function answer(a) {
    setBusy(true);
    setError('');
    try { await window.room.respondApproval(req.id, a); } catch (e) { setError(e.message); onToast?.(e.message, null, 'error'); } finally { setBusy(false); }
  }
  return (
    <div className="ai-approval ai-plan pending" tabIndex={-1} data-request-id={req.id} role="group" aria-label={t('ai.parts.planApproval')}>
      <div className="ai-approval-head"><Icon.CheckAll size={16} /><b>{t('ai.parts.planCheck')}</b><DockPager /></div>
      <div className={`ai-plan-body selectable${long && !all ? ' folded' : ''}`}><MemoMarkdown conversation text={req.detail || ''} className="ai-text chat-prose" /></div>
      {long && <button type="button" className="link-btn ai-plan-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>{all ? t('session.info.less') : t('ai.parts.expandAll', { n: lines })}</button>}
      {req.truncated && <p className="approval-reason warn">{sentenceLines(t('ai.parts.planTooLong'))}</p>}
      <div className="ai-plan-next" role="radiogroup" aria-label={t('ai.parts.afterLabel')}>
        <span className="menu-label">{t('ai.parts.after')}</span>
        {(Array.isArray(req.planChoices) && req.planChoices.length ? req.planChoices : planModes(t)).map(([v, label, desc]) => (
          <label key={v} className="confirm-check" title={desc}><input type="radio" name={`plan-${req.id}`} checked={next === v} onChange={() => setNext(v)} />{label}</label>
        ))}
      </div>
      {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
      <div className="ai-approval-foot">
        <span className="grow" />
        <button type="button" className="btn sm" disabled={busy} onClick={() => answer('deny')}>{t('ai.parts.keepPlanning')}</button>
        <button type="button" className="btn sm primary" disabled={busy || req.truncated} onClick={() => answer(next)}>{t('ai.parts.approveGo')}</button>
      </div>
    </div>
  );
}

/**
 * 가운데 창으로 뜬 계획 승인(내 AI 창이 닫혀 있거나 다른 곳을 볼 때): 일반 도구 승인 창([거절]) 대신
 * 말풍선의 계획 카드와 같은 제목·Markdown·[계속 계획]·[승인하고 진행]·승인한 뒤의 방식을 보입니다. ×·Esc 는 창만 닫습니다(카드에 남음).
 */
export function PlanDialog({ req, more = 0, onDismiss }) {
  const { t } = useT();
  return (
    <Modal title={t('ai.parts.planCheck')} desc={t('ai.parts.planDesc', { room: approvalRoomName(req), subject: approvalSubject(req), more })} size="lg" lockOutside onClose={onDismiss}>
      <PlanCard p={req} req={req} />
    </Modal>
  );
}

// 승인 칸으로 올라간 승인·질문·계획이 말풍선 안에 남기는 조용한 한 줄("승인을 기다려요"): 무엇을 기다리는지는 바로 아래 승인 칸이 보여요(설계 agent-activity P6).
// 누르면 승인 칸의 카드로 갑니다. 화면 읽기 프로그램과 말풍선에는 자세한 글("승인 기다리는 중 · 명령 실행 (Bash) · npm test")을 줘요.
function DockedRow({ req, p, onGo, count = 1 }) {
  const { t } = useT();
  const full = dockedWaitText(req, { part: p, tool: toolLabel(req), count });
  const text = dockedWaitText(req, { part: p, count, brief: true });
  const kind = dockedWaitKind(req, p);
  return (
    <div className="part part-line ai-dock-row">
      <button type="button" className="part-head" title={`${full}\n${t('ai.dock.go')}`} aria-label={full} onClick={onGo}>
        {kind === 'ask' ? <Icon.Question size={14} className="part-dim" /> : <Icon.Shield size={14} className="part-dim" />}
        <span className="part-label">{text}</span>
      </button>
    </div>
  );
}

/**
 * 입력칸 바로 위의 승인 칸(Codex·Claude 앱처럼): 기다리는 승인·질문·계획 카드를 칸 너비로 보입니다. 여러 건이면 하나씩 "1/3"과 ‹ › 로 넘깁니다.
 * list: dockParts() 의 결과 · index: 보고 있는 자리 · onPick(요청 번호): 다른 요청으로 옮기기. 카드는 말풍선 안에서 그리던 것과 같은 부품이라 답하는 방식(사람이 누른 입력만 승인)은 그대로입니다.
 */
export function ApprovalDock({ list, index, onPick, onToast, dockRef, note = '' }) {
  const { t } = useT();
  if (index < 0 || !list[index]) return null;
  const cur = list[index];
  const n = list.length;
  const go = (delta) => onPick(list[dockStep(index, delta, n)].id);
  return (
    <div className="ai-dock" ref={dockRef} role="region" aria-label={t('ai.dock.label')}>
      <DockPagerCtx.Provider value={n > 1 ? { index, n, go } : null}>
        <ApprovalPart key={cur.id} p={cur.part} req={cur.req} onToast={onToast} />
      </DockPagerCtx.Provider>
      {/* 이 카드에 답을 기다리는 동안 끼워 넣은 말이 있으면: AI 는 답한 뒤 그 말을 봐요(덧붙이기, 카드는 그대로) */}
      {note ? <p className="hint" role="status">{note}</p> : null}
    </div>
  );
}

/** 일하는 중 입력칸 위의 할 일 줄: "할 일 3/7 · 시험 돌리기 ⌄", 누르면 목록이 펼쳐집니다. strip: todoStrip() 의 결과 */
export function TodoStrip({ strip }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const all = strip.done === strip.total;
  const label = todoLabel(strip.items);
  return (
    <div className={`ai-todo-strip${open ? ' open' : ''}`}>
      <button type="button" className="ai-todo-head" aria-expanded={open} title={t('ai.dock.todoTip')} onClick={() => setOpen((v) => !v)}>
        <Icon.List size={14} className="part-dim" />
        <span className="ai-todo-text">{strip.current && !all ? t('ai.dock.todoNow', { label, now: strip.current }) : label}</span>
        <span className="part-caret"><Icon.Chevron open={open} size={12} /></span>
      </button>
      {open && (
        <ul className="part-todos">
          {strip.items.map((it, i) => (
            <li key={i} className={it.status}>
              <span className="todo-box" aria-hidden="true">{it.status === 'done' ? <Icon.Check size={12} /> : it.status === 'running' ? <i className="todo-now" /> : null}</span>
              <span className="selectable">{it.text}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// docked: 같은 목록에서 승인 칸으로 올라간 기다리는 요청 수(둘 이상이면 첫 줄만 "승인 기다리는 중 · N건"으로 남기고 나머지는 그리지 않음)
function ApprovalPart({ p, req, onToast, docked = null }) {
  const { t } = useT();
  const dock = useContext(Docked);
  if (p.state === 'pending' && req && dock?.ids.has(req.id)) {
    if (docked && docked.first !== p.id) return null;
    return <DockedRow req={req} p={p} count={docked?.count || 1} onGo={() => dock.focus(req.id)} />;
  }
  if (req?.primaryOnly && p.state === 'pending') {
    const label = t(req.choice ? 'chat.turn.aiWaitChoice' : req.form ? 'chat.turn.aiWaitForm' : 'chat.turn.aiWaitApproval', { subject: approvalSubject(req) });
    return <div className="ai-approval pending" role="group" aria-label={label} tabIndex={-1} data-request-id={req.id}>
      <div className="ai-approval-head"><Icon.Question size={16} /><b>{label}</b><DockPager /></div>
      <div className="ai-approval-foot"><BusyButton className="btn sm primary" onClick={() => window.room.openPendingApproval(req.id).catch(e => onToast?.(e.message, null, 'error'))}>{t('ai.parts.replyInMain')}</BusyButton></div>
    </div>;
  }
  if (req?.choice) return p.state === 'pending' ? <ChoiceCard req={req} /> : null;
  if (req?.form) return p.state === 'pending' ? <FormCard req={req} /> : null;
  const plan = p.plan === true || p.tool === 'ExitPlanMode' || req?.kind === 'plan'; // plan: 계획 승인 칸(Codex 계획 모드는 도구 이름이 다름)
  if (p.state === 'pending') return plan ? <PlanCard p={p} req={req} onToast={onToast} /> : <ApprovalCard p={p} req={req} onToast={onToast} />;
  if (plan) {
    const ok = String(p.state).startsWith('plan-');
    return (
      <div className="part part-line">
        <div className="part-head static">
          {ok ? <Icon.Check size={14} className="part-ok" /> : <Icon.Info size={14} className="part-dim" />}
          <span className="part-label">{planStateLabel(p.state, { codex: p.tool !== 'ExitPlanMode' })}</span>
        </div>
      </div>
    );
  }
  const ok = p.state === 'once' || p.state === 'room' || p.state === 'rule';
  return (
    <div className="part part-line">
      <div className="part-head static">
        {ok ? <Icon.Check size={14} className="part-ok" /> : p.state === 'stopped' ? <Icon.Info size={14} className="part-dim" /> : <Icon.Shield size={14} className="part-bad" />}
        {/* 계속 승인의 글은 카드에서 고른 그대로(예: MCP 도구는 "이 세션 동안 이 도구 허용") */}
        <span className="part-label">{p.state === 'room' && p.rememberLabel ? t('ai.parts.approvedWith', { label: p.rememberLabel }) : APPROVAL_STATE[p.state] || p.state}</span>
        <span className="part-target">{toolLabel(p)}{p.summary ? ` · ${p.summary}` : ''}</span>
      </div>
    </div>
  );
}

/**
 * AI 가 사람에게 물은 질문(Claude AskUserQuestion·Codex 사용자 입력 요청·ACP 입력 요청)의 읽기 전용 카드:
 * 질문, 보기(설명·미리보기), 여러 개 고르기 여부, 고른 답(직접 입력 포함)을 보입니다. 답을 기다리는 동안은 승인 줄의 선택 카드가 답을 받으므로 한 줄만 둡니다.
 */
export function QuestionPart({ p }) {
  const { t } = useT();
  if (p.state === 'asking') return <div className="ai-event"><Icon.Question size={14} /><span>{QUESTION_STATE_LABEL.asking}</span></div>;
  return (
    <div className="ai-question" role="group" aria-label={t('ai.parts.question')}>
      <div className="ai-question-head"><Icon.Question size={14} /><b>{t('ai.parts.question')}</b><span className={`part-state${p.state === 'answered' ? '' : ' dim'}`}>{QUESTION_STATE_LABEL[p.state] || ''}</span></div>
      {p.title && p.questions.length > 1 ? <p className="choice-text selectable">{p.title}</p> : null}
      {p.questions.map((q) => {
        const a = questionAnswer(q, p.answers?.[q.id]);
        return (
          <div key={q.id} className="choice-q">
            {(q.header || q.multi) && <div className="mini-label">{[q.header, q.multi ? t('ai.parts.multi') : ''].filter(Boolean).join(' · ')}</div>}
            <p className="choice-text selectable">{q.question}</p>
            {q.options.length ? (
              <ul className="ai-question-options">
                {q.options.map((o) => {
                  const on = a.picked.includes(o.label);
                  return (
                    <li key={o.label} className={on ? 'on' : ''} aria-current={on || undefined}>
                      <span className="ai-question-mark" aria-hidden>{on ? <Icon.Check size={13} /> : null}</span>
                      <span className="ai-question-option"><b>{o.label}</b>{o.description && <span>{o.description}</span>}
                        {o.preview && <pre className="ai-question-preview mono selectable">{o.preview}</pre>}</span>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {a.typed ? <p className="ai-question-typed selectable"><span className="mini-label">{q.options.length ? t('ai.parts.typed') : t('ai.parts.answer')}</span>{a.typed}</p> : null}
            {a.none && p.state === 'answered' ? <p className="hint">{t('ai.parts.noAnswer')}</p> : null}
          </div>
        );
      })}
    </div>
  );
}

function NoticePart({ p }) {
  return <div className={`ai-event${p.tone === 'error' ? ' error' : ''}`}><Icon.Info size={14} /><span>{sentenceLines(p.text)}</span></div>;
}

// 예전 기록의 진행 글(조각으로 나누기 전): 한 덩어리 "활동"으로 접어 둡니다.
const ActivityPart = memo(function ActivityPart({ p, k }) {
  const { t } = useT();
  return (
    <Fold k={k} match={useFound(p)} className="part-plain" head={<><Icon.Layers size={14} className="part-dim" /><span className="part-label">{t('ai.parts.activity')}</span></>}>
      <MemoMarkdown text={p.text} className="ai-text part-activity" />
    </Fold>
  );
});

/**
 * 조각 목록을 순서대로 그립니다. sid: 그 말풍선의 진행 번호(펼침 상태 기억용), approvals: 승인 번호 → 승인 요청(주 창에만 있음)
 * streaming: 쓰는 중인 진행이면 마지막 답 조각의 미완성 꼬리(** · ` 등)를 닫힐 때까지 그리지 않습니다.
 * runs: 이어진 일을 한 줄로 접을지(답의 맨 위 목록만. 보조 AI 칸 안은 접지 않음)
 */
export const PartList = memo(function PartList({ parts, sid, approvals, onToast, streaming = false, runs = true }) {
  const outer = useContext(SubParts);
  const nested = nestParts(parts);
  // 보조 AI 안의 조각은 그 칸 아래로(바깥 목록이 이미 떼어 준 것도 함께 씀)
  const ctx = nested.kids.size ? { kids: new Map([...(outer?.kids || []), ...nested.kids]) } : outer;
  // 자세히: 같은 종류도 묶지 않고 이어진 일도 접지 않아, 도구마다 한 줄씩 보입니다.
  const verbose = useContext(PartsView) === 'verbose';
  const grouped = verbose ? nested.top : groupParts(nested.top);
  // 묶음·이어진 일 줄은 안의 조각이 그대로면 지난번 객체를 써서, 새 조각이 붙어도 앞선 줄은 다시 그리지 않아요.
  const keep = useRef(null);
  if (!keep.current) keep.current = new Map();
  const items = keepLines(runs && !verbose ? runParts(grouped) : grouped, keep.current);
  const awaitingOuter = useContext(Awaiting);
  const awaiting = awaitingOuter || (parts || []).some((p) => p.kind === 'approval' && p.state === 'pending');
  const dock = useContext(Docked);
  const docked = dockedGroup(items, dock?.ids, (id) => !!approvals?.get(id));
  const liveScroll = useContext(LiveScroll);
  const query = useContext(FindQuery);
  if (!items.length) return null;
  const item = (p, i) => {
    const k = `${sid}:${p.id}`;
    if (p.kind === 'run') return <RunPart key={p.id} r={p} k={k} sid={sid} />;
    if (p.kind === 'group' || p.kind === 'tool' || p.kind === 'diff') return <WorkPart key={p.id} p={p} k={k} />;
    if (p.kind === 'thinking') return <ThinkingPart key={p.id} p={p} k={k} />;
    if (p.kind === 'todo') return <TodoPart key={p.id} p={p} k={k} />;
    // 쓰는 중인 답(streaming)의 글은 고르게 드러내요(PacedMarkdown). 지난 기록은 바로 다 보여요.
    if (p.kind === 'text') return p.text.trim() ? (streaming
      ? <PacedMarkdown key={p.id} text={p.text} live={i === items.length - 1} className="ai-text chat-prose" />
      : <MemoMarkdown conversation chunked key={p.id} text={p.text} className="ai-text chat-prose" />) : null;
    if (p.kind === 'approval') return <ApprovalPart key={p.id} p={p} req={approvals?.get(p.approvalId)} onToast={onToast} docked={docked} />;
    if (p.kind === 'notice') return <NoticePart key={p.id} p={p} />;
    if (p.kind === 'question') return <QuestionPart key={p.id} p={p} />;
    if (p.kind === 'activity') return <ActivityPart key={p.id} p={p} k={k} />;
    return null;
  };
  // 쓰는 중인 답(내 AI 창): 보이는 줄만 그려요. 끝난 기록·보조 AI 칸 안은 예전처럼 전부.
  const list = streaming && liveScroll
    ? <LiveRows items={items} render={item} scroll={liveScroll} query={query} />
    : <div className="parts">{items.map(item)}</div>;
  const wrapped = awaiting !== awaitingOuter ? <Awaiting.Provider value={awaiting}>{list}</Awaiting.Provider> : list;
  return ctx !== outer ? <SubParts.Provider value={ctx}>{wrapped}</SubParts.Provider> : wrapped;
});

// 끝난 차례의 일을 접은 한 줄(Codex 앱처럼): "작업함 · 3분 12초 ⌄  명령 4개 실행함 · 파일 3개 읽음". 펼치면 지금까지의 모양(묶음·이어진 일 포함)을
// 그대로 보입니다. 같은 sid 를 써서 안의 칸은 진행 중에 펼친 상태를 그대로 이어 갑니다. 대화 안 찾기(⌘F)의 찾는 말이 안에 있으면 펼칩니다.
// 머리 줄 뒤의 가는 선은 접은 일과 답 글을 나눕니다.
// failed: 차례가 실패·중지로 끝남(접은 줄의 실패 수를 빨갛게 둠). 성공한 차례에서는 중간 실패 수를 흐리게 보여요(styles.css .part-work:not(.failed)).
function WorkFold({ work, sid, foldKey = sid, took, failed = false, onToast }) {
  const { t } = useT(); // 언어를 바꾸면 다시 그림
  const s = runSummary(nestParts(work).top);
  // 보조 에이전트가 아직 도는지·끝났는지는 입력칸 위 상태 줄 하나가 알려요(설계 agent-activity P2). 접은 줄에는 꼬리를 두지 않아요.
  return (
    <Fold k={`${foldKey}:work`} match={useFoundAny(work)} className={`part-work${failed ? ' failed' : ''}`} extra={<span className="part-work-rule" aria-hidden="true" />} head={<>
      <span className="part-label">{workLabel(took)}</span>
      {/* 좁으면 뒤 조각부터 통째로 빠져요(설계 agent-activity P8) */}
      {s.label && <span className="part-target pieces" title={s.text}>{s.label.split(' · ').map((x, i) => <span key={i}>{i ? ` · ${x}` : x}</span>)}</span>}
      {s.tail.map((x) => <span key={x.status} className={`part-state ${x.status}`}>{x.text}</span>)}
    </>}>
      <PartList parts={work} sid={sid} onToast={onToast} />
    </Fold>
  );
}

/**
 * 끝난 차례의 조각(기록 줄): 보기 방식이 간단히면 답 글 앞의 일을 한 줄로 접고(lib/aiParts.js 의 turnFold), 기다리는 승인·질문·오류 알림은 그 아래에 둡니다.
 * 보통·자세히는 PartList 그대로. took: 그 차례에 걸린 시간(ms, 모르면 0) · answer: 답 글이 따로 있는지(없으면 끝의 본 글을 밖에 둠) · failed: 차례가 실패·중지로 끝났는지
 * foldKey: 접은 줄의 펼침 열쇠(기본 sid). 끼워 넣은 말로 나눈 앞 묶음은 sid 는 차례 것(안의 칸은 진행 중 펼친 그대로)·접은 줄만 묶음마다 따로
 */
export const TurnParts = memo(function TurnParts({ parts, sid, foldKey = sid, took = 0, answer = true, failed = false, onToast }) {
  const mode = useContext(PartsView);
  const { work, after } = turnFold(parts, { mode, answer });
  if (!work.length) return <PartList parts={after} sid={sid} onToast={onToast} />;
  return (
    <>
      <WorkFold work={work} sid={sid} foldKey={foldKey} took={took} failed={failed} onToast={onToast} />
      <PartList parts={after} sid={sid} onToast={onToast} />
    </>
  );
});

// 바뀐 파일 카드의 파일 한 줄: 경로·새 파일 표시·+/−, 펼치면 고친 내용, 열어 볼 수 있으면 [열기]
function ChangedFile({ f, k, opener }) {
  const { t } = useT();
  const extra = opener && openable(f.part, opener.folder) ? <button type="button" className="link-btn part-open" title={t('ai.parts.openEdited', { path: f.path })} onClick={() => opener.open(f.path)}>{t('ai.parts.open')}</button> : null;
  return (
    <Fold k={k} match={useFoundAny([{ kind: 'diff', file: f.file, diff: f.diff }])} className="part-diff" extra={extra} head={<>
      <Icon.Doc size={14} className="part-dim" />
      <span className="part-target mono" title={f.path || f.file}>{f.file}</span>
      {f.created && <span className="part-state new">{t('session.info.newFile')}</span>}
      <DiffCount added={f.added} removed={f.removed} />
      {f.hidden && <span className="part-state">{t('ai.parts.hidden')}</span>}
    </>}>{f.diff ? <DiffText text={f.diff} onLine={extra ? (line) => opener.open(f.path, line) : null} /> : null}</Fold>
  );
}

/**
 * 답 끝의 "파일 N개 바뀜" 카드(기본 접힘): 이 답에서 끝난 고친 파일 조각(parts)과, 작업 전후로 참고 폴더를 견줘 찾은 변경
 * (changed: 도구가 알리지 않은 변경, electron/folderChanges.mjs)을 파일마다 한 줄로 모읍니다. 새로 만든 파일은 "새 파일"로 표시합니다.
 * 명령으로 바뀐 파일은 되돌리기 보관에 들어가지 않으므로, 그런 파일이 있을 때만 그 사실을 한 줄로 알립니다.
 */
export function ChangedFiles({ parts, changed, sid, bg = null, bgUndo = null }) {
  const { t } = useT();
  const opener = useContext(FileOpener);
  const review = useContext(ReviewOpen);
  const c = changedFiles(parts, changed);
  // 차례 사이 편집(설계 agent-activity D2): 이 카드의 파일 수에 더하고(이미 센 이름은 빼요), 펼친 안에 묶음마다 누가·어떤 파일·되돌리기
  const between = bg?.length ? bgSummary(bg, c.files.map((f) => String(f.file || '').split('/').pop())) : null;
  const total = c.files.length + (between?.n || 0);
  const match = useFoundAny(c.files.map((f) => ({ kind: 'diff', file: f.file, diff: f.diff })));
  if (!total) return null;
  // 차례 사이에 바뀐 파일은 이 차례의 범위에 없어서, 섞이면 커밋하지 않은 변경 전체로 열어요.
  const extra = review ? <button type="button" className="btn sm part-open part-review" title={t('review.open')} onClick={() => review(c.files, between ? 'uncommitted' : 'turn')}>{t('review.review')}</button> : null;
  return (
    <Fold k={`${sid}:changed`} match={match} className="part-files" caretFirst extra={extra} head={<>
      <Icon.Edit size={14} className="part-dim" />
      <span className="part-label">{t('ai.parts.filesChanged', { n: total })}</span>
      <DiffCount added={c.added} removed={c.removed} />
    </>}>
      {c.files.length > 0 && <div className="part-list">{c.files.map((f) => <ChangedFile key={f.key} f={f} k={`${sid}:changed:${f.key}`} opener={opener} />)}</div>}
      {c.command && <p className="hint">{sentenceLines(t('ai.parts.commandChanged'))}</p>}
      {between && <div className="part-between"><p className="part-between-head">{t('ai.tasks.between')}</p><BgEditList items={bg} undo={bgUndo} /></div>}
    </Fold>
  );
}

/** 차례 사이 편집 묶음의 줄들: "‘폰 화면 점검’이 파일 2개를 고쳤어요 · a.mjs, b.mjs" + 되돌리기(답 카드 안·답 없이 남은 회색 줄 안) */
export function BgEditList({ items, undo = null }) {
  return (
    <ul className="ai-bg-edit-list" role="list">
      {items.map((x) => <li key={x.id} className="ai-bg-edit"><span className="ai-bg-edit-text">{bgEntryText(x)}</span>{undo && x.undo ? undo(x) : null}</li>)}
    </ul>
  );
}

// 조사 과정처럼 답 아래에 접어 두는 진행(질문에 대한 답 카드)
export function PartsFold({ parts, sid, label, onToast }) {
  const { t } = useT();
  if (!parts?.length) return null;
  return (
    <Fold k={`${sid}:fold`} className="part-plain" head={<><Icon.Layers size={14} className="part-dim" /><span className="part-label">{label || t('ai.parts.research')}</span></>}>
      <PartList parts={parts} sid={sid} onToast={onToast} />
    </Fold>
  );
}
