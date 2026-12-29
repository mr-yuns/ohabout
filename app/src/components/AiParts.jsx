// 내 AI 말풍선 안의 조각들: 생각·도구·고친 파일·할 일·답 글·승인 대기·알림.
// Claude Code·Codex 앱처럼 생각·도구·diff 는 한 줄 요약으로 접어 두고(누르면 펼침), 답 글은 펼친 채 보여 줍니다.
// 같은 종류의 도구가 연달아 나오면 한 줄("파일 3개 읽음")로 묶고, 글 사이에 이어진 일은 다시 한 줄("명령 2개 실행함 · 파일 3개 읽음")로 접습니다(Orca 처럼).
// 답 끝에는 바뀐 파일을 카드 하나("파일 N개 바뀜")로 모읍니다. 조각 객체가 같으면 다시 그리지 않습니다(memo).
import React, { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BusyButton, Menu, Modal } from '../ui.jsx';
import { Icon } from '../lib/icons.jsx';
import { DockPager, DockPagerCtx } from './DockPager.jsx';
import { ChoiceCard } from '../dialogs/ChoiceDialog.jsx';
import { FormCard } from '../dialogs/FormDialog.jsx';
import { LocalFiles, Markdown, fileLink, localFileRef, looksLikeFile, namesAt } from '../lib/markdown.jsx';
import { externalLinkProps, splitUrlTail } from '../lib/externalLink.js';
import { aiImageSource, thumbOf } from '../lib/fileSource.js';
import { sentenceLines } from '../lib/lines.js';
import { usePacedText } from '../lib/pacedReveal.js';
import { approvalContext } from '../lib/flow.js';
import { flowStartText } from '../../core/flowStart.mjs';
import { handoffText } from '../../core/botHandoff.mjs';
import { roomKind } from '../../core/roomTerms.mjs';
import { useT } from '../lib/i18n.jsx';
import { LIVE_STATES, bgEntryText, bgSummary, partTaskState, span, stateWord } from '../lib/aiTasks.js';
import { answerApproval, sendAnswer, useApprovalUndo } from '../lib/approvalUndo.js';
import { APPROVAL_STATE, approveLabel, askedOnce, askedText, blockedText, planChoicesShown, keptPlan, quietLabel, foreignChoices, isFlowCard, approvalRoomName, approvalSubject, dockedGroup, dockedWaitKind, dockedWaitText, dockStep, failNote, partTarget, showPlan, shownTarget, STATUS_LABEL, agentStats, changedFiles, FILES_SHOWN, fileKind, diffRows, groupLabel, groupParts, groupStatus, keepLines, nestParts, planStateLabel, questionAnswer, QUESTION_STATE_LABEL, runParts, runSummary, thinkingLabel, thinkingTitle, todoLabel, toolMeta, turnFold } from '../lib/aiParts.js';
import { partMatches } from '../lib/chatFind.js';
import { num, aiLabelOf } from '../lib/format.js';
import ApprovalAsk, { AskParts, OnlyDeny, OpenWhole, SvcWhy, onceOf, partsView } from './ApprovalAsk.jsx';
import { useReview } from '../lib/readToEnd.js';
import { usePlanSight } from '../lib/planSight.js';
import { PressGuard, PressGuardCtx, usePressGate, usePressGuard } from '../lib/pressGuard.js';
import { joinAsks, toldAsks } from '../lib/askRows.js';
import { ApprovalDetail, describeApproval, toolLabel } from '../dialogs/ApprovalDialog.jsx';
import { Shimmer } from '../ui/Shimmer.jsx';
import LiveRows from './LiveRows.jsx';
import { StepFold } from './TurnProgress.jsx';
import { doneLabel, saysState } from '../lib/turnProgress.js';
import { agentRefOf } from '../lib/agentPane.js';
import { stepLabel } from '../../electron/ai/toolSteps.mjs';
import { shownOutput, shownStatus } from '../../electron/ai/denyText.mjs';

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
export const useFoundAny = (list) => { const q = useContext(FindQuery); return list.some((p) => partMatches(p, q)); };
// 이어진 일을 접은 줄(run)은 안의 조각 가운데 하나라도 찾는 말을 품으면 펼칩니다.
const useFound = (p) => useFoundAny(p.kind === 'run' ? p.items : [p]);

// AI 가 고치거나 만든 파일을 열어 보는 곳(내 AI 창이 줍니다: { open(path), folder }). 없으면 열기 단추를 두지 않습니다.
// 답 글 속 파일 링크·경로(lib/markdown.jsx)도 같은 곳으로 엽니다.
export const FileOpener = LocalFiles;
// 바뀐 파일 카드의 [검토]: 그 차례의 파일로 변경 사항 창을 엽니다(내 AI 창이 줍니다: (files) => void). 없으면 단추를 두지 않습니다.
export const ReviewOpen = createContext(null);
// 열어 볼 수 있는 고침 조각: 이 방에 고른 폴더 안이고, 끝났고, 내용을 가린 파일(비밀값)이 아닌 것
const openable = (p, folder) => !!folder && String(p.path || '').startsWith(`${folder.replace(/\/$/, '')}/`) && !p.hidden && !p.sub && p.status === 'done';
/** 펼친 목록의 파일 줄(고친 파일·본 그림)이 여는 파일(열 수 없으면 null) */
export const openableFile = (p, opener) => (!opener ? null : p.kind === 'diff' ? (openable(p, opener.folder) ? p.path : null) : p.path ? localFileRef(p.path, opener.folder, opener.allowed)?.abs || null : null);
/** 답 하나에서 내 AI 가 만들거나 고친 파일(이 방의 폴더 안에서 열어 볼 수 있는 것만, 경로마다 하나) */
export function fileParts(parts, folder) {
  const seen = new Set();
  return (parts || []).filter((p) => p.kind === 'diff' && openable(p, folder) && !seen.has(p.path) && seen.add(p.path));
}

// 펼침 상태는 말풍선이 진행 → 기록으로 바뀌어도(다시 그려져도) 이어지게, 조각 번호로 기억합니다(이 창이 켜져 있는 동안만).
// 직접 펼치거나 접지 않은 칸은 initial 을 그때그때 따릅니다(보기 방식을 자세히로 바꾸면 생각·고친 내용이 바로 펼쳐짐).
const opened = new Map();
export function useOpen(key, initial = false) {
  const [, redraw] = useState(0);
  const open = opened.has(key) ? opened.get(key) : initial;
  const toggle = () => { opened.set(key, !open); kept.delete(key); redraw((n) => n + 1); };
  return [open, toggle];
}
// 저절로 펼쳐 둔 칸(직접 누르지 않음): 한 줄에 일이 하나뿐이라 그 내용을 바로 보인 것. 뒤에 일이 더 붙어 그 줄이 여럿의 묶음으로 바뀌어도 읽던 내용이 접히지 않게 기억해요.
const kept = new Set();
export const keepOpen = (key) => { if (!opened.has(key)) { opened.set(key, true); kept.add(key); } };
/** 그 줄을 사람이 접음: 저절로 펼쳐 둔 것만 잊어요 */
export const dropOpen = (key) => { if (kept.delete(key)) opened.delete(key); };
export const wasOpen = (key) => opened.get(key) === true;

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
// 백그라운드 명령의 줄(작업판의 칸) → 대화에 남은 그 명령과 결과(lib/aiParts.js taskCommand)
export const CommandOf = createContext(null);

// 줄 앞의 표시: 끝난 줄도 도는 줄도 흐린 종류 아이콘(Claude·Codex 앱처럼 조용히). 종류를 모르면 도구 아이콘.
// 도는 표시(O 고리)는 입력칸 위 상태 줄 하나에만 둬요(2026-12-22 소유자 결정, 원칙 8절).
const KIND_ICON = { read: Icon.Doc, search: Icon.Search, command: Icon.Terminal, web: Icon.Globe, mcp: Icon.Plug, agent: Icon.Bot, hook: Icon.Bolt, imageView: Icon.Image, imageGen: Icon.Image, browser: Icon.Globe, control: Icon.Laptop, edit: Icon.Edit, run: Icon.Layers };
export function StatusMark({ status, kind = '' }) {
  const { t } = useT();
  const awaiting = useContext(Awaiting);
  if (status === 'running' && awaiting) return <Icon.Clock size={14} className="part-dim" role="img" aria-hidden={false} aria-label={t('ai.parts.awaiting')} />;
  if (status === 'error') return <Icon.Close size={14} className="part-bad" />;
  if (status === 'denied' || status === 'blocked') return <Icon.Shield size={14} className="part-bad" />;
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
// why: 실패한 까닭 한 줄. 펼치지 않아도 머리 아래에 보여요(whyShut: 접혀 있을 때만. 펼치면 안의 줄이 말하는 묶음)
// note: 펼치지 않아도 머리 아래에 둘 것(어떻게 승인했는지, AskShown)
export function Fold({ k, head, children, initial = false, className = '', extra = null, match = false, caretFirst = false, why = '', whyShut = false, note = null }) {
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
      {why && !(whyShut && open) && <p className="part-why selectable">{why}</p>}
      {note}
      {open && children && <div className="part-body">{children}</div>}
    </div>
  );
}

// 승인한 요청은 그 도구의 줄에 들어 있어요(lib/askRows.js). 줄에는 적지 않고, 펼친 자리에서 어떻게 승인했는지와 [되돌리기]를 보여요.
// AskShown: 목록의 줄 하나를 눌러 펼친 자리(TurnProgress.jsx). 그 안의 도구가 하나면 한 번 더 누르지 않아도 보이게 머리 바로 아래에 둬요. 'open' 이면 그 도구의 내용까지 펼친 채로.
export const AskShown = createContext(false);
function AskUndo({ a, onError }) {
  const { t } = useT();
  const undo = useApprovalUndo(a.undo);
  if (undo !== 'can' || !quietLabel(a)) return null;
  return <BusyButton className="link-btn" onClick={() => window.room.undoApproval(a.undo).then(() => onError(''), (e) => onError(e.message))}>{t('ai.permit.undo')}</BusyButton>;
}
function AskLine({ a, name = '' }) {
  useT(); // 언어를 바꾸면 다시 그림
  const undone = useApprovalUndo(a.undo) === 'done';
  const [error, setError] = useState('');
  return (
    <div className="part-asked">
      <p><span className="selectable">{name ? `${name} · ` : ''}{askedText(a, { undone })}</span><AskUndo a={a} onError={setError} /></p>
      {error && <p className="error-text" role="alert">{sentenceLines(error)}</p>}
    </div>
  );
}
// 한 호출이 여러 앱을 물었으면(컴퓨터 사용) 앱마다, 같은 답은 한 번만
// 사람이 거절하지 않았는데 막힌 일이면 무엇이 막았는지도 같은 자리에(정함 189)
const askLines = (p) => {
  const asks = askedOnce(toldAsks(p)), blocked = blockedText(p);
  return asks.length || blocked ? <>{blocked && <div className="part-asked"><p className="selectable">{blocked}</p></div>}{asks.map((a) => <AskLine key={a.id} a={a} name={a.control && p.asked.length > 1 ? a.tool : ''} />)}</> : null;
};
/** 파일 칸의 이름 아래(FilePane.jsx): 그 파일을 어떻게 승인했는지. 없으면 아무것도 그리지 않아요 */
export const FileAsks = ({ asked }) => (toldAsks({ asked }).length ? <div className="file-asked">{askLines({ asked })}</div> : null);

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
// 파일 이름 바로 뒤에 한글이 이어지면("a.js를", "a.js복사본") 그대로인 이름을 먼저 보고, 없으면 떼고 봐요(namesAt). hangul-ok: Korean text right after a file name
const OUT_TOKEN = /https?:\/\/[^\s"'<>()]+|(?:^|(?<=[\s"'(=]))(?:\/|\.{1,2}\/)?(?:[\p{L}\p{N}_.@+-]+\/)*[\p{L}\p{N}_.@+-]+\.[A-Za-z0-9]{1,8}(?::\d+(?::\d+)?)?(?=$|[\s:"',)가-힣])/gu; // hangul-ok: Korean text right after a file name
function OutputLine({ line, opener, paths }) {
  const parts = [];
  let last = 0;
  for (const m of line.matchAll(OUT_TOKEN)) {
    let t = m[0];
    if (m.index < last) continue; // 앞 이름에 이어진 한글에서 읽힌 것
    if (m.index > last) parts.push(line.slice(last, m.index));
    if (/^https?:/.test(t)) {
      const { url, tail } = splitUrlTail(t);
      parts.push(<a key={m.index} className="link" title={url} {...externalLinkProps(url, (u) => window.room.openExternal(u))}>{url}</a>, tail);
    } else {
      const names = paths && opener && (t.startsWith('/') || looksLikeFile(t)) ? namesAt(line, m.index, t) : [];
      // 있는 파일일 때만 링크로(답 글의 맨 경로와 같이 메인에 한 번에 모아 물음)
      const link = fileLink(names, (x) => localFileRef(x, opener.folder, opener.allowed), opener, m.index);
      if (link) [t] = names;
      parts.push(link || t);
    }
    last = m.index + t.length;
  }
  if (last < line.length) parts.push(line.slice(last));
  return parts;
}
// 출력(앞뒤만 남긴 것): 줄마다 주소·경로를 링크로. 아주 긴 출력은 링크를 찾지 않고 글자 그대로(화면이 느려지지 않게).
export function ToolOutput({ text, paths }) {
  const opener = useContext(FileOpener);
  if (text.length > 20000) return <pre className="code-block part-pre part-out selectable">{text}</pre>;
  return <pre className="code-block part-pre part-out selectable">{text.split('\n').map((l, i) => <React.Fragment key={i}>{i > 0 && '\n'}<OutputLine line={l} opener={opener} paths={paths} /></React.Fragment>)}</pre>;
}

// 도구 칸을 펼친 안: 명령은 "$ 명령" 머리, 결과는 주소·경로를 눌러 여는 글, 잘린 결과는 [전체 보기], 결과 이미지는 작은 그림 줄
// meta: 결과 머리에 둘 "종료 1 · 3.2초"(그것을 말해 주는 머리 줄이 없을 때만, LoneWork)
export function ToolBody({ p, meta = '' }) {
  const { t } = useT();
  const opener = useContext(FileOpener);
  const output = shownOutput(p); // AI 에게 하는 고정 글("담당자가 허용하지 …")은 뺀 것
  if (!p.input && !output && !p.images?.length && !meta) return null;
  const command = p.group === 'command' || p.tool === 'command' || p.tool === 'Bash';
  const paths = ['read', 'search', 'command', 'other', 'mcp', 'browser', 'control'].includes(p.group);
  return (
    <>
      {p.input && (command ? <pre className="code-block part-pre part-cmd selectable"><span className="part-prompt" aria-hidden="true">$ </span>{p.input}</pre> : <pre className="code-block part-pre selectable">{p.input}</pre>)}
      <ToolImages images={p.images} label={p.group === 'imageGen' ? t('ai.parts.madeImage') : t('ai.parts.resultImage')} />
      {(output || meta) && <>
        <div className="part-out-head"><span className="mini-label">{t('ai.parts.result')}</span>{meta && <span className={`part-state${badExit(p) ? ' error' : ''}`}>{meta}</span>}{output && p.full && opener?.output && <button type="button" className="link-btn" onClick={() => opener.output(p.full, t('ai.parts.fullResult', { name: p.label || t('ai.parts.tool') }))}>{t('ai.parts.viewAll')}</button>}</div>
        {output && <ToolOutput text={output} paths={paths} />}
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

const badExit = (p) => Number.isInteger(p.exit) && p.exit !== 0;
// 대상 열기: 다룬 파일(읽은 파일·본 이미지·만든 이미지)은 미리보기로, 읽은 웹 페이지는 브라우저로, 보조 에이전트는 그 칸으로(머리 단추 안에 단추를 넣지 않게 옆에 둠)
function useOpenLink(p) {
  const { t } = useT();
  const opener = useContext(FileOpener);
  const openAgent = useContext(AgentOpen);
  if (p.kind === 'diff') return opener && openable(p, opener.folder) ? <button type="button" className="link-btn part-open" title={t('ai.parts.openEdited', { path: p.path })} onClick={() => opener.open(p.path, 0, 0, { asked: p.asked })}>{t('ai.parts.open')}</button> : null;
  const file = opener && p.path && (p.status !== 'running' || p.group === 'read') ? localFileRef(p.path, opener.folder, opener.allowed) : null;
  if (file) return <button type="button" className="link-btn part-open" title={t('ai.parts.openFile', { path: `${p.path}${p.line ? `:${p.line}` : ''}` })} onClick={() => opener.open(file.abs, p.line || 0, p.line || 0)}>{t('ai.parts.open')}</button>;
  if (p.url) return <a className="link-btn part-open" title={p.url} {...externalLinkProps(p.url, (u) => window.room.openExternal(u))}>{t('ai.parts.open')}</a>;
  return p.group === 'agent' && openAgent ? <button type="button" className="link-btn part-open" title={t('ai.agentLog.openLabel', { name: p.target || stepLabel(p) })} onClick={() => openAgent(agentRefOf(p))}>{t('ai.agentLog.open')}</button> : null;
}

const ToolPart = memo(function ToolPart({ p, k }) {
  const { t } = useT();
  const kids = useContext(SubParts)?.kids.get(p.id);
  const boardTask = useContext(TaskBoardCtx)?.get(p.task?.id);
  // 진행 요약(task_progress.summary): 작업판의 최신 요약이 있으면 그것을, 없으면 조각에 붙은 메모를 씁니다.
  const why = failNote(p); // 브라우저·컴퓨터 사용이 실패한 까닭: 펼치지 않아도 보이는 자리에
  const note = boardTask?.summary || (why ? '' : p.note);
  const tail = p.group === 'agent' ? agentStats(kids || [], boardTask && (boardTask.tools || boardTask.tokens) ? { tools: boardTask.tools || 0, tokens: boardTask.tokens || 0, ms: 0 } : p.stats) : '';
  const taskLive = LIVE_STATES.has(partTaskState(p, useContext(TaskBoardCtx)));
  const asks = askLines(p);
  const asksOut = useContext(AskShown);
  // 보조 AI 칸: 펼치면 그 보조 AI 가 한 일(도구·고친 파일·글)과 맡긴 일·결과를 보입니다.
  const body = kids?.length || note ? (
    <>
      {note && <p className="part-note">{note}</p>}
      {kids?.length > 0 && <div className="part-sub"><AskShown.Provider value={false}><PartList parts={kids} sid={`${k}/sub`} runs={false} /></AskShown.Provider></div>}
      {!asksOut && asks}
      <ToolBody p={p} />
    </>
  ) : p.input || shownOutput(p) || p.images?.length || (asks && !asksOut) ? <>{!asksOut && asks}<ToolBody p={p} /></> : null;
  const extra = useOpenLink(p);
  const label = stepLabel(p); // 기록에 남은 글은 그때의 언어라 지금 화면 언어로
  const target = partTarget(p);
  const meta = toolMeta(p), state = shownStatus(p);
  return (
    <Fold k={k} initial={asksOut === 'open'} match={useFound(p)} extra={extra} why={why} note={asksOut ? asks : null} className={`part-tool${p.sub ? ' sub' : ''}${kids?.length ? ' has-sub' : ''}`} head={<>
      <span className="part-mark">{<StatusMark status={state} kind={p.group} />}{taskLive && p.status !== 'running' && <i className="part-live-dot" aria-hidden="true" />}</span>
      <span className="part-label" title={label}>{p.sub ? '↳ ' : ''}{label}</span>
      {target && <span className="part-target" title={target}>{target}</span>}
      {p.images?.length > 0 && <span className="part-state">{t('ai.parts.imageCount', { n: p.images.length })}</span>}
      {meta && <span className={`part-state${badExit(p) ? ' error' : ''}`}>{meta}</span>}
      {tail && <span className="part-state">{tail}</span>}
      {p.task?.id ? <TaskTail p={p} /> : null}
      {STATUS_LABEL[state] && state !== 'running' && !(p.task?.id && state === 'stopped') && <span className={`part-state ${state}`}>{STATUS_LABEL[state]}</span>}
    </>}>{body}</Fold>
  );
});

const GroupPart = memo(function GroupPart({ g, k }) {
  useT(); // 언어를 바꾸면 다시 그림
  const status = groupStatus(g); // 멈춘 것이 있으면 멈춤, 실패·거절은 따로(초록 체크로 보이지 않게)
  const running = status === 'running';
  const label = groupLabel(g);
  return (
    <Fold k={k} match={useFound(g)} why={failNote(g)} whyShut className="part-group" head={<>
      <StatusMark status={status} kind={g.group} />
      <span className="part-label" title={label}>{label}</span>
      {!running && <span className="part-target">{g.items.map(partTarget).filter(Boolean).slice(0, 3).join(', ')}{g.items.length > 3 ? ' …' : ''}</span>}
    </>}>
      <div className="part-list">{g.items.map((x) => <ToolPart key={x.id} p={x} k={`${k}/${x.id}`} />)}</div>
    </Fold>
  );
});

// 고친 내용: 줄 번호를 아는 diff(Claude 가 실제로 적용한 것·Codex unified diff)는 옛·새 줄 번호 칸을 두고, 건너뛴 곳은 "⋯" 줄로.
// 넣은 줄·지운 줄은 +/− 표시와 색으로(글자 앞의 +/− 는 칸으로 떼어 복사할 때 섞이지 않게). 같은 줄은 흐리게.
// 변경 사항 창(ReviewPane.jsx)만 쓰는 것: headless(맨 앞 묶음 머리의 "⋯" 줄을 두지 않음, 창이 묶음 머리를 따로 그림),
// comment({ add(row), below(row), label }): 줄을 가리키면(포커스해도) + 단추로 그 줄에 의견을 달고, 줄 아래에 쓰는 칸·단 의견을 그림.
// max: 앞에서부터 이만큼만(긴 파일의 [더 보기]). 줄이 많으면 ROW_BLOCK 줄씩 묶어 화면 밖 묶음은 브라우저가 그리지 않게 해요(content-visibility).
const ROW_BLOCK = 60;
export function DiffText({ text, onLine = null, headless = false, comment = null, max = Infinity }) {
  const { t } = useT();
  const { rows: all, numbered } = diffRows(text);
  const rows = (headless && all[0]?.kind === 'hunk' ? all.slice(1) : all).slice(0, max);
  const line = (r, i) => (r.kind === 'hunk' ? (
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
      ));
  const blocks = comment && rows.length > ROW_BLOCK * 2 ? Array.from({ length: Math.ceil(rows.length / ROW_BLOCK) }, (_, i) => rows.slice(i * ROW_BLOCK, (i + 1) * ROW_BLOCK)) : null;
  return (
    <div className={`code-block part-pre diff-view selectable${numbered ? ' numbered' : ''}${comment ? ' commentable' : ''}`} role="table" aria-label={t('ai.parts.diffLabel')}>
      {blocks ? blocks.map((b, i) => <div key={i} className="diff-block" role="rowgroup" style={{ '--n': b.length }}>{b.map(line)}</div>) : rows.map(line)}
    </div>
  );
}

// 고친 내용과, 실패·거절한 고침이 왜 안 됐는지(도구가 돌려준 글, 예: "String to replace not found"). 막힌 고침은 무엇이 막았는지가 바로 위에 있어 이름표를 두지 않아요
const diffWhy = (p) => (['error', 'denied'].includes(p.status) ? shownOutput(p) : '');
function DiffBody({ p }) {
  const { t } = useT();
  const opener = useContext(FileOpener);
  const can = opener && openable(p, opener.folder);
  const why = diffWhy(p);
  return (
    <>
      {p.diff ? <DiffText text={p.diff} onLine={can ? (line) => opener.open(p.path, line, 0, { asked: p.asked }) : null} /> : null}
      {why && <>{!blockedText(p) && <div className="mini-label">{p.status === 'denied' ? t('ai.parts.deniedWhy') : t('ai.parts.failedWhy')}</div>}<pre className="code-block part-pre part-out part-why selectable">{why}</pre></>}
    </>
  );
}
const DiffPart = memo(function DiffPart({ p, k }) {
  const { t } = useT();
  const extra = useOpenLink(p);
  const asks = askLines(p), state = shownStatus(p);
  const asksOut = useContext(AskShown);
  // 고친 내용도 닫힌 채 시작해요(자세히 보기는 묶지 않고 한 줄씩 보일 뿐, 줄마다 펼치지는 않음, 2026-12-16 소유자)
  return (
    <Fold k={k} initial={asksOut === 'open'} match={useFound(p)} className="part-diff" extra={extra} note={asksOut ? asks : null} head={<>
      {['running', 'error', 'denied', 'blocked', 'stopped'].includes(state) ? <StatusMark status={state} kind="edit" /> : <Icon.Edit size={14} className="part-dim" />}
      <span className="part-label">{p.sub ? t('ai.parts.editedSub') : t('ai.parts.edited')}</span>
      <span className="part-target mono" title={p.file}>{p.file}</span>
      <DiffCount added={p.added} removed={p.removed} />
      {p.hidden && <span className="part-state">{t('ai.parts.hidden')}</span>}
      {STATUS_LABEL[state] && state !== 'running' && <span className={`part-state ${state}`}>{STATUS_LABEL[state]}</span>}
    </>}>{p.diff || diffWhy(p) || (asks && !asksOut) ? <>
      {!asksOut && asks}
      <DiffBody p={p} />
    </> : null}</Fold>
  );
});

/** 그 자리에서 내용만 보일 수 있는 일인지: 끝난 도구·고친 파일 하나(보조 에이전트는 제 칸과 안의 일이 있음) */
export const isLoneWork = (p) => (p?.kind === 'tool' ? p.group !== 'agent' : p?.kind === 'diff') && p.status !== 'running';
/**
 * 줄 이름이 곧 그 일의 이름인 줄(name)을 펼친 안(TurnProgress.jsx). 단계 줄을 되풀이하지 않고 승인 글·까닭·내용을 바로 보여요(폰 WorkSheet.jsx 의 명령 카드·OneStep 과 같은 정보).
 * failed: 줄이 이미 "실패"라고 말함
 */
export function LoneWork({ p, name = '', failed = false }) {
  const { t } = useT();
  const board = useContext(TaskBoardCtx);
  const boardTask = board?.get(p.task?.id);
  const going = !!p.task?.id && !['', 'done'].includes(partTaskState(p, board) || ''); // 따로 도는 명령의 "돌고 있음 · 2분"
  const link = useOpenLink(p);
  const diff = p.kind === 'diff';
  const command = p.group === 'command' && !!p.input; // "$ npm test" 가 무슨 일인지 말해요
  const why = diff ? '' : failNote(p);
  const note = boardTask?.summary || (why ? '' : p.note);
  // 상태는 줄의 이름과 견주지 않아요(명령에 "멈춤"이 들었을 수 있음). 줄이 이미 말하는 것만 빼요: "실패"(failed)와, 이름 앞에 붙는 "거절함 · "·"막힘 · "
  const word = STATUS_LABEL[shownStatus(p)] || '';
  const state = (failed && p.status === 'error') || (p.task?.id && p.status === 'stopped') || saysState(name, p) ? '' : word;
  const words = [...[diff ? t('chat.approval.tools.edit') : command ? '' : stepLabel(p), p.hidden ? t('ai.parts.hidden') : ''].filter((x) => x && !name.includes(x)), ...(state ? [state] : [])];
  const count = diff && (p.added > 0 || p.removed > 0);
  const said = words.length > 0 || count || going || !!link;
  const asks = askLines(p);
  const full = asks || why || note || (diff ? p.diff || diffWhy(p) : p.input || shownOutput(p) || p.images?.length || toolMeta(p));
  return (
    <div className="part-lone">
      {asks}
      {why && <p className="part-why selectable">{why}</p>}
      {note && <p className="part-note">{note}</p>}
      {(said || !full) && <p className="part-lone-line">{words.map((x) => <span key={x}>{x}</span>)}{count && <DiffCount added={p.added} removed={p.removed} />}{going && <TaskTail p={p} />}{!said && <span>{t('ai.tasks.state.done')}</span>}{link}</p>}
      {diff ? <DiffBody p={p} /> : <ToolBody p={p} meta={toolMeta(p)} />}
    </div>
  );
}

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
// 펼치면 단계가 바로 보입니다(같은 종류 묶음의 접은 줄을 다시 두지 않음, 정함 166). 안의 줄은 맨 위에 있을 때와 같은 번호로 펼침 상태를 기억합니다.
const RunPart = memo(function RunPart({ r, k, sid }) {
  useT(); // 언어를 바꾸면 다시 그림
  const s = runSummary(r.items);
  return (
    <Fold k={k} match={useFound(r)} why={failNote(r)} whyShut className="part-run" head={<>
      <StatusMark status={['error', 'denied', 'blocked'].includes(s.status) ? 'done' : s.status} kind={runKind(r.items)} />
      <span className="part-label" title={s.text}>{s.label}</span>
      {s.target && <span className="part-target" title={s.target}>{shownTarget(s.target)}</span>}
      {s.tail.map((t) => <span key={t.status} className={`part-state ${t.status}`}>{t.text}</span>)}
    </>}>
      <div className="part-list">{r.items.flatMap((x) => (x.kind === 'group' ? x.items : [x])).map((p) => <WorkPart key={p.id} p={p} k={`${sid}:${p.id}`} />)}</div>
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
  return <span className="part-count">{added > 0 && <b className="add">+{num(added)}</b>}{added > 0 && removed > 0 && ' '}{removed > 0 && <b className="del">−{num(removed)}</b>}</span>;
}
/** 승인 칸의 바꿀 내용(줄마다 "+"·"-"·" "로 시작)에서 넣는 줄·지우는 줄 수 */
export function approvalDiffCount(detail) {
  let added = 0;
  let removed = 0;
  for (const l of String(detail || '').split('\n')) { if (l.startsWith('+')) added++; else if (l.startsWith('-')) removed++; }
  return { added, removed };
}

// 고칠 내용 칸의 색 뜻: 머리글("수정할 내용")과 나눠 짧게 둡니다(좁은 칸에서 머리글이 넘치지 않게).

// 승인 대기 칸: 이 Mac 의 주 창에서만 [거절]/[승인]을 누를 수 있습니다(답은 메인 프로세스가 사람이 실제로 누른 입력인지 확인한 뒤 받음).
function ApprovalCard({ p, req, onToast, onSplit }) {
  const { t } = useT();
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
  // 도구 승인: 가운데 창과 같은 카드(ApprovalAsk)
  if (!isFlowCard(req) && req.kind !== 'mentionReply' && !req.svcBot) return <ApprovalAsk key={req.id} req={req} onSplit={onSplit} onAnswer={(a) => answerApproval(req, a, onToast)} />;
  if (!isFlowCard(req)) return <PlainApprovalCard key={req.id} req={req} onToast={onToast} />;
  const { title } = describeApproval(req);
  async function answer(a) {
    setBusy(true);
    setError('');
    try {
      await sendAnswer(req.id, a, onToast);
    } catch (e) {
      setError(e.message);
      onToast?.(e.message, null, 'error');
    } finally {
      setBusy(false);
    }
  }
  const [deny, ask, run] = foreignChoices(t);
  // 남의 글 확인 카드(3a-2): 승인 창·폰 시트와 같은 선택과 설명(core/flowStart.mjs: 글자 단추 [묻지 않고 실행](위험), 단추 [취소]·[묻고 실행](기본)). 계속 허용은 없어요.
  return (
    <div className="ai-approval pending" tabIndex={-1} data-request-id={req.id} role="group" aria-label={title}>
      <div className="ai-approval-head"><Icon.Shield size={16} /><b>{title}</b><DockPager /></div>
      <p className="ai-approval-sum">{req.flow?.handoff ? handoffText(t).gateLabel : flowStartText(t).foreignTask} · 「{req.flow?.title || req.detail || ''}」</p>
      <p className="approval-reason">{flowStartText(t).foreignNote}</p>
      {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
      <div className="ai-approval-foot">
        <button type="button" className="btn sm" disabled={busy} onClick={() => answer(deny.answer)}>{deny.label}</button>
        <button type="button" className="btn sm primary" disabled={busy} onClick={() => answer(ask.answer)}>{ask.label}</button>
        <button type="button" className="btn sm text danger-text foot-aside" disabled={busy} onClick={() => answer('once')}>{run.label}</button>
      </div>
    </div>
  );
}

/** 서비스 봇 확인·답변 공유: 보일 것이 도구 승인과 달라 카드 모양을 따로 둬요. 가려진 내용이 있으면 [끝까지 보기]가 먼저인 것은 ApprovalAsk 와 같아요. */
function PlainApprovalCard({ req, onToast }) {
  const { t } = useT();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { title, detail, label } = describeApproval(req);
  const { asked, warn } = approvalContext(req);
  // 1~3줄의 명령·내용은 접기 머리("실행할 명령 · 1줄 ⌄") 없이 코드만(제목이 이미 무엇인지 말함, 최종 검토 M3·N3)
  const bare = !req.diff && req.lines > 0 && req.lines <= 3;
  const [open, setOpen] = useState(!(req.lines > 12));
  const v = useMemo(() => partsView(req), [req]); // 도구 승인: 가운데 창과 같은 칸
  const once = onceOf(req, v);
  const read = useReview({ req, skip: !!req.truncated, hidden: !v && !!detail && !bare && !open });
  useLayoutEffect(() => { if (read.view.openAll) setOpen(true); }, [read.view.openAll]);
  async function answer(a) {
    if (a !== 'deny' && read.unread) return;
    setBusy(true);
    setError('');
    try {
      await sendAnswer(req.id, a, onToast);
    } catch (e) {
      setError(e.message);
      onToast?.(e.message, null, 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div ref={read.box} className="ai-approval approval-read pending" tabIndex={-1} data-request-id={req.id} role="group" aria-label={title}>
      <div className="ai-approval-head"><Icon.Shield size={16} /><b>{title}</b><DockPager /></div>
      {/* 도구·요약: 승인 칸 안에서는 기록 한 줄이 같은 글을 이미 보여 숨겨요(styles.css .ai-dock .ai-approval-sum.tool) */}
      <p className="ai-approval-sum tool">{toolLabel(req)}{req.summary ? ` · ${req.summary}` : ''}</p>
      {asked && <p className="approval-reason warn">{sentenceLines(warn)}</p>}
      {/* 묻는 까닭(보호 파일에 닿을 수 있어 앱이 물을 때, Codex 가 알려 준 까닭 등). 승인 창(ApprovalDialog)과 같은 글 */}
      <SvcWhy req={req} view={read.view} />
      {req.outside &&<p className="approval-reason warn">{sentenceLines(t(typeof req.roomId === 'string' ? 'ai.parts.outsideTask' : 'ai.parts.outsideRef'))}</p>}
      {req.truncated && <p className="approval-reason warn">{sentenceLines(t('ai.parts.tooLong'))} <OpenWhole req={req} /></p>}
      <OnlyDeny req={req} v={v} once={once} />
      {req.unseen && !v && <p className="approval-reason warn">{t('ai.permit.unseen')}</p>}
      {v ? <AskParts req={req} v={v} view={read.view} /> : detail && (bare ? <ApprovalDetail text={detail} /> : (
        <div className={`part part-plain${open ? ' open' : ''}`}>
          <button type="button" className="part-head" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
            {req.diff ? <><span className="part-label" title={label}>{label}</span><DiffCount {...approvalDiffCount(detail)} /></> : <span className="part-label" title={label}>{label}{req.lines > 0 ? ` · ${t('ai.parts.lines', { n: req.lines })}` : ''}</span>}
            <span className="part-caret"><Icon.Chevron open={open} size={12} /></span>
          </button>
          {open && <div className="part-body"><ApprovalDetail text={detail} diff={req.diff} /></div>}
        </div>
      ))}
      <i ref={read.end} className="pm-end" aria-hidden="true" />
      {error && <div className="error-text" role="alert">{sentenceLines(error)}</div>}
      <div className="ai-approval-foot">
        <span className="grow" />
        {/* 거절은 보통 단추, 주 단추([한 번 승인])는 줄 오른쪽 끝(폰 승인 시트와 같은 단추·차례). */}
        <button type="button" className="btn sm" disabled={busy} onClick={() => answer('deny')}>{t('ui.reject')}</button>
        {once === 'once' && <button type="button" className="btn sm primary" disabled={busy || req.truncated || (read.unread && !read.review)} title={read.unread ? t('ai.permit.toEnd') : undefined} onClick={read.review ? read.openToEnd : () => answer('once')}>{read.review ? t('ai.permit.review') : approveLabel(req)}</button>}
      </div>
    </div>
  );
}

// 계획 승인 카드(Claude 계획 모드의 ExitPlanMode): 계획을 Markdown 으로 보이고, [진행하기 | ⌄](다음 승인 방식 고르기)·[더 다듬기].
// Claude Code 의 "Yes, and auto-accept edits / Yes, and manually approve edits / No, keep planning" 과 같은 선택입니다.
// 긴 계획은 처음에 접어 두고(앞부분만), [전체 펼치기]로 모두 봅니다.
export const PLAN_FOLD_LINES = 20;
/** 계획 글: 답처럼 대화 폭 그대로. 길면 스무 줄까지 보이고 펼쳐요 */
function PlanBody({ text, id }) {
  const { t } = useT();
  const [all, setAll] = useState(false);
  const lines = String(text || '').split('\n').length;
  const long = lines > PLAN_FOLD_LINES;
  return (
    <div className="ai-plan-doc" data-plan={id}>
      <div className="ai-plan-top"><Icon.List size={14} /><span>{t('ai.parts.planLabel')}</span></div>
      <div className={`ai-plan-body selectable${long && !all ? ' folded' : ''}`}><MemoMarkdown conversation text={text || ''} className="ai-text chat-prose" /></div>
      {long && <button type="button" className="pm-more ai-plan-more" aria-expanded={all} onClick={() => setAll((v) => !v)}>{all ? t('session.info.less') : t('ai.parts.expandAll', { n: lines })}<Icon.Chevron open={all} size={12} /></button>}
    </div>
  );
}
/** 계획에 답하는 낮은 줄: 이대로 진행할까요? [더 다듬기] [진행하기 | ⌄]. ⌄ 에서 진행한 뒤 묻는 방식을 골라요. */
function PlanBar({ req, onToast, onRefine = null, onSee = null, wait = false }) {
  const { t } = useT();
  const root = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [menu, setMenu] = useState(null);
  const [refine, setRefine] = useState(false);
  const modes = planChoicesShown(req);
  async function answer(a) {
    setBusy(true);
    setError('');
    try { await sendAnswer(req.id, a, onToast); } catch (e) { setError(e.message); onToast?.(e.message, null, 'error'); } finally { setBusy(false); }
  }
  const gate = usePressGate();
  const first = useRef(modes[0].value);
  useLayoutEffect(() => { if (first.current !== modes[0].value) { first.current = modes[0].value; gate?.hold(true); } }, [modes[0].value]); // 시작할 방식이 바뀐 순간의 누름은 앞의 것에 하던 것
  const more = () => { if (!onRefine || refine) return void answer('deny'); gate?.hold(); setRefine(true); onRefine(); }; // [더 다듬기]를 이어 눌러 곧바로 답하지 않게
  return (
    <div ref={root} className="pm-bar">
      <div className="pm-bar-text"><b>{t(refine ? 'ai.parts.planRefine' : 'ai.parts.planGo')}</b><span>{t(refine ? 'ai.parts.planRefineHint' : onSee ? 'ai.parts.planAway' : 'ai.parts.planGoHint', { mode: modes[0].label })}</span>
        {error && <span className="error-text" role="alert">{sentenceLines(error)}</span>}</div>
      <button type="button" className="btn" disabled={busy} onClick={more}>{t(refine ? 'ai.parts.planJustKeep' : 'ai.parts.keepPlanning')}</button>
      {onSee ? <button type="button" className="btn primary" disabled={busy} onClick={onSee}>{t('ai.parts.planSee')}</button> : <span className="pm-split">
        <button type="button" className="btn primary" disabled={busy || wait || req.truncated} onClick={() => answer(modes[0].value)}>{t('ai.parts.approveGo')}</button>
        {modes.length > 1 && <button type="button" className="btn primary" disabled={busy || wait || req.truncated} aria-haspopup="menu" aria-label={t('ai.parts.afterLabel')} title={t('ai.parts.afterLabel')} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.Down size={14} /></button>}
      </span>}
      {menu && !onSee && <Menu anchor={menu} align="right" up width={300} label={t('ai.parts.afterLabel')} className="pm-menu" onClose={() => setMenu(null)}>
        <div className="pm-menu-head"><b>{t('ai.parts.after')}</b><span>{t('ai.parts.afterPick')}</span></div>
        {modes.map(({ value: v, label, description: desc }) => <button key={v} type="button" role="menuitem" className="menu-item pm-scope" onClick={() => { setMenu(null); answer(v); }}><span className="mi-label"><b>{label}</b>{desc && <small>{desc}</small>}</span></button>)}
      </Menu>}
    </div>
  );
}
// 계획 승인: 대화 안에 계획 글이 보이면 입력칸 위에는 단추 줄만(full 이 아님), 글이 대화에 없거나 가운데 창이면 글까지 함께.
// onSee: 그 글이 아직 화면에 보인 적이 없으면(lib/planSight.js) [진행하기] 대신 [계획 보기]. wait: 보이는지 아직 재지 못한 동안에는 [진행하기]를 꺼요
function PlanCard({ p, req, onToast, onRefine = null, full = true, onSee = null, wait = false, dialog = false }) {
  const { t } = useT();
  if (!req) {
    return (
      <div className="ai-approval ai-plan">
        <div className="ai-approval-head"><Icon.CheckAll size={16} /><b>{t('ai.parts.planCheck')}</b><DockPager /></div>
        <p className="hint">{sentenceLines(t('ai.parts.approveInMain'))}</p>
      </div>
    );
  }
  return (
    <div className="pm ai-approval ai-plan pending" tabIndex={-1} data-request-id={req.id} data-autofocus={dialog || undefined} role="group" aria-label={t('ai.parts.planApproval')}>
      {full && <div className="pm-scroll"><PlanBody text={req.detail} /></div>}
      {req.truncated && <p className="pm-warn pm-bar-warn">{sentenceLines(t('ai.parts.planTooLong'))} <OpenWhole req={req} /></p>}
      <PlanBar req={req} onToast={onToast} onRefine={onRefine} onSee={full ? null : onSee} wait={!full && wait} />
      <DockPager />
    </div>
  );
}

/**
 * 가운데 창으로 뜬 계획 승인(내 AI 창이 닫혀 있거나 다른 곳을 볼 때): 일반 도구 승인 창([거절]) 대신
 * 말풍선의 계획 카드와 같은 제목·Markdown·[더 다듬기]·[진행하기]·승인한 뒤의 방식을 보입니다. ×·Esc 는 창만 닫습니다(카드에 남음).
 */
export function PlanDialog({ req, more = 0, onToast = null, onRefine = null, onDismiss }) {
  const { t } = useT();
  return (
    <Modal title={t('ai.parts.planCheck')} desc={[approvalRoomName(req), aiLabelOf(req.ai) || '', more > 0 ? t('ai.permit.moreWait', { n: more }) : ''].filter(Boolean).join(' · ')} size="lg ask-win" lockOutside onClose={onDismiss} className="pm-plan-modal">
      <PlanCard p={req} req={req} onToast={onToast} onRefine={onRefine} dialog />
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
export function ApprovalDock({ list, index, onPick, onToast, onSplit = null, onRefine = null, onPlanShown = null, dockRef, note = '' }) {
  const { t } = useT();
  const cur = index < 0 ? null : list[index];
  const { ctx, bind, said } = usePressGuard(cur ? cur.id : null, { pending: list }); // 답한 뒤 같은 자리에 온 다음 요청이 이어 누른 손에 답해지지 않게
  const plan = usePlanSight(dockRef, cur?.read && dockedWaitKind(cur.req, cur.part) === 'plan' ? cur.id : null, { onShow: onPlanShown, gate: ctx.gate });
  if (!cur) return null;
  const n = list.length;
  const go = (delta) => { const { id } = list[dockStep(index, delta, n)]; onPick(id); if (showPlan(dockRef?.current, id)) onPlanShown?.(id); };
  return (
    <div className="ai-dock" ref={dockRef} role="region" aria-label={t('ai.dock.label')} {...bind}>
      <PressGuardCtx.Provider value={ctx}><DockPagerCtx.Provider value={{ index, n, go }}>
        <ApprovalPart key={cur.id} p={cur.part} req={cur.req} onToast={onToast} onSplit={onSplit} onRefine={onRefine} read={cur.read && plan.sight !== 'none'} onSee={plan.sight === 'away' ? plan.go : null} wait={!plan.sight} />
      </DockPagerCtx.Provider></PressGuardCtx.Provider>
      {said}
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
function ApprovalPart({ p, req, onToast, onSplit = null, onRefine = null, read = false, docked = null, onSee = null, wait = false }) {
  const { t } = useT();
  const undo = useApprovalUndo(p.undo);
  const [undoError, setUndoError] = useState('');
  const dock = useContext(Docked);
  const gate = usePressGate();
  if (p.state === 'pending' && req && dock?.ids.has(req.id)) {
    if (dockedWaitKind(req, p) === 'plan' && req.detail) return <PlanBody text={req.detail} id={req.id} />; // 계획은 대화에서 읽고, 답은 입력칸 위에서
    if (docked && docked.first !== p.id && dockedWaitKind(null, p) !== 'plan') return null;
    return <DockedRow req={req} p={p} count={docked?.count || 1} onGo={() => dock.focus(req.id)} />;
  }
  // 승인 칸 밖에 그려지는 카드도 이어 누르기를 막아요(승인 칸·창은 이미 감싸 있음)
  if (p.state === 'pending' && req && !gate) return <PressGuard ids={req.id}><ApprovalPart p={p} req={req} onToast={onToast} onSplit={onSplit} onRefine={onRefine} read={read} docked={docked} /></PressGuard>;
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
  if (p.state === 'pending') return plan ? <PlanCard p={p} req={req} onToast={onToast} onRefine={onRefine} full={!read} onSee={onSee} wait={wait} /> : <ApprovalCard p={p} req={req} onToast={onToast} onSplit={onSplit} />;
  if (plan) {
    const ok = p.state === 'once' || String(p.state).startsWith('plan-');
    const line = (
      <div className="part part-line">
        <div className="part-head static">
          {ok ? <Icon.Check size={14} className="part-ok" /> : <Icon.Info size={14} className="part-dim" />}
          <span className="part-label">{planStateLabel(p.state, { codex: p.tool !== 'ExitPlanMode', go: p.go, goMode: p.goMode })}</span>
        </div>
      </div>
    );
    // 답한 뒤에도 무엇을 승인했는지 그 자리에서 다시 읽어요
    return keptPlan(p) ? <><PlanBody text={p.planText} />{p.planCut && <p className="hint">{t('ai.parts.planCut')}</p>}{line}</> : line;
  }
  const ok = p.state === 'once' || p.state === 'room' || p.state === 'rule';
  // 묻지 않기로 한 것은 무엇을 묻지 않는지 그대로 적어요(카드에서 선택한 줄과 같은 범위). 되돌렸으면 다시 묻는다고 말해요
  const quiet = quietLabel(p);
  return (
    <div className="part part-line">
      <div className="part-head static">
        {ok ? <Icon.Check size={14} className="part-ok" /> : p.state === 'stopped' ? <Icon.Info size={14} className="part-dim" /> : <Icon.Shield size={14} className="part-bad" />}
        {/* 계속 승인의 글은 카드에서 고른 그대로(예: MCP 도구는 "이 세션 동안 이 도구 허용") */}
        <span className="part-label">{quiet ? askedText(p, { undone: undo === 'done' }) : APPROVAL_STATE[p.state] || p.state}</span>
        {quiet && undo === 'can' ? <AskUndo a={p} onError={setUndoError} /> : <span className="part-target">{toolLabel(p)}{p.summary ? ` · ${p.summary}` : ''}</span>}
      </div>
      {undoError && <p className="error-text" role="alert">{sentenceLines(undoError)}</p>}
    </div>
  );
}

/**
 * AI 가 사람에게 물은 질문(Claude AskUserQuestion·Codex 사용자 입력 요청·ACP 입력 요청)의 읽기 전용 카드:
 * 질문, 보기(설명·미리보기), 여러 개 고르기 여부, 고른 답(직접 입력 포함)을 보입니다. 답을 기다리는 동안은 승인 줄의 선택 카드가 답을 받으므로 한 줄만 둡니다.
 */
export function QuestionPart({ p }) {
  const { t } = useT();
  if (p.state === 'asking') return null; // 입력칸 위 카드와 진행 줄("답을 기다려요")이 이미 알려요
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
 * flat: 접은 줄을 누른 자리(TurnProgress.jsx). 접은 줄이 이미 요약을 말해서, 다시 묶지 않고 단계를 바로 보여요
 */
export const PartList = memo(function PartList({ parts, sid, approvals, onToast, streaming = false, runs = true, flat = false }) {
  const outer = useContext(SubParts);
  const nested = nestParts(joinAsks(parts)); // 승인한 요청은 그 도구의 줄에
  // 보조 AI 안의 조각은 그 칸 아래로(바깥 목록이 이미 떼어 준 것도 함께 씀)
  const ctx = nested.kids.size ? { kids: new Map([...(outer?.kids || []), ...nested.kids]) } : outer;
  // 자세히: 같은 종류도 묶지 않고 이어진 일도 접지 않아, 도구마다 한 줄씩 보입니다.
  const verbose = useContext(PartsView) === 'verbose' || flat;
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

// 끝난 차례의 일을 접은 한 줄: "6분 24초 동안 작업함 ›"(설계 agent-progress 셋째 판). 무엇을 했는지와 할 일은 펼친 목록에서 봐요.
// 도는 동안의 접은 줄(QuietTurn)과 같은 열쇠·sid 를 써서 펼친 상태가 끝난 뒤에도 이어져요. 대화 안 찾기(⌘F)의 찾는 말이 안에 있으면 펼칩니다.
// failed: 차례가 실패·중지로 끝남(까닭은 바로 아래 오류 줄이 말함)
function WorkFold({ work, sid, foldKey = sid, took, failed = false, onToast }) {
  useT(); // 언어를 바꾸면 다시 그림
  return <StepFold k={`${foldKey}:work`} className={`part-work${failed ? ' failed' : ''}`} label={doneLabel(took)} parts={work} sid={sid} withTodo onToast={onToast} />;
}

/**
 * 끝난 차례의 조각(기록 줄): 보기 방식이 간단히면 답 글 앞의 일을 한 줄로 접고(lib/aiParts.js 의 turnFold), 기다리는 승인·질문·오류 알림은 그 아래에 둡니다.
 * 보통·자세히는 PartList 그대로. took: 그 차례에 걸린 시간(ms, 모르면 0) · answer: 답 글이 따로 있는지(없으면 끝의 본 글을 밖에 둠) · failed: 차례가 실패·중지로 끝났는지
 * foldKey: 접은 줄의 펼침 열쇠(기본 sid). 끼워 넣은 말로 나눈 앞 묶음은 sid 는 차례 것(안의 칸은 진행 중 펼친 그대로)·접은 줄만 묶음마다 따로
 */
export const TurnParts = memo(function TurnParts({ parts, sid, foldKey = sid, took = 0, answer = true, failed = false, onToast }) {
  const mode = useContext(PartsView);
  const { work, after } = turnFold(joinAsks(parts), { mode, answer });
  if (!work.length) return <PartList parts={after} sid={sid} onToast={onToast} />;
  return (
    <>
      <WorkFold work={work} sid={sid} foldKey={foldKey} took={took} failed={failed} onToast={onToast} />
      <PartList parts={after} sid={sid} onToast={onToast} />
    </>
  );
});

// 파일 줄 앞의 30px 칸: 그림이면 작은 보기(못 받으면 그림 아이콘), 글이면 문서, 나머지는 코드
function FileMark({ f, opener }) {
  const kind = fileKind(f.file);
  const image = kind === 'image';
  const [src, setSrc] = useState(null);
  useEffect(() => {
    if (!image || !opener?.localImage) return undefined;
    let alive = true;
    opener.localImage(f.path).then((x) => alive && setSrc(x), () => {});
    return () => { alive = false; };
  }, [image, opener, f.path, f.added]);
  return <span className="file-mark" aria-hidden="true">{src ? <img src={src} alt="" draggable={false} /> : image ? <Icon.Image size={15} /> : kind === 'doc' ? <Icon.Doc size={15} /> : <Icon.Code size={15} />}</span>;
}

// 바뀐 파일 카드의 파일 한 줄: 누르면 오른쪽 칸에서 바뀐 곳이 표시된 채로 열고, 열 수 없는 파일은 그 자리에서 고친 내용을 펼쳐요(찾는 말이 든 줄은 늘 펼침).
function ChangedFile({ f, k, opener, dir = '', kept = false }) {
  const { t } = useT();
  const [own, toggle] = useOpen(k);
  const can = !!opener && openable(f.part, opener.folder);
  const found = useFoundAny([{ kind: 'diff', file: f.file, diff: f.diff }]);
  const open = !!f.diff && (found || (!can && own));
  const image = fileKind(f.file) === 'image';
  const inner = <>
    <FileMark f={f} opener={can ? opener : null} />
    <span className="file-name">{String(f.file || '').split('/').pop()}{dir && <small>{dir}</small>}</span>
    {f.hidden && <span className="file-end">{t('ai.parts.hidden')}</span>}
    <span className="file-end">{kept ? <span>{t('ai.parts.kept')}</span> : f.created && <span>{t(image ? 'ai.parts.newImage' : 'session.info.newFile')}</span>}<DiffCount added={f.added} removed={f.removed} /></span>
  </>;
  return (
    <li className="file-item">
      {can || f.diff ? <button type="button" className="file-line" title={f.path || f.file} {...(can ? {} : { 'aria-expanded': open })} onClick={can ? () => opener.open(f.path, 0, 0, { ...f.part, diff: f.diff }) : toggle}>{inner}</button>
        : <div className="file-line" title={f.path || f.file}>{inner}</div>}
      {open && <DiffText text={f.diff} onLine={can ? (line) => opener.open(f.path, line) : null} />}
    </li>
  );
}

/**
 * 답 끝의 "바뀐 파일 3개" 카드(확정 시안 3): 이 답에서 끝난 고친 파일 조각(parts)과, 작업 전후로 참고 폴더를 견줘 찾은 변경
 * (changed: 도구가 알리지 않은 변경, electron/folderChanges.mjs)을 파일마다 한 줄로 모읍니다. 새로 만든 파일은 "새 파일"·"새 그림"으로 표시합니다.
 * undo: 머리의 [되돌리기]와 그 안내({ button, note, armed, kept }, AiChat.jsx useUndo). 명령으로 바뀐 파일은 되돌리기 보관에 없어서, [되돌리기]를 한 번 누른 동안과 되돌린 뒤에 그 줄(kept)에 "그대로 남음"을 보여요.
 */
export function ChangedFiles({ parts, changed, sid, bg = null, bgUndo = null, undo = null }) {
  const { t } = useT();
  const opener = useContext(FileOpener);
  const review = useContext(ReviewOpen);
  const [all, setAll] = useState(false);
  const query = useContext(FindQuery);
  const c = changedFiles(parts, changed);
  // 차례 사이 편집(설계 agent-activity D2): 이 카드의 파일 수에 더하고(이미 센 이름은 빼요), 아래에 묶음마다 누가·어떤 파일·되돌리기
  const between = bg?.length ? bgSummary(bg, c.files.map((f) => String(f.file || '').split('/').pop())) : null;
  const total = c.files.length + (between?.n || 0);
  // 접힌 줄에 그대로 남는 파일이 있으면 [되돌리기]를 한 번 누를 때 펼쳐요
  const hidden = !!undo?.armed && c.files.slice(FILES_SHOWN).some((f) => undo.kept?.has(f.key));
  useEffect(() => { if (hidden) setAll(true); }, [hidden]);
  if (!total) return null;
  const nameOf = (f) => String(f.file || '').split('/').pop();
  const names = new Map();
  for (const f of c.files) names.set(nameOf(f), (names.get(nameOf(f)) || 0) + 1);
  const more = all || query || c.files.length <= FILES_SHOWN + 1 ? 0 : c.files.length - FILES_SHOWN;
  return (
    <section className="part-files" aria-label={t('review.count', { n: total })}>
      <header className="files-head">
        <b>{t('review.count', { n: total })}</b>
        {/* 차례 사이에 바뀐 파일은 이 차례의 범위에 없어서, 섞이면 커밋하지 않은 변경 전체로 열어요. */}
        {review && <button type="button" className="link-btn part-review" onClick={() => review(c.files, between ? 'uncommitted' : 'turn')}>{t('review.review')}</button>}
        {undo?.button}
      </header>
      {c.files.length > 0 && <ul className="file-list" role="list">{(more ? c.files.slice(0, FILES_SHOWN) : c.files).map((f) => <ChangedFile key={f.key} f={f} k={`${sid}:changed:${f.key}`} opener={opener} dir={names.get(nameOf(f)) > 1 ? String(f.file || '').split('/').slice(0, -1).join('/') : ''} kept={!!undo?.kept?.has(f.key)} />)}</ul>}
      {more > 0 && <button type="button" className="turn-more files-more" onClick={() => setAll(true)}>{t('ai.did.more', { n: more })}</button>}
      {undo?.note}
      {between && <div className="part-between"><p className="part-between-head">{t('ai.tasks.between')}</p><BgEditList items={bg} undo={bgUndo} /></div>}
    </section>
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
