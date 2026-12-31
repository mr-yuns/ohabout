// 오른쪽 파일 칸의 열림(확정 시안 2 "파일을 누르면"): 범위마다 하나. 대화의 파일·그림·전체 출력(AgentFiles.jsx 의 opener)이 열고,
// 칸을 그리는 쪽(Home 의 SoloView·채널 작업 공간의 AiChat)이 구독해요. lib/agentPane.js 의 보조 에이전트 칸과 같은 방식.
// 값: { file: { id, name, path?, image?, src? }, source(lib/fileSource.js 모양), diff?(이 차례에 바뀐 내용), asked?(그 일을 어떻게 승인했는지, lib/askRows.js), line?, from?('info': 작업 정보 칸에서 엶), row?(그림이 든 줄), pics?(보조 에이전트 칸의 그림들) }
import { useEffect, useState } from 'react';

const events = new EventTarget();
const openBy = new Map(); // 범위 키 → { file, source, diff, line, n }
const picsBy = new Map(); // 범위 키 → 그 대화의 그림들(AgentFiles.jsx). 칸의 큰 창이 앞뒤로 넘겨요
const openers = new Map(); // 범위 키 → 보조 에이전트 칸이 쓸, 그 대화의 파일 여는 곳(그 칸을 닫지 않고 위에 열어요)
let seq = 0;
const none = (key) => key === undefined || key === null || key === '';
const send = (type, key) => events.dispatchEvent(new CustomEvent(type, { detail: key }));

export function openFilePane(key, req) {
  if (none(key) || !req?.file || !req.source) return;
  openBy.set(key, { file: req.file, source: req.source, diff: String(req.diff || ''), line: Number(req.line) || 0, ...(req.from ? { from: req.from } : {}), ...(req.asked?.length ? { asked: req.asked } : {}), ...(req.row ? { row: req.row } : {}), ...(req.pics ? { pics: req.pics } : {}), key, n: ++seq });
  send('file', key);
}
/** 칸의 큰 창에서 넘긴 그림으로 칸도 바꿔요(칸을 새로 열지 않음) */
export function turnFilePane(key, { file, source, row }) {
  const now = openBy.get(key);
  if (!now) return;
  openBy.set(key, { ...now, file, source, row, diff: '', asked: undefined });
  send('file', key);
}
export function closeFilePane(key) {
  if (openBy.delete(key)) send('file', key);
}
export const filePaneOpen = (key) => openBy.get(key) || null;

function useKeyed(type, key, read) {
  const [value, setValue] = useState(() => read(key));
  useEffect(() => {
    setValue(() => read(key));
    const fn = (e) => { if (e.detail === key) setValue(() => read(key)); };
    events.addEventListener(type, fn);
    return () => events.removeEventListener(type, fn);
  }, [type, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return value;
}
/** 그 범위의 열림(닫혀 있으면 null)과 닫기 */
export const useFilePane = (key) => [useKeyed('file', key, filePaneOpen), () => closeFilePane(key)];

export function shareOpener(key, opener) {
  if (none(key)) return undefined;
  openers.set(key, opener);
  send('opener', key);
  return () => { if (openers.get(key) === opener) { openers.delete(key); send('opener', key); } };
}
const openerOf = (key) => openers.get(key) || null;
export const useSharedOpener = (key) => useKeyed('opener', key, openerOf);

/** 그 대화의 그림들을 알려요(null 이면 거둠). 크게 보는 창이 열려 있을 때만 듣는 곳이 있어요 */
export function sharePics(key, pics) {
  if (none(key)) return;
  if (pics) picsBy.set(key, pics); else picsBy.delete(key);
  send('pics', key);
}
const picsOf = (key) => picsBy.get(key) || null;
export const useSharedPics = (key) => useKeyed('pics', key, picsOf);
