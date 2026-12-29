// 내 AI 화면의 일하는 과정(단계 줄)과 입력칸 위 칸. Mac(app/src/components/AiParts.jsx)과 같은 흐름을 손가락에 맞게 그립니다.
//   · 계산은 모두 공용 순수 함수(@app/lib/aiParts.js: turnFold·groupParts·runParts·runSummary·todoStrip·dockParts …)를 그대로 씁니다.
//   TurnParts   끝난 차례: 간단히면 "6분 24초 동안 작업함 ›"(눌러 한 일 목록, TurnProgress.jsx) + 답 아래 밖에 둘 것, 보통·자세히는 접지 않음(자세히는 묶지 않고 모두)
//   PartList    단계 줄 목록(도구 한 줄마다 종류 아이콘·이름·대상·상태·+/−, 같은 종류 묶음·이어진 일 접기). 일하는 중에도 같은 줄을 차례대로 그림
//   LiveText    일하는 중 글 "명령을 실행하는 중 · 1분 3초"(지금 하는 일은 lib/aiDoing.js, 1초마다 이 글만 다시 그림): 입력칸 위 상태 줄(AiTasks.jsx StatusStrip)의 앞부분
//   TodoStrip   일하는 중 입력칸 위의 할 일 줄 · AiDock 입력칸 위에 모은 기다리는 승인·질문·계획 카드
import React, { createContext, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Markdown } from '@app/lib/markdown.jsx';
import { usePacedText } from '@app/lib/pacedReveal.js';
import { useT } from '@app/lib/i18n.jsx';
import {
  APPROVAL_STATE, STATUS_LABEL, askedText, blockedText, dockIndex, dockedGroup, dockedWaitKind, dockedWaitText, dockParts, dockStep, showPlan, elapsedText, groupLabel, groupParts, keptPlan, groupStatus, planStateLabel, questionAnswer, QUESTION_STATE_LABEL, nestParts, runParts, runSummary,
  failNote, partTarget, shownTarget, thinkingLabel, todoLabel, todoStrip, toolMeta, turnFold,
} from '@app/lib/aiParts.js';
import { Icon, haptic } from './parts.jsx';
import { DiffN } from './Review.jsx';
import { AgentOpen } from './agentOpen.js';
import { agentRefOf } from '@app/lib/agentPane.js';
import { joinAsks, toldAsks } from '@app/lib/askRows.js';
import { doneLabel, liveAgents, nowDoing } from '@app/lib/turnProgress.js';
import { QuietTurn, StepFold } from './TurnProgress.jsx';
import { usePressGuard } from '@app/lib/pressGuard.js';
import { useKeyboardHold, yieldKeyboard } from './keyboard.js';
import { usePlanSight } from '@app/lib/planSight.js';
import { ApprovalCard, ApprovalContext, PlanText } from './Approvals.jsx';
import { asksOf, toolName } from './aiState.js';
import { doingLabel, useDoing } from '@app/lib/aiDoing.js';
import { liveLine, agoText } from '@app/lib/format.js';
import { LIVE_STATES, hasRunningCommand, partTaskState, quietFor, span, stateWord } from '@app/lib/aiTasks.js';
import { Shimmer } from '@app/ui/Shimmer.jsx';
import { stepLabel } from '../../../app/electron/ai/toolSteps.mjs';
import { shownOutput, shownStatus } from '../../../app/electron/ai/denyText.mjs';

// 작업판(Mac 이 보낸 extra.tasks, 설계 agent-visibility): 기록·진행 속 보조 AI 줄이 차례가 끝난 뒤에도 지금 상태를 보이고,
// 일하는 중 줄이 "보조 에이전트 2개"·"소식 없음"을 셉니다. byId 가 null 이면(옛 Mac·작업판을 주지 않는 플랫폼, aiFeed.js feedBoard) 조각의 상태만 봅니다.
// offAt: Mac 이 끊긴 때(이어져 있으면 0). 그동안은 도는지 알 수 없어 시계를 그때에 멈추고, 고리·반짝임을 그리지 않고, 멈추기 단추를 꺼 둬요.
export const Board = createContext({ byId: null, skew: 0, heardAt: 0, lastAt: 0, offAt: 0 });
export function TaskBoard({ tasks, skew = 0, heardAt = 0, offAt = 0, children }) {
  const value = useMemo(() => {
    const list = Array.isArray(tasks) ? tasks : [];
    const live = list.filter((x) => LIVE_STATES.has(x.state));
    return { byId: Array.isArray(tasks) ? new Map(list.map((x) => [x.id, x])) : null, skew, heardAt, lastAt: Math.max(0, ...live.map((x) => Number(x.lastAt) || 0)), offAt };
  }, [tasks, skew, heardAt, offAt]);
  return <Board.Provider value={value}>{children}</Board.Provider>;
}

// 보조 AI·백그라운드 명령 줄의 작업 상태 꼬리: "돌고 있음 · 2분 10초", "한도로 멈춤"(잘 끝난 것은 꼬리 없음)
function TaskTail({ p }) {
  const board = useContext(Board);
  const st = partTaskState(p, board.byId);
  const live = LIVE_STATES.has(st);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!live || board.offAt) return undefined;
    const timer = setInterval(() => { if (!document.hidden) setNow(Date.now()); }, 10e3); // 앱이 뒤에 있으면 건너뜀
    return () => clearInterval(timer);
  }, [live, board.offAt]);
  if (!st || st === 'done') return null;
  const since = board.byId?.get(p.task.id)?.startedAt || p.startedAt || 0;
  const tone = st === 'failed' ? ' error' : st === 'limit' || st === 'waiting' || st === 'paused' ? ' warn' : '';
  return <span className={`ai-step-state task${tone}`}>{stateWord(st)}{live && since ? ` · ${span((board.offAt || now) - board.skew - since)}` : ''}</span>;
}

// 단계 줄 안에서 필요한 바깥 값: 누구의 대화인지(승인 줄의 주어)·글을 어떻게 그릴지·자세히인지·기다리는 승인 칸 연결
// 안에 든 것이 있는 줄을 모두 펼친 채 그려요: 펼친 모양을 한꺼번에 볼 때(시험·견본 그림)와 승인한 일 하나만 연 판(WorkSheet.jsx). 그 밖의 화면은 늘 닫힌 채 시작해요.
export const StepsOpen = createContext(false);
const Steps = createContext({ ai: '', scope: null, textAs: 'quiet', verbose: false, awaiting: false, me: null, streamingId: '' });
// 입력칸 위 승인 칸에 올라가 있는 요청 번호들({ ids: Set, focus(id) }): 말풍선 안에는 그 자리의 한 줄만 남기고, 누르면 승인 칸으로 갑니다.
const Docked = createContext(null);

// 줄 앞의 표시: 끝난 줄도 도는 줄도 흐린 종류 아이콘(Mac 과 같은 표). 도는 표시(O 고리)는 입력칸 위 상태 줄 하나에만 둬요(2026-12-22 소유자 결정).
const KIND_ICON = { read: Icon.Doc, search: Icon.Search, command: Icon.Terminal, web: Icon.Globe, mcp: Icon.Plug, agent: Icon.Bot, hook: Icon.Bolt, imageView: Icon.Image, imageGen: Icon.Image, browser: Icon.Globe, control: Icon.Laptop, edit: Icon.Edit, run: Icon.Layers };

function Mark({ status, kind = '' }) {
  const { t } = useT();
  const { awaiting } = useContext(Steps);
  if (status === 'running' && awaiting) return <Icon.Clock size={14} className="ai-kind ai-tool-wait" role="img" aria-hidden={false} aria-label={t('ai.parts.awaiting')} />;
  if (status === 'error') return <Icon.Close size={14} className="ai-tool-bad" />;
  if (status === 'denied' || status === 'blocked') return <Icon.Shield size={14} className="ai-tool-bad" />;
  if (status === 'stopped') return <Icon.Info size={14} className="ai-kind" />;
  const Kind = KIND_ICON[kind] || Icon.Tool;
  // 도는 줄은 모양이 끝난 줄과 같아서 화면 읽기 프로그램에는 "하는 중"을 읽어 줘요(Mac 과 같음)
  const working = status === 'running' ? { role: 'img', 'aria-hidden': false, 'aria-label': t('ai.parts.working') } : {};
  return <Kind size={14} className="ai-kind" {...working} />;
}

export const imageCount = (p) => (Array.isArray(p.images) ? p.images.length : Number(p.images) || 0);

// 머리 글(이름·대상)이 말줄임으로 잘렸는지 재요. 잘렸으면 눌러 모두 볼 수 있고, 안 잘렸고 안에 든 것도 없으면 누를 것이 없어요.
function useClipped(ref, open) {
  const [clipped, setClipped] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || open) return undefined;
    const check = () => setClipped([...el.querySelectorAll(':scope > .ai-step-head > :is(.ai-step-label, .ai-step-target)')].some((x) => x.scrollWidth > x.clientWidth + 1));
    check();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(check) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [ref, open]);
  return clipped;
}

const opened = new Set(); // 펼친 줄(이 앱을 켜 둔 동안)
// 단계 줄의 펼침 기억({ turn, names }): 진행이 기록으로 남으면 조각 번호가 새로 매겨지므로(Mac slimTurnParts) 번호 대신 종류·대상과 그 몇 번째인지로 가려요
const StepMemo = createContext(null);
function stepNames(parts) {
  const seen = new Map();
  const names = new Map();
  for (const p of parts || []) {
    const base = [p.kind, p.tool || '', String(p.target ?? p.file ?? '').slice(0, 100)].join('|');
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    names.set(p.id, `${base}|${n}`);
  }
  return names;
}
const stepName = (memo, p) => {
  if (!memo?.turn || !p) return '';
  if (p.items?.length && (p.kind === 'run' || p.kind === 'group')) { const first = stepName(memo, p.items[0]); return first && `${p.kind}:${first}`; }
  const name = memo.names.get(p.id);
  return name ? `${memo.turn}|${name}` : '';
};

// 한 줄: 머리(표시·이름·대상·꼬리)를 누르면 길게 잘린 대상이 모두 보이고, 안에 든 것(body: 명령과 출력, kids: 보조 AI 안의 일·묶음)이 있으면 펼칩니다.
// 펼쳐도 보일 것이 없는 줄(안에 든 것이 없고 머리 글도 다 보임)은 누르는 줄이 아니라 펼침 표시(⌄)를 그리지 않아요(Mac 의 Fold 와 같게).
// onPress: 펼치는 대신 다른 화면으로 가는 줄(보조 에이전트 줄 → 상세 화면, 설계 agent-activity P4). 끝에 › 를 그려요.
// p: 그 줄의 조각(펼침을 차례가 끝난 뒤에도 기억, stepName)
// why: 실패한 까닭 한 줄. 펼치지 않아도 머리 아래에 보여요(whyShut: 접혀 있을 때만. 펼치면 안의 줄이 말하는 묶음)
function Step({ p = null, mark, label, target = '', tail = null, kids = null, body = null, className = '', open: initial = false, onPress = null, why = '', whyShut = false }) {
  // 생각·명령 같은 줄은 보기 방식과 상관없이 닫힌 채(> 표시) 시작해요(2026-12-16 소유자, Mac Fold 와 같음). 자세히 보기는 묶지 않고 한 줄씩 보일 뿐이에요.
  const openAll = useContext(StepsOpen);
  const memo = useContext(StepMemo);
  const [open, set] = useState(() => ((initial || openAll) && !!(kids || body)) || opened.has(stepName(memo, p)));
  const setOpen = (v) => { const name = stepName(memo, p); if (name) { if (v) opened.add(name); else opened.delete(name); } set(v); };
  const ref = useRef(null);
  const clipped = useClipped(ref, open);
  const can = !!(kids || body) || clipped || open;
  const head = (
    <>
      {mark}
      <span className="ai-step-label">{label}</span>
      {target ? <span className="ai-step-target">{target}</span> : null}
      {tail}
      {onPress ? <Icon.Right size={12} /> : can ? <Icon.Chevron open={open} size={12} /> : <span className="ai-step-caret" aria-hidden="true" />}
    </>
  );
  if (onPress) return <div ref={ref} className={['ai-step', className].filter(Boolean).join(' ')}><button type="button" className="ai-step-head" onClick={onPress}>{head}</button></div>;
  return (
    <div ref={ref} className={['ai-step', className, open ? 'open' : ''].filter(Boolean).join(' ')}>
      {can ? <button type="button" className="ai-step-head" aria-expanded={open} onClick={() => { haptic('select'); setOpen(!open); }}>{head}</button> : <div className="ai-step-head">{head}</div>}
      {why && !(whyShut && open) ? <p className="ai-step-why selectable">{why}</p> : null}
      {open && body ? <div className="ai-step-body">{body}</div> : null}
      {open && kids ? <div className="ai-step-kids">{kids}</div> : null}
    </div>
  );
}

const isCommand = (p) => p.group === 'command' || p.tool === 'Bash' || p.tool === 'command';
// 도구 줄을 펼친 안(Mac 의 ToolBody 와 같은 차례): 명령은 "$ 명령", 받은 출력이 있으면 결과(긴 줄은 접어 넘기고, 높이를 넘으면 칸 안에서 밀어 봐요).
// Mac 은 명령 단계에만 명령과 앞뒤만 남긴 출력을 보내요(docs/remote-ai.md). output 칸이 있으면(빈 글이어도) 받은 것이고,
// 칸이 없을 때(옛 Mac·기록 쪽의 자리가 모자라 뺀 오래된 단계)만 출력은 Mac 에서 본다고 알려요.
export const toolInput = (p) => String(p.input || (isCommand(p) ? p.target : '') || '').trim();
export const toolOutput = (p) => shownOutput(p).trimEnd();
function ToolBody({ p }) {
  const { t } = useT();
  const command = isCommand(p);
  const input = toolInput(p);
  const output = toolOutput(p);
  const received = typeof p.output === 'string';
  return (
    <>
      {input ? <pre className={`ai-step-pre selectable${command ? ' cmd' : ''}`}>{command ? <span className="ai-step-prompt" aria-hidden="true">$ </span> : null}{input}</pre> : null}
      {output ? <><p className="ai-step-out-head">{t('ai.parts.result')}</p><pre className="ai-step-pre out selectable">{output}</pre></> : null}
      {command && !received ? <p className="ai-step-note">{t('mobile.aiParts.outputOnMac')}</p> : null}
    </>
  );
}

const states = (p, extra = null) => (
  <>
    {extra}
    {STATUS_LABEL[shownStatus(p)] && p.status !== 'running' ? <span className={`ai-step-state ${shownStatus(p)}`}>{STATUS_LABEL[shownStatus(p)]}</span> : null}
  </>
);

/** 승인·막힘의 글이 있는지(AskLines 가 그릴 것이 있는지) */
export const hasAsks = (p) => toldAsks(p).length > 0 || !!blockedText(p);
/**
 * 그 단계를 어떻게 승인했는지(승인한 요청은 그 단계의 줄에 들어 있어요, @app/lib/askRows.js). 되돌리기는 Mac 에서만 해요.
 * 사람이 거절하지 않았는데 막힌 일이면 무엇이 막았는지와 적힌 까닭(blockedWhy: 결과를 받지 않는 단계에 Mac 이 보내 줌)도
 */
export function AskLines({ p }) {
  useT(); // 언어를 바꾸면 다시 그림
  const asks = toldAsks(p);
  if (!hasAsks(p)) return null;
  const many = p.asked?.length > 1; // 한 호출이 여러 앱을 물었으면(컴퓨터 사용) 앱마다
  const lines = [...new Set([blockedText(p), blockedText(p) ? p.blockedWhy : '', ...asks.map((a) => [many && p.group === 'control' ? a.tool : '', askedText(a, { brief: true })].filter(Boolean).join(' · '))].filter(Boolean))];
  return lines.map((x) => <p key={x} className="ai-step-note selectable">{x}</p>);
}

function ToolRow({ p, kids }) {
  const { t } = useT();
  const meta = toolMeta(p);
  const n = imageCount(p);
  const tail = states(p, <>
    {n > 0 ? <span className="ai-step-state">{t('ai.parts.imageCount', { n })}</span> : null}
    {meta ? <span className={`ai-step-state${Number.isInteger(p.exit) && p.exit !== 0 ? ' error' : ''}`}>{meta}</span> : null}
  </>);
  const board = useContext(Board);
  const why = failNote(p); // 브라우저·컴퓨터 사용이 실패한 까닭: 펼치지 않아도 보이는 자리에
  const note = board.byId?.get(p.task?.id)?.summary || (why ? '' : p.note) || '';
  const sub = kids?.length || note ? <>{note ? <p className="ai-step-note">{note}</p> : null}{kids?.length ? <PartRows parts={kids} nested /> : null}</> : null;
  const taskLive = LIVE_STATES.has(partTaskState(p, board.byId));
  const mark = <span className="ai-step-mark"><Mark status={shownStatus(p)} kind={p.group} />{taskLive && p.status !== 'running' ? <i className="ai-task-dot sm run" aria-hidden="true" /> : null}</span>;
  const body = hasAsks(p) || toolInput(p) || toolOutput(p) ? <><AskLines p={p} />{toolInput(p) || toolOutput(p) ? <ToolBody p={p} /> : null}</> : null;
  const openAgent = useContext(AgentOpen);
  const press = openAgent && p.group === 'agent' ? () => openAgent(agentRefOf(p)) : null;
  return <Step p={p} onPress={press} className={p.sub ? 'sub' : ''} mark={mark} label={`${p.sub ? '↳ ' : ''}${stepLabel(p) || p.tool || t('ai.parts.tool')}`} target={partTarget(p)} why={why} tail={<>{tail}{p.task?.id ? <TaskTail p={p} /> : null}</>} kids={sub} body={body} />;
}

export const diffLabel = (p, t) => t(p.created ? 'mobile.aiState.fileCreate' : 'chat.approval.tools.edit');
function DiffRow({ p }) {
  const { t } = useT();
  const live = p.status === 'running' || ['error', 'denied', 'stopped'].includes(p.status);
  const tail = (
    <>
      <DiffN added={p.added} removed={p.removed} />
      {states(p)}
    </>
  );
  return <Step p={p} className={p.sub ? 'sub' : ''} mark={live ? <Mark status={shownStatus(p)} kind="edit" /> : <Icon.Edit size={14} className="ai-kind" />} label={diffLabel(p, t)} target={p.file} tail={tail} body={hasAsks(p) ? <AskLines p={p} /> : null} />;
}

function GroupRow({ g }) {
  useT(); // 언어를 바꾸면 다시 그림
  const status = groupStatus(g);
  const targets = status === 'running' ? '' : `${g.items.map(partTarget).filter(Boolean).slice(0, 3).join(', ')}${g.items.length > 3 ? ' …' : ''}`;
  return <Step p={g} mark={<Mark status={status} kind={g.group} />} label={groupLabel(g)} target={targets} why={failNote(g)} whyShut kids={<div className="ai-step-list">{g.items.map((x) => <ToolRow key={x.id} p={x} />)}</div>} />;
}

// 이어진 일이 모두 같은 종류면 그 종류 아이콘, 섞였으면 겹친 칸 아이콘(고친 파일은 edit)
const runKind = (items) => {
  const kinds = new Set(items.flatMap((x) => (x.kind === 'group' ? x.items : [x])).map((x) => (x.kind === 'diff' ? 'edit' : x.kind === 'approval' ? 'run' : x.group)));
  return kinds.size === 1 ? [...kinds][0] : 'run';
};
// 글 사이에 이어진 일(2개 이상)을 접은 한 줄: "명령 2개 실행함 · 파일 3개 읽음", 하는 중이면 "명령을 실행하는 중 · npm test"
function RunRow({ r }) {
  useT();
  const s = runSummary(r.items);
  const tail = s.tail.map((x) => <span key={x.status} className={`ai-step-state ${x.status}`}>{x.text}</span>);
  return <Step p={r} mark={<Mark status={['error', 'denied', 'blocked'].includes(s.status) ? 'done' : s.status} kind={runKind(r.items)} />} label={s.label} target={shownTarget(s.target)} tail={tail} why={failNote(r)} whyShut kids={<PartRows parts={r.items.flatMap((x) => (x.kind === 'group' ? x.items : [x]))} nested />} />; // 펼치면 단계가 바로(정함 166)
}

function ThinkingRow({ p }) {
  useT();
  const { offAt } = useContext(Board);
  return (
    <div className="ai-step static">
      <div className="ai-step-head">
        <Icon.Bulb size={14} className="ai-kind" />
        {p.done || offAt ? <span className="ai-step-label">{thinkingLabel(p)}</span> : <Shimmer text={thinkingLabel(p)} />}
        {/* '생각함 · 3초 · 실패 원인 찾기': 제목도 ' · '로 이어 붙여요(줄 머리 간격만큼 벌어지지 않게, 점검 PX-039) */}
        {p.title ? <span className="ai-step-target plain think-title">{`· ${p.title}`}</span> : null}
      </div>
    </div>
  );
}

const NO_NAMES = [];
// 쓰는 중인 글: 고른 속도로 단어씩 드러내고 막 드러난 단어만 짧게 나타나요(Mac 의 PacedMarkdown 과 같은 규칙).
const PacedText = memo(function PacedText({ text, live, me }) {
  const paced = usePacedText(text, live);
  return <Markdown html chunked text={paced.text} names={NO_NAMES} me={me?.name} streaming={live || paced.text.length < text.length} fade={paced.fade} />;
});

function TextRow({ p }) {
  const { textAs, me, streamingId, live } = useContext(Steps);
  const { t } = useT();
  const note = p.cut ? <p className="ai-cut">{t('mobile.aiParts.longCut')}</p> : null; // Mac 이 길어서 줄여 보낸 글
  // 일하는 중인 진행의 글은 Mac 과 같이 고르게 드러내요(PacedText, @app/lib/pacedReveal.js). 지난 기록은 바로 다 보여요.
  if (textAs === 'md' && live) return <><PacedText text={p.text} live={streamingId === p.id} me={me} />{note}</>;
  if (textAs === 'md') return <><Markdown html text={p.text} names={[]} me={me?.name} streaming={streamingId === p.id} />{note}</>;
  const text = String(p.text || '').trim();
  return text ? <><p className="ai-step-text">{text}</p>{note}</> : null; // Mac 이 중간 글은 첫머리만 보내므로 세 줄까지만(CSS)
}

function TodoRow({ p }) {
  const { t } = useT();
  const items = p.items || [];
  const done = items.filter((i) => i.status === 'done').length;
  return (
    <div className="ai-step-todo">
      <p className="ai-step-todo-head"><Icon.List size={14} className="ai-kind" /><b>{todoLabel(items)}</b>{items.length > 0 && done === items.length ? <small>{t('ai.parts.allDone')}</small> : null}</p>
      <ul className="ai-todo">
        {items.map((i, n) => <li key={n} className={i.status}>{i.status === 'done' ? <Icon.Check size={13} /> : i.status === 'running' || i.status === 'in_progress' ? <span className="ai-todo-dot now" /> : <span className="ai-todo-dot" />}<span>{i.text}</span></li>)}
      </ul>
    </div>
  );
}

// docked: 같은 목록에서 승인 칸으로 올라간 기다리는 요청이 둘 이상이면 첫 줄만 "승인 기다리는 중 · N건"으로 남기고 나머지는 그리지 않아요.
function ApprovalRow({ p, docked = null }) {
  const { t } = useT();
  const approvals = useContext(ApprovalContext); // 기다리는 줄만 승인 목록을 들음(끝난 차례의 접은 줄은 승인이 바뀌어도 다시 그리지 않음)
  const dock = useContext(Docked);
  if (p.state === 'pending') {
    const req = approvals?.list?.find((x) => x.id === p.approvalId);
    const inDock = !!req && dock?.ids.has(req.id);
    if (inDock && req.canRespond && req.detail && dockedWaitKind(req, p) === 'plan') return <PlanText text={req.detail} id={req.id} />; // 계획은 대화에서 읽고, 답은 입력칸 위에서
    if (inDock && docked && docked.first !== p.id && dockedWaitKind(null, p) !== 'plan') return null;
    const go = () => { haptic('tap'); if (inDock) dock.focus(req.id); else if (req) approvals.open(req.id); else approvals?.refresh?.(); }; // 목록에 없는 요청이면 다른 요청을 대신 열지 않고 다시 받아요
    // Mac 의 승인 칸 한 줄과 같은 글(공용 dockedWaitText). 입력칸 위 승인 칸이 같은 요청을 보이면 조용한 한 줄("승인을 기다려요"), 승인 칸에 없으면
    // 무엇을 기다리는지 자세히("승인 기다리는 중 · 명령 실행 (Bash) · 요약", 질문 "답 기다리는 중 · 첫 질문", 계획 "계획 승인 기다리는 중")
    const count = inDock && docked ? docked.count : 1;
    const full = dockedWaitText(req, { part: p, tool: toolName(p.tool), count });
    const kind = dockedWaitKind(req, p);
    return (
      <button type="button" className="ai-wait-row" onClick={go} title={inDock ? t('ai.dock.go') : undefined} aria-label={full}>
        {!inDock ? <Icon.Clock size={14} className="ai-tool-wait" /> : kind === 'ask' ? <Icon.Question size={14} className="ai-tool-wait" /> : <Icon.Shield size={14} className="ai-tool-wait" />}
        <span className="ai-step-label">{inDock ? dockedWaitText(req, { part: p, count, brief: true }) : full}</span>
      </button>
    );
  }
  // 이미 답한 승인 줄(승인함·거절함…)은 일의 한 부분이라 접은 일 안에 있어요.
  const bad = !['once', 'room', 'rule'].includes(p.state) && !String(p.state).startsWith('plan-');
  const line = (
    <div className="ai-step static">
      <div className="ai-step-head">
        {bad && !keptPlan(p) ? <Icon.Shield size={14} className="ai-tool-bad" /> : <Icon.Shield size={14} className="ai-kind" />}
        <span className="ai-step-label">{keptPlan(p) ? planStateLabel(p.state, { codex: p.tool !== 'ExitPlanMode', go: p.go, goMode: p.goMode }) : APPROVAL_STATE[p.state] || p.state}</span>
        {p.summary ? <span className="ai-step-target">{p.summary}</span> : null}
      </div>
    </div>
  );
  // 답한 계획은 무엇을 승인했는지 다시 읽게 글을 그 자리에 남겨요(Mac 과 같음)
  return keptPlan(p) ? <><PlanText text={p.planText} />{p.planCut ? <p className="ai-cut">{t('mobile.aiParts.longCut')}</p> : null}{line}</> : line;
}

function NoticeRow({ p }) {
  return <p className={`ai-notice ${p.tone || ''}`}>{p.text}</p>;
}

// 보일 것이 있는 질문: 답을 기다리는 동안은 입력칸 위 승인 칸이 맡고, 내용을 받지 못한 조각(옛 Mac)은 답 줄이 따로 그려요
const asked = (p) => !!p?.questions?.length && p.state !== 'asking';

/** AI 가 물은 질문의 읽기 전용 카드(Mac 의 QuestionPart 와 같은 내용): 질문·보기(설명·미리보기)·여러 개 고르기·고른 답·직접 입력 */
export function QuestionCard({ p }) {
  const { t } = useT();
  if (!asked(p)) return null;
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

function PartRow({ p, kids, docked = null }) {
  switch (p.kind) {
    case 'run': return <RunRow r={p} />;
    case 'group': return <GroupRow g={p} />;
    case 'tool': return <ToolRow p={p} kids={kids?.get(p.id)} />;
    case 'diff': return <DiffRow p={p} />;
    case 'thinking': return <ThinkingRow p={p} />;
    case 'text': return <TextRow p={p} />;
    case 'todo': return <TodoRow p={p} />;
    case 'approval': return <ApprovalRow p={p} docked={docked} />;
    case 'notice': return p.text ? <NoticeRow p={p} /> : null;
    case 'question': return <QuestionCard p={p} />; // 물은 자리에(Mac 과 같음)
    default: return null;
  }
}

/** 줄 목록을 그대로 그림(nested: 이미 묶거나 보조 AI 안으로 나눈 조각이라 다시 나누지 않음) */
function PartRows({ parts, nested = false }) {
  const { top, kids } = useMemo(() => (nested ? { top: parts, kids: null } : nestParts(parts)), [parts, nested]);
  return <div className="ai-step-list">{top.map((p) => <PartRow key={p.id} p={p} kids={kids} />)}</div>;
}

/**
 * 단계 줄 목록. grouped: 같은 종류 묶음과 이어진 일 접기(보통·간단히·일하는 중), 아니면 도구마다 한 줄(자세히).
 * skip: 그리지 않을 종류(일하는 중 할 일은 입력칸 위 줄이 맡음)
 */
export function PartList({ parts, grouped = true, skip = null }) {
  const { top, kids } = useMemo(() => nestParts(joinAsks(parts)), [parts]); // 승인한 요청은 그 단계의 줄에
  const list = useMemo(() => {
    const own = top.filter((p) => (p.kind !== 'question' || asked(p)) && !(skip && skip.includes(p.kind)));
    return grouped ? runParts(groupParts(own)) : own;
  }, [top, grouped, skip]);
  const dock = useContext(Docked);
  const docked = dockedGroup(list, dock?.ids);
  if (!list.length) return null;
  return <div className="ai-steps">{list.map((p) => <PartRow key={p.id} p={p} kids={kids} docked={docked} />)}</div>;
}

// 접은 줄이 열려 있는지는 화면을 다시 그려도 기억합니다(차례마다, 이 앱을 켜 둔 동안)
export function useOpen(key) {
  const [open, set] = useState(() => opened.has(key));
  return [open, () => set((v) => { if (v) opened.delete(key); else opened.add(key); return !v; })];
}

function Dropped({ n }) {
  const { t } = useT();
  return n > 0 ? <p className="ai-step-text dropped">{t('mobile.aiParts.dropped', { n })}</p> : null;
}

/** 이 차례(turn)의 단계 줄마다 펼침을 기억할 이름표. 늘 같은 객체라 글이 흘러나와도 줄을 다시 그리지 않아요 */
function useStepMemo(turn, parts) {
  const memo = useRef({}).current;
  useMemo(() => Object.assign(memo, { turn, names: stepNames(parts) }), [memo, turn, parts]);
  return memo;
}

/**
 * 끝난 차례의 조각(기록 줄): 간단히면 답 글 앞의 일을 "6분 24초 동안 작업함 ›" 한 줄로 접고(turnFold, TurnProgress.jsx StepFold), 기다리는 승인·오류 알림은 그 아래에 둡니다.
 * 보통은 접지 않고(같은 종류 묶음·이어진 일만 접음), 자세히는 묶지 않고 모든 도구를 한 줄씩 보입니다.
 * @param {object} p foldKey: 펼침을 기억하는 열쇠(도는 동안과 같은 것, steerOrder.js foldOf) · parts: 줄인 조각 · took: 걸린 시간(ms, 모르면 0) · answer: 답 글이 따로 있는지 · dropped: 60개를 넘어 앞을 뺀 개수(펼친 목록 위에 한 줄)
 */
export function TurnParts({ foldKey, parts, took = 0, answer = true, mode = 'compact', dropped = 0, ai = '', scope = null, me = null }) {
  const base = useMemo(() => ({ ai, scope, textAs: answer ? 'quiet' : 'md', verbose: mode === 'verbose', awaiting: false, me, streamingId: '' }), [ai, scope, answer, mode, me]);
  const { work, after } = turnFold(joinAsks(parts), { mode, answer });
  const grouped = mode !== 'verbose';
  const memo = useStepMemo(foldKey, parts);
  return (
    <Steps.Provider value={base}><StepMemo.Provider value={memo}>
      {work.length ? (
        <>
          <StepFold k={`${foldKey}:work`} label={doneLabel(took)} head={<Dropped n={dropped} />} parts={work} withTodo />
          <PartList parts={after} grouped={grouped} />
        </>
      ) : (
        <>
          {mode === 'compact' ? null : <Dropped n={dropped} />}
          <PartList parts={after} grouped={grouped} />
        </>
      )}
    </StepMemo.Provider></Steps.Provider>
  );
}

/** 진행 판(WorkSheet.jsx·AgentDetail.jsx) 안의 한 일: 글은 답처럼(마크다운), 단계는 묶지 않고 한 줄씩 */
export function AgentSteps({ parts, ai = '', me = null }) {
  const ctx = useMemo(() => ({ ai, scope: null, textAs: 'md', verbose: true, awaiting: false, me, streamingId: '' }), [ai, me]);
  return <Steps.Provider value={ctx}><PartList parts={parts} grouped={false} /></Steps.Provider>;
}

const LIVE_SKIP = ['todo']; // 할 일은 카드(간단히)나 입력칸 위 줄이 맡아요
/** 일하는 중인 진행. quiet(간단히 보기): 지난 일은 한 줄로 접고 마지막 말 하나만(TurnProgress.jsx QuietTurn), foldKey: 그 줄의 펼침 열쇠, hold: 위로 올려 읽는 동안 접지 않을 것 */
export function LiveParts({ parts, on, ai = '', scope = null, me = null, awaiting = false, quiet = false, foldKey = '', hold = null }) {
  const last = [...parts].reverse().find((p) => p.kind === 'text' && !p.sub && p.text)?.id;
  const ctx = useMemo(() => ({ ai, scope, textAs: 'md', verbose: false, awaiting, me, streamingId: on ? last || '' : '', live: true }), [ai, scope, awaiting, me, on, last]);
  const memo = useStepMemo(foldKey, parts);
  return <Steps.Provider value={ctx}><StepMemo.Provider value={memo}>{quiet ? <QuietTurn parts={parts} foldKey={foldKey} hold={hold} /> : <PartList parts={parts} skip={LIVE_SKIP} />}</StepMemo.Provider></Steps.Provider>;
}

// ---------- 일하는 중 줄과 입력칸 위 칸

/** "명령 2개를 실행하는 중 · 1분 3초"(모르면 "작업 중"): 1초마다 이 글만 다시 그립니다. 일이 끝나면 이 줄이 사라져 시계도 멈춰요.
 * label: 그 대신 앞에 둘 글(첫 조각 전 "준비하는 중", 질문 조사처럼 종류가 있는 일). Mac 의 LiveClock 과 같아요. */
function LiveClock({ since, label = '', parts = [], progress = '', quiet: calm = false }) {
  const { t } = useT();
  const board = useContext(Board);
  const [now, setNow] = useState(() => Date.now());
  const self = useRef(null);
  useEffect(() => {
    // 화면에 보이고 앱이 앞에 있을 때만 1초마다 다시 그려요(작업 글이 여럿이면 글마다 시계가 돌아요). 다시 보이면 바로 맞춰요.
    let shown = true;
    const tick = () => { if (shown && !document.hidden) setNow(Date.now()); };
    const io = typeof IntersectionObserver === 'function' && self.current ? new IntersectionObserver(([e]) => { shown = e.isIntersecting; tick(); }) : null;
    if (io) io.observe(self.current);
    document.addEventListener('visibilitychange', tick);
    const id = setInterval(tick, 1000);
    return () => { clearInterval(id); io?.disconnect(); document.removeEventListener('visibilitychange', tick); };
  }, []);
  // 꼬리(Mac 과 같은 말): 보조 에이전트 수, 3분 넘게 아무 소식이 없으면 "4분째 소식이 없어요 · 마지막 활동 4분 전"(도는 명령은 경과가 보여 뺌)
  const lastAt = Math.max(Number(board.heardAt) || 0, Number(since) || 0, board.lastAt ? board.lastAt + board.skew : 0);
  const quiet = quietFor({ working: true, lastAt, now, runningCommand: hasRunningCommand(parts) });
  const agents = useMemo(() => liveAgents(parts, { board: board.byId && [...board.byId.values()] }), [parts, board.byId]); // 카드·"지금 하는 일" 판과 같은 셈
  const doing = useDoing(parts, { agents, progress });
  // calm(간단히 보기): 하는 중인 할 일의 글이 먼저, 보조 에이전트 수는 할 일 카드가 보이므로 꼬리에 두지 않아요
  const said = label || (calm ? nowDoing(parts, doingLabel(doing)) : doingLabel(doing));
  const time = elapsedText(now - since);
  // 조각은 따로 그려 상태 줄이 좁으면 뒤 조각부터 통째로 빠져요(설계 agent-activity P8). 앞 글이 이미 보조 에이전트를 세면 꼬리의 수는 빼요.
  const more = [!calm && agents > 0 && (label || doing.kind !== 'agent' || !doing.n) && t('ai.live.agents', { n: agents }), quiet > 0 && t('ai.live.quiet', { t: span(quiet), ago: agoText(lastAt, now) })].filter(Boolean);
  return (
    <>
      <span ref={self} className={`live-time${quiet > 0 ? ' quiet' : ''}`}>{said ? t('ai.live.doing', { label: said, time }) : t('ai.live.working', { time })}</span>
      {more.map((x, i) => <span key={i} className={`ai-task-piece${quiet > 0 ? ' quiet' : ''}`}>{` · ${x}`}</span>)}
    </>
  );
}

/** 다른 작업이 끝나기를 기다려 아직 시작하지 않은 차례: 시계 그림의 정지 글(시간을 세지 않고 돌지 않음, Mac AiChat 과 같음) */
export function QueuedText() {
  const { t } = useT();
  return <span className="live-wait-text"><Icon.Clock size={14} className="ai-tool-wait" />{t('agents.job.soloWait')}</span>;
}

/**
 * 일하는 중 글(입력칸 위 상태 줄의 앞부분): 시계와 꼬리. 답의 첫 조각이 오기 전에는 "준비하는 중 · 8초", 시작을 모르면 시간 없이 글만(Mac 과 같음).
 * 승인·질문의 답을 기다리는 동안(waiting)은 시계 없이 "승인 기다리는 중"·"답 기다리는 중"(시간은 흐르지 않게 보임).
 * 입력칸 위 승인 칸에 카드가 있으면 그 카드와 기록 한 줄이 곧 표시라 글을 두지 않아요(Mac 과 같게, 최종 검토 M1). 둘 것이 없으면 null.
 * dockIds: 승인 칸에 올라간 요청 번호들(useDock 의 ctx.ids) · activity: 실행부가 알린 진행({ label, progress, why }, 옛 Mac 은 why 없음)
 */
export function LiveText({ since, waiting = false, parts = [], dockIds = null, activity = null, quiet = false }) {
  const { t } = useT();
  if (waiting && dockIds?.size) return null;
  if (waiting) return <span className="live-wait-text"><Icon.Clock size={14} className="ai-tool-wait" />{t(parts.some((p) => p.kind === 'question' && p.state === 'asking') ? 'ai.dock.waitingAskBare' : 'ai.parts.awaiting')}</span>;
  if (activity?.slotWait) return <QueuedText />;
  const now = liveLine(activity, !parts.length);
  if (!since) return <span>{now.text}</span>;
  return <LiveClock since={since} label={now.first || activity?.why ? now.text : ''} parts={parts} progress={activity?.progress} quiet={quiet} />;
}

/** 일하는 중 입력칸 위의 할 일 줄: "할 일 3/7 · 시험 돌리기 ⌄", 누르면 목록이 펼쳐집니다. */
export function TodoStrip({ parts }) {
  const { t } = useT();
  const [open, setOpen] = useState(false);
  const strip = todoStrip(parts);
  if (!strip) return null;
  const all = strip.done === strip.total;
  const label = todoLabel(strip.items);
  return (
    <div className={`ai-todo-strip${open ? ' open' : ''}`}>
      <button type="button" className="ai-todo-head" aria-expanded={open} aria-label={t('ai.dock.todoTip')} onClick={() => { haptic('select'); setOpen(!open); }}>
        <Icon.List size={14} className="ai-kind" />
        <span className="ai-todo-text">{strip.current && !all ? t('ai.dock.todoNow', { label, now: strip.current }) : label}</span>
        <Icon.Chevron open={open} size={12} />
      </button>
      {open ? (
        <ul className="ai-todo">
          {strip.items.map((i, n) => <li key={n} className={i.status}>{i.status === 'done' ? <Icon.Check size={13} /> : i.status === 'running' || i.status === 'in_progress' ? <span className="ai-todo-dot now" /> : <span className="ai-todo-dot" />}<span>{i.text}</span></li>)}
        </ul>
      ) : null}
    </div>
  );
}

/**
 * 입력칸 위 승인 칸에 모을 것: 이 대화(scope)의 기다리는 승인·질문·계획 요청. 한 번에 하나(‹ 1/3 ›)를 ApprovalCard 로 보입니다.
 * 반환값의 ctx 는 말풍선 안의 한 줄(ApprovalRow)이 누르면 이 칸으로 오게 하는 연결이에요.
 */
export function useDock(approvals, scope, parts) {
  const [id, setId] = useState(null);
  const ref = useRef(null);
  const list = useMemo(() => dockParts(asksOf(approvals?.list, scope), parts), [approvals?.list, scope, parts]);
  const index = dockIndex(list, id);
  const ctx = useMemo(() => ({
    ids: new Set(list.map((d) => d.id)),
    focus: (to) => { setId(to); ref.current?.scrollIntoView?.({ block: 'nearest' }); ref.current?.focus?.({ preventScroll: true }); },
  }), [list]);
  return { list, index, current: index >= 0 ? list[index] : null, setId, ref, ctx };
}

export const DockProvider = Docked.Provider;

// onRefine(요청 번호): 계획 카드의 [더 다듬기]. refining: 입력칸에서 고칠 점을 기다리는 카드
export function AiDock({ dock, approvals, onPlanShown = null, note = '', refining = null, onRefine = null }) {
  const { t } = useT();
  const { list, index, current } = dock;
  const { bind, said, gate } = usePressGuard(current ? current.id : null); // 답한 뒤 같은 자리에 온 다음 요청이 이어 누른 손가락에 답해지지 않게
  useKeyboardHold(gate);
  const showing = current?.id;
  useEffect(() => { if (showing !== undefined) yieldKeyboard(dock.ref.current?.closest('.screen')); }, [showing, dock.ref]);
  const plan = usePlanSight(dock.ref, current?.read && dockedWaitKind(current.req, current.part) === 'plan' ? current.id : null, { onShow: onPlanShown, gate });
  if (!current) return null;
  const move = (delta) => { haptic('select'); const { id } = list[dockStep(index, delta, list.length)]; dock.setId(id); if (showPlan(dock.ref.current, id)) onPlanShown?.(id); };
  return (
    <div className="ai-dock" role="group" aria-label={t('ai.dock.label')} tabIndex={-1} ref={dock.ref} {...bind}>
      <ApprovalCard key={current.id} compact bar={current.read && plan.sight !== 'none'} onSee={plan.sight === 'away' ? plan.go : null} wait={!plan.sight} refining={refining === current.id} onRefine={onRefine && (() => { gate.hold(); onRefine(current.id); })} a={current.req} onRespond={approvals.respond} onOpen={approvals.open} pager={list.length > 1 ? (
        <span className="ai-dock-pager">
          <button type="button" className="ai-dock-step" aria-label={t('ai.dock.prev')} onClick={() => move(-1)}><Icon.Left size={14} /></button>
          <span>{t('ai.dock.of', { n: index + 1, total: list.length })}</span>
          <button type="button" className="ai-dock-step" aria-label={t('ai.dock.next')} onClick={() => move(1)}><Icon.Right size={14} /></button>
        </span>
      ) : null} />
      {/* 이 카드에 답을 기다리는 동안 끼워 넣은 말이 있으면: 에이전트는 답한 뒤 그 말을 봐요(덧붙이기, 카드는 그대로) */}
      {note ? <p className="ai-queued" role="status">{note}</p> : null}
      {said}
    </div>
  );
}
