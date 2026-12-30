// 폰의 '오늘 끝난 작업'(mobile/src/ui/Home.jsx)에 보일 작업을 고르는 순수 계산. 시험: test/homeBoard.test.mjs
import { rowFailed } from './soloList.js';

const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
/**
 * 채널 작업 공간으로 옮긴 작업 가운데 그 채널에서 내 승인·답을 기다리는 줄에 asked 를 붙여요(없으면 받은 배열 그대로). 작업의 것은 waiting(작업 키)으로 알지만 채널의 요청은 방 번호로 와요.
 * asks: 이 Mac 의 요청 { roomId, ai } 이나 폰의 요청 { scope: { kind: 'room', roomId }, ai }. 서비스 봇의 것은 그 채널의 작업이 아니라 빼요
 */
export function withRoomAsks(rows, asks = []) {
  const list = rows || [];
  const at = (roomId, ai) => `${Number(roomId)}:${ai || ''}`;
  const held = new Set((asks || []).filter((a) => a && !a.svcBot && a.kind !== 'mentionReply' && (a.context?.kind || 'chat') === 'chat' && typeof (a.scope ? a.scope.kind === 'room' && a.scope.roomId : a.roomId) === 'number').map((a) => at(a.scope ? a.scope.roomId : a.roomId, a.ai)));
  const asked = (r) => !!r?.channel && (held.has(at(r.channel.roomId, r.ai)) || held.has(at(r.channel.roomId, '')));
  return held.size && list.some(asked) ? list.map((r) => (asked(r) ? { ...r, asked: true } : r)) : list;
}
// 오늘 끝난 작업: 보관하지 않았고, 보낸 적 있고, 승인·답을 기다리거나 실패하지 않았고, 일하는 중이 아니고, 마지막으로 쓴 때가 오늘. 가장 최근 것이 앞.
export function doneRows({ rows = [], waiting = new Map(), failed = {}, activity = {}, now = new Date() } = {}) {
  const finished = (r) => r && r.key && !r.archived && !r.fresh && !waiting.has(r.key) && !r.asked && !rowFailed(r, failed) && !r.busy && !activity?.[r.key];
  return (rows || []).filter((r) => finished(r) && r.at && sameDay(new Date(r.at), now)).sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
}
