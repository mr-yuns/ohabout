// 옛 "내 AI에게 맡기기" 항목의 화면 쪽 도우미(3b 에서 새로 맡기기는 없앰): 옛 카드의 이름·글(electron/taskDest.mjs), 판정 카드가 볼 옛 판정 초안, 서버가 첨부를 받는지.
import { useSyncExternalStore } from 'react';
import { clock, dateText, handFormatted } from './format.js';
import { t } from '../../core/i18n/index.mjs';
import { parseActivityDraft } from './activityDraft.js';
import { rangeText, taskLegacyKey } from '../../electron/taskDest.mjs';

export { activityName, originLabel, rangeText, taskActivitySource, taskLegacyKey, taskTitle } from '../../electron/taskDest.mjs';

// ---------- 판정 초안: 내 AI 기록(이 Mac)의 맡긴 일 가운데 보낼 곳이 "판정 초안"인 것을 판정 요청 번호로 찾게 둡니다.
// 판정 카드(Message.jsx 의 DecisionCard)는 방 화면·스레드 창 어디에 있든 이것으로 초안을 받아 채웁니다.
const LIVE = new Set(['queued', 'running', 'pending']);
let drafts = new Map(); // `${roomId}:${요청 번호}` → 맡긴 일 기록 줄
let version = 0;
const subs = new Set();
const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };

/** 방의 내 AI 기록에서 판정 요청마다 가장 최근의 살아 있는(차례 기다림·쓰는 중·검토 대기) 판정 초안을 고릅니다(순수 함수). */
export function decisionDrafts(entries) {
  const out = new Map();
  for (const e of entries || []) {
    if (e?.type !== 'aitask' || e.dest !== 'decision' || !LIVE.has(e.status) || !Number.isSafeInteger(e.origin?.id)) continue;
    const prev = out.get(e.origin.id);
    if (!prev || String(e.at || '') >= String(prev.at || '')) out.set(e.origin.id, e);
  }
  return out;
}

const sig = (e) => `${e.id}:${e.status}:${e.streamId || ''}:${JSON.stringify(e.edited || null)}:${e.reason || ''}`;
/** 방의 기록이 바뀔 때 App 이 부릅니다. 바뀐 것이 있을 때만 판정 카드를 다시 그립니다. */
export function setTaskDrafts(roomId, entries) {
  const found = decisionDrafts(entries);
  const next = new Map([...drafts].filter(([k]) => !k.startsWith(`${roomId}:`)));
  for (const [id, e] of found) next.set(`${roomId}:${id}`, e);
  const before = [...drafts].filter(([k]) => k.startsWith(`${roomId}:`)).map(([k, e]) => `${k}=${sig(e)}`).sort().join('|');
  const after = [...found].map(([id, e]) => `${roomId}:${id}=${sig(e)}`).sort().join('|');
  if (before === after) return;
  drafts = next;
  version += 1;
  subs.forEach((fn) => fn());
}

/** 이 판정 요청의 판정 초안(없으면 null) */
export function useTaskDraft(roomId, requestId) {
  useSyncExternalStore(subscribe, () => version);
  return drafts.get(`${roomId}:${requestId}`) || null;
}

// ---------- 서버가 AI 답·판정에 첨부를 받는지(/api/health 의 draftFiles·decisionFiles). 옛 서버면 첨부 칸을 숨깁니다.
let features = null;
let loading = null;
const fsubs = new Set();
export function readServerFeatures(force = false) {
  if (loading && !force) return loading;
  loading = Promise.resolve(window.room?.serverInfo?.())
    .then((h) => { features = { draftFiles: h?.draftFiles === true, decisionFiles: h?.decisionFiles === true }; })
    .catch(() => { features = features || { draftFiles: false, decisionFiles: false }; })
    .finally(() => fsubs.forEach((fn) => fn()));
  return loading;
}
export function useServerFeatures() {
  const v = useSyncExternalStore((fn) => { fsubs.add(fn); return () => fsubs.delete(fn); }, () => features);
  if (!features && !loading) readServerFeatures();
  return v || { draftFiles: false, decisionFiles: false };
}

/** 맡긴 일에 붙인 내 파일(차례마다) → 화면에서 쓰는 모양({ id: "요청번호/파일", ref, batch, file, name, size, image }) */
export function taskFiles(entry) {
  return (entry?.rounds || []).flatMap((r) => (r.batch ? (r.files || []).map((f) => ({ ...f, batch: r.batch, id: `${r.batch}/${f.file}`, ref: `${r.batch}/${f.file}` })) : []));
}

// ---------- 맡긴 일 카드의 글(Mac AiTaskCard.jsx 와 폰 WorkCards.jsx 가 함께 씀)
// 참고한 대화의 때: 오늘이면 시각만, 일주일 안이면 요일과 시각("화 오후 3:12"), 그 밖은 날짜와 시각
export function refWhen(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 864e5);
  if (days === 0) return clock(iso);
  if (days > 0 && days < 7) return `${t(`ai.task.weekday.${d.getDay()}`)} ${clock(iso)}`;
  return handFormatted() ? `${t('time.monthDay', { m: d.getMonth() + 1, d: d.getDate() })} ${clock(iso)}` : dateText(d, { time: true });
}

/**
 * 보일 글과 투표·사다리 제안. 새 결과는 조정부가 블록을 빼고 result.activity 로 따로 두지만, 예전 결과(블록을 빼지 않고 저장됨)는
 * 여기서 나눠 블록 대신 미리보기로 보입니다(보내기도 같은 번호로 블록을 빼고 올림: orchestrator.aiTaskSend).
 */
export function splitTaskBody(e) {
  const body = e?.edited?.body ?? e?.result?.body ?? '';
  if (e?.dest === 'decision' || e?.result?.activity) return { body, activity: e?.result?.activity || null };
  const p = parseActivityDraft(body);
  if (!p) return { body, activity: null };
  return { body: p.text, activity: p.kind ? { kind: p.kind, draft: p.draft, ...(p.ready ? { ready: true } : {}), key: taskLegacyKey(e.id) } : null };
}

/** 읽은 대화의 범위 한 줄(참고한 대화 묶음의 맨 위): "읽은 대화 84개 · 화 오후 2:10 ~ 오후 3:12 · 더 앞의 대화를 1번 더 읽음" */
export function readLine(e) {
  const c = e?.contextRange;
  if (!c) return '';
  if (c.scope === 'one') return t('ai.task.readOne');
  const range = c.range ? rangeText(c.range) : '';
  return t('ai.task.readLine', { hasRange: c.range ? 'y' : '', range, count: c.count || 0, from: c.from && c.to ? refWhen(c.from) : '', to: c.from && c.to ? refWhen(c.to) : '', steps: c.steps || 0, omitted: c.omitted || 0 });
}
