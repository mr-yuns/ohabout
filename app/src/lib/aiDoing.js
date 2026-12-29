// 입력칸 위 상태 줄의 "지금 하는 일"(Mac AgentStatus·폰 StatusStrip 이 함께 써요). 진행 조각(live.parts)만 보고 정해서 Claude·Codex·ACP 가 같은 길이에요.
// 조각 모양은 electron/ai/feed.mjs 맨 위 설명을 봅니다. 확실하지 않은 틈(도구가 끝나고 다음 신호 전)은 추측하지 않고 "작업 중"이에요.
// 시험: test/aiDoing.test.mjs
import { useEffect, useReducer, useRef } from 'react';
import { getLocale, i18nFor, t } from '../../core/i18n/index.mjs';
import { doingText } from './format.js';

export const HOLD_MS = 500; // 하던 일이 끝나고 "작업 중"으로 돌아가기 전에 늦추는 시간(글이 깜빡이지 않게). 새 일로 바뀌는 것은 바로 보여요.
export const WRITE_MS = 1500; // 답 글이 이만큼 자라지 않으면 "답을 쓰는 중"이 아니에요(글 조각에는 끝났다는 표시가 없어요)
const NONE = { kind: '', n: 0 };
const KINDS = new Set(['read', 'search', 'command', 'edit', 'web', 'mcp', 'agent', 'hook', 'imageView', 'imageGen', 'browser', 'control']);

// 본 차례의 조각만: 보조 에이전트 안에서 한 일은 parent(글)나 sub(도구)가 붙어요
const ownParts = (parts) => (parts || []).filter((p) => p && !p.sub && !p.parent);
/** 사람의 답을 기다리는 중인지(승인 요청·질문이 떠 있음) */
export const waitsForMe = (parts) => (parts || []).some((p) => (p?.kind === 'approval' && p.state === 'pending') || (p?.kind === 'question' && p.state === 'asking'));
const running = (p) => (p.kind === 'tool' || p.kind === 'diff') && p.status === 'running';
// Codex 의 보조 에이전트 기다리기는 묶음이 other 지만 도구 이름이 agent 예요. 모르는 묶음은 대화 줄과 같게 "도구".
const kindOf = (p) => (p.kind === 'diff' ? 'edit' : p.tool === 'agent' ? 'agent' : KINDS.has(p.group) ? p.group : 'mcp');

/**
 * 조각 목록 → 지금 하는 일 { kind, n }. kind: 도구 묶음 이름 · 'thinking' · 'writing' · ''(모름), n: 그 종류로 지금 도는 개수.
 * agents: 화면이 세는 도는 보조 에이전트 수(작업판, 없으면 도는 보조 AI 줄). 보조 에이전트만 돌면 이 수를 써서 꼬리와 같아요.
 * 조각은 시작한 차례로 쌓여서, 맨 끝이 생각·답 글이면 도는 도구는 모두 그보다 먼저 시작한 것(끝났다는 알림이 없는 서버 명령·백그라운드 보조 에이전트)이라
 * 생각·답 쓰기가 먼저예요. writing: 맨 끝 답 글이 지금 자라는 중인지(멎었으면 doingStep 이 false 로 다시 물어 도는 도구로 돌아가요).
 */
export function doingOf(parts, { agents = 0, writing = true } = {}) {
  if (waitsForMe(parts)) return NONE;
  const own = ownParts(parts);
  const last = own.at(-1);
  if (last?.kind === 'thinking' && !last.done) return { kind: 'thinking', n: 0 };
  if (writing && last?.kind === 'text' && String(last.text || '').trim()) return { kind: 'writing', n: 0 };
  const live = own.filter(running);
  // ACP 는 고치기 하나에 도구 칸(id)과 고친 파일 칸(id#0…)이 함께 돌 수 있어 도구 칸은 세지 않아요
  const tools = live.filter((p) => p.kind === 'diff' || !live.some((d) => d.kind === 'diff' && String(d.id).startsWith(`${p.id}#`)));
  if (tools.length) {
    const others = tools.filter((p) => kindOf(p) !== 'agent');
    if (!others.length) return { kind: 'agent', n: agents || tools.filter((p) => p.group === 'agent').length };
    const kind = kindOf(others.at(-1));
    return { kind, n: others.filter((p) => kindOf(p) === kind).length };
  }
  return NONE;
}

// 조각으로 안 보이는 단계 가운데 언제 끝났는지 확실한 것만(실행부가 알린 진행 글 activity.progress). 기록 요약·계획 쓰기는 끝나면 실행부가 지우고,
// 검토는 다음 진행이 덮고, 다시 시도는 새 조각이 오면 끝난 것이에요. 훅은 끝났다는 알림이 없어 쓰지 않아요.
const PLAN = 'agents.progress.writingPlan';
const RETRY = ['notes.local.status.retrying', 'notes.local.status.retryingN'];
const STEPS = ['agents.progress.compacting', 'agents.progress.reviewing', 'notes.local.status.compacting', PLAN, ...RETRY];
function stepOf(progress) {
  if (!progress) return null;
  const n = Number(/\d+/.exec(progress)?.[0]) || 0;
  const langs = [...new Set([getLocale(), 'ko', 'en'])].map(i18nFor); // 폰은 Mac 의 언어로 된 글을 받아요
  const key = STEPS.find((k) => langs.some((l) => l?.t(k, { n }) === progress));
  return key ? { key, text: doingText(t(key, { n })) } : null;
}

const sameParts = (a, b) => a === b || (!!a && !!b && a.length === b.length && a.every((p, i) => p === b[i]));

/**
 * 화면에 보일 "지금 하는 일" 한 걸음(순수 함수). prev: 앞 걸음의 결과(처음이면 null) → { shown, wakeAt(다시 볼 때, 없으면 0), … }
 * 새 일은 바로, "작업 중"으로 돌아가는 것만 HOLD_MS 늦게. 더 자라지 않는 답 글은 이미 WRITE_MS 를 기다렸으니 바로 돌아가요(도는 도구가 있으면 그 글로).
 */
export function doingStep(prev, parts, { agents = 0, progress = '', now = Date.now() } = {}) {
  let next = doingOf(parts, { agents });
  let wrote = null;
  let stale = false;
  if (next.kind === 'writing') {
    const { id, text } = ownParts(parts).at(-1);
    wrote = prev?.wrote?.id === id && prev.wrote.text === text ? prev.wrote : { id, text, at: now };
    if (now - wrote.at >= WRITE_MS) { next = doingOf(parts, { agents, writing: false }); stale = true; }
  }
  // 진행 글이 온 때의 조각. 처음 그릴 때 이미 있던 글은 언제 온 것인지 몰라 parts 가 null 이에요(끝난 다시 시도를 되살리지 않게).
  const last = ownParts(parts).at(-1)?.id;
  const said = prev?.said.progress === progress ? prev.said : { progress, parts: prev ? parts : null, last };
  const step = stepOf(progress);
  // 계획은 조각이 없어서, 알림이 온 뒤로 새 조각이 없으면 맨 나중에 시작한 일이에요(앞의 생각·도구보다 먼저)
  const planning = step?.key === PLAN && said.last === last && !waitsForMe(parts);
  if (planning || (!next.kind && step && step.key !== PLAN && (!RETRY.includes(step.key) || sameParts(said.parts, parts)))) next = { kind: 'step', n: 0, text: step.text };
  const base = { wrote, said, lostAt: 0, wakeAt: 0 };
  if (next.kind) return { ...base, shown: next, wakeAt: next.kind === 'writing' ? wrote.at + WRITE_MS : 0 };
  const lostAt = prev?.lostAt || now;
  if (stale || !prev?.shown.kind || now - lostAt >= HOLD_MS) return { ...base, shown: NONE };
  return { ...base, shown: prev.shown, lostAt, wakeAt: lostAt + HOLD_MS };
}

const UNCOUNTED = new Set(['search', 'web', 'browser', 'control']); // 찾기와 브라우저·컴퓨터 사용은 개수로 세지 않아요("코드를 찾는 중")
/** 지금 하는 일의 글: "명령 2개를 실행하는 중" · "생각하는 중" · "보조 에이전트 3개가 일하는 중". 모르면 ''(화면이 "작업 중"으로 써요). */
export function doingLabel({ kind, n, text } = NONE) {
  if (!kind) return '';
  if (kind === 'step') return text;
  if (kind === 'thinking') return t('ai.thinking.now');
  if (kind === 'writing') return doingText(t('ai.chat.writing'));
  return (n > 1 && !UNCOUNTED.has(kind)) || (kind === 'agent' && n) ? t(`ai.live.many.${kind}`, { n }) : t(`ai.group.now.${kind}`);
}

/** 상태 줄의 시계가 쓰는 훅: 조각이 바뀌면 바로, 늦춘 때가 되면 스스로 다시 그려요(1초 시계를 기다리지 않게). */
export function useDoing(parts, { agents = 0, progress = '' } = {}) {
  const [, wake] = useReducer((n) => n + 1, 0);
  const seen = useRef(null);
  const step = doingStep(seen.current, parts, { agents, progress });
  seen.current = step;
  useEffect(() => {
    if (!step.wakeAt) return undefined;
    const id = setTimeout(wake, Math.max(0, step.wakeAt - Date.now()) + 10);
    return () => clearTimeout(id);
  }, [step.wakeAt]);
  return step.shown;
}
