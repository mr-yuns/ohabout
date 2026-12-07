// 옛 "내 AI에게 맡기기" 항목의 화면 쪽 도우미(3b 에서 새로 맡기기는 없앰): 옛 카드의 이름·글(electron/taskDest.mjs), 판정 카드가 볼 옛 판정 초안, 서버가 첨부를 받는지.
import { useSyncExternalStore } from 'react';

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
