// 왼쪽 목록의 네 묶음: 채널·다이렉트 메시지·에이전트 작업·서비스 봇마다 마지막으로 움직인 것부터 몇 줄씩. 화면 없이 시험할 수 있게 따로 둬요(test/side-recents.test.mjs).
import { roomWhen } from './navLists.js';

export const SIDE_EACH = 5; // 한 묶음에 보이는 줄. 나머지는 아래 탭의 목록에서
export const SIDE_KINDS = ['channel', 'dm', 'ai', 'svc'];
const time = (v) => { const n = typeof v === 'number' ? v : Date.parse(v || ''); return Number.isFinite(n) ? n : 0; };

/**
 * rooms: 지금 워크스페이스의 방 · tasks: 에이전트 작업 줄 · bots: 서비스 봇 줄(받기 전이면 null)
 * → [{ kind: 'channel'|'dm'|'ai'|'svc', rows: [{ key, kind, name, at, n(빨간 숫자), fresh(새 글 점), muted, row }] }](줄이 없는 묶음은 뺌)
 */
export function sideRecents({ rooms = [], tasks = [], bots = [] }, each = SIDE_EACH) {
  const out = { channel: [], dm: [], ai: [], svc: [] };
  for (const r of rooms || []) {
    if (!r.joined || r.archived) continue;
    const kind = r.dm ? 'dm' : 'channel';
    out[kind].push({ key: `room:${r.id}`, kind, name: r.title || '', at: time(roomWhen(r)), n: r.dm ? r.unread || 0 : r.mentions || 0, fresh: (r.unread || 0) > 0, muted: !!r.muted, row: r }); // 숫자는 목록 줄과 같은 규칙: DM 은 안 읽은 수, 채널은 나를 부른 수
  }
  for (const r of tasks || []) if (!r.archived && !r.fresh) out.ai.push({ key: `task:${r.key}`, kind: 'ai', name: r.name || '', at: time(r.at), n: 0, fresh: !!r.unread, muted: false, row: r });
  for (const b of bots || []) out.svc.push({ key: `bot:${b.id}`, kind: 'svc', name: b.name || '', at: time(b.active?.[0]?.startedAt || b.last?.endedAt || b.last?.createdAt), n: 0, fresh: false, muted: false, row: b });
  return SIDE_KINDS.map((kind) => ({ kind, rows: out[kind].sort((a, b) => b.at - a.at).slice(0, each) })).filter((g) => g.rows.length);
}
