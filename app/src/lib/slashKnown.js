// 이 창이 읽은 스킬·MCP·명령의 이름(플랫폼마다). 보낸 말풍선이 입력칸과 같은 그림과 색으로 이름을 보일 때 써요(ComposerToken.jsx SaidText).
// 기억에만 두고 저장하지 않아요. 모르는 이름이 든 말풍선이 보이면(wanted) 그 대화의 입력칸이 목록을 한 번 읽어요.
import { useSyncExternalStore } from 'react';
import { appSlashItems } from '../../electron/aiCommands.mjs';

const EMPTY = [];
const lists = new Map(); // ai → 줄들(바뀔 때만 새 배열)
const wants = new Map(); // ai → 이름을 모르는 말풍선 수
const views = new Set();
const tell = () => { for (const f of [...views]) f(); };
const subscribe = (f) => { views.add(f); return () => views.delete(f); };
const keyOf = (i) => `${i.kind}:${i.name}`;

export function knownSlash(ai) {
  if (!ai) return EMPTY;
  if (!lists.has(ai)) lists.set(ai, appSlashItems(ai, { home: true }));
  return lists.get(ai);
}

/** 읽은 목록을 더해요(못 읽었으면 그대로) */
export function learnSlash(ai, items) {
  if (!ai || !Array.isArray(items)) return;
  const now = knownSlash(ai), had = new Set(now.map(keyOf));
  const more = items.filter((i) => i?.name && i.group !== 'ohabout' && !had.has(keyOf(i))).map(({ group, kind, name, aliases, tool }) => ({ group, kind, name, aliases: aliases || [], ...(tool ? { tool } : {}) }));
  if (!more.length) return;
  lists.set(ai, [...now, ...more]);
  tell();
}

/** 이름을 모르는 말풍선이 보이는 동안 → 그만 보일 때 부를 것 */
export function wantSlash(ai) {
  const add = (n) => { const was = wants.get(ai) || 0; wants.set(ai, was + n); if (!was !== !(was + n)) tell(); };
  add(1);
  return () => add(-1);
}
export const slashWanted = (ai) => (wants.get(ai) || 0) > 0;

/** 이름일 수 있는 "/낱말"이 있는지(경로·날짜는 아님) */
export const saysSlash = (text) => /(?:^|\s)\/\p{L}[^\s/]*(?!\S)/u.test(text || '');

export const useKnownSlash = (ai) => { const read = () => knownSlash(ai); return useSyncExternalStore(subscribe, read, read); };
export const useSlashWanted = (ai) => { const read = () => slashWanted(ai); return useSyncExternalStore(subscribe, read, read); };
