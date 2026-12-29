import { useEffect, useRef, useState } from 'react';
import { IDS_MAX, isPersonalBot } from '../../core/botAliases.mjs';

const ASKING = Symbol('asking');
const LOST = Symbol('lost'); // 못 읽음: 다시 물을 때를 기다려요
const AGAIN_MS = 5000; // 못 읽으면 이만큼 뒤에, 그다음부터는 두 배씩 늦춰 다시 물어요
const AGAIN_MAX_MS = 60_000;
const listen = (room, fn) => { if (room?.onEvent) return room.onEvent(fn); room?.on?.('event', fn); return () => room?.off?.('event', fn); }; // Mac window.room · 폰 room

/**
 * 구성원 줄이 없는 목록(찾기 결과·스레드 목록)에서 사람의 봇 글을 대화와 같은 별칭으로 → 글의 별칭을 주는 함수(모르면 '').
 * 목록은 바로 보이고, 처음 보는 봇만 물어 답이 오면 이름을 바꿔요. 못 읽은 동안은 "○○님의 봇"이고 조금 뒤 다시 물어요. 떠 있는 동안 바뀐 별칭과 나간 사람은 구성원 알림(member.changed)으로 바로 맞춰요.
 * read(방 번호, 주인들) → Map(주인 → 별칭) · room: 알림을 듣는 방 서버 연결 · roomId: 글에 방 번호가 없는 목록의 방 · members: 이미 받은 구성원 줄(있는 사람은 묻지 않아요)
 */
export function useBotAliases(rows, read, { room = globalThis.window?.room, roomId = null, members = null } = {}) {
  const known = useRef(new Map()); // `${방}:${주인}` → 별칭(없으면 ''), ASKING · LOST
  const live = useRef(false);
  const again = useRef({ timer: null, wait: AGAIN_MS });
  const [, redraw] = useState(0);
  const [tries, retry] = useState(0);
  const roomOf = (x) => x.roomId ?? roomId;
  const keyOf = (x) => `${roomOf(x)}:${x.authorId}`;
  const memberOf = (x) => members?.find((m) => m.userId === x.authorId);
  const ask = new Map((rows || []).filter((x) => isPersonalBot(x) && !known.current.has(keyOf(x)) && !memberOf(x)).map((x) => [keyOf(x), [roomOf(x), x.authorId]]));
  const wanted = [...ask.keys()].join(' ');
  useEffect(() => {
    live.current = true;
    const off = listen(room, (msg) => {
      if (msg?.type !== 'event' || msg.event !== 'member.changed') return;
      const key = `${msg.roomId}:${msg.data?.left ?? msg.data?.member?.userId}`;
      const name = msg.data?.left ? '' : String(msg.data?.member?.botAlias || '').trim();
      if (!known.current.has(key) || known.current.get(key) === name) return;
      known.current.set(key, name);
      redraw((n) => n + 1);
    });
    return () => { live.current = false; clearTimeout(again.current.timer); again.current.timer = null; off?.(); };
  }, [room]);
  useEffect(() => {
    if (!wanted) return;
    const owners = new Map(); // 방 번호 → 물을 봇 주인들
    for (const [key, [id, owner]] of ask) { known.current.set(key, ASKING); owners.set(id, [...(owners.get(id) || []), owner]); }
    const batches = [...owners].flatMap(([id, ids]) => Array.from({ length: Math.ceil(ids.length / IDS_MAX) }, (_, i) => [id, ids.slice(i * IDS_MAX, (i + 1) * IDS_MAX)]));
    void Promise.all(batches.map(async ([id, ids]) => {
      let names = null;
      try { names = await read(id, ids); } catch {}
      let news = false;
      for (const owner of ids) {
        const key = `${id}:${owner}`;
        if (known.current.get(key) !== ASKING) continue; // 묻는 사이 온 알림이 더 새것이에요
        if (!names) { known.current.set(key, LOST); continue; }
        const name = String(names.get(owner) || '').trim();
        known.current.set(key, name);
        news ||= !!name;
      }
      if (news && live.current) redraw((n) => n + 1);
      return !!names;
    })).then((got) => {
      const a = again.current;
      if (got.every(Boolean)) { a.wait = AGAIN_MS; return; }
      if (!live.current || a.timer) return;
      a.timer = setTimeout(() => {
        a.timer = null;
        for (const [key, name] of [...known.current]) if (name === LOST) known.current.delete(key);
        retry((n) => n + 1);
      }, a.wait);
      a.wait = Math.min(a.wait * 2, AGAIN_MAX_MS);
    });
  }, [wanted, tries]); // eslint-disable-line react-hooks/exhaustive-deps
  const nameOf = (x) => { const name = known.current.get(keyOf(x)); return typeof name === 'string' ? name : ''; };
  return (x) => (isPersonalBot(x) ? String(memberOf(x)?.botAlias || '').trim() || nameOf(x) : '');
}
