// 얼굴(사진·색·상태 메시지)이 서버에서 화면까지 오는 차례를 흉내 내요. 화면 쪽은 진짜 부품(방 캐시·사건 규칙·명단·기억한 얼굴)을 App.jsx 와 같은 순서로 불러요.
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

export const ME = 1;
/**
 * mods: loadMac 으로 묶은 진짜 부품. numbered: 얼굴 번호(faceV)를 싣는 새 서버인지(거짓이면 1.0.97 처럼 사진 번호만).
 * people: 사람 번호들(나 포함), rooms: 채널 번호들, dms: { 방 번호: 상대 번호 }
 */
export function faceWorld(mods, { numbered = true, people = [ME, 31], rooms = [6, 8], dms = {} } = {}) {
  mods.clearProfiles();
  // ---------- 서버
  const state = new Map(people.map((id) => [id, { photo: false, photoN: 0, tone: null, status: '', v: 0 }]));
  const face = (id, full = true) => {
    const s = state.get(id);
    return { tone: s.tone, photoV: s.photo ? s.photoN : 0, ...(full ? { statusText: s.status } : {}), ...(numbered ? { faceV: s.v } : {}) };
  };
  const member = (id) => ({ userId: id, name: `사람${id}`, role: 'member', ai: 'claude', aiStatus: 'online', ...face(id) });
  const answers = {
    me: () => ({ user: { id: ME, name: '나', ...face(ME) } }),
    rooms: () => ({ rooms: [...rooms.map((id) => ({ id, kind: 'chat', dm: null })), ...Object.entries(dms).map(([id, peer]) => ({ id: Number(id), kind: 'dm', dm: { userId: peer, name: `사람${peer}`, spaceIds: [1], ...face(peer) } }))] }),
    room: (id) => ({ room: { id, title: `채널${id}` }, messages: [], members: people.map(member) }),
    mention: () => ({ members: people.map((id) => ({ userId: id, name: `사람${id}`, ...face(id, false) })) }),
    users: () => ({ users: people.map((id) => ({ id, name: `사람${id}`, ...face(id) })) }),
  };
  // ---------- 앱(App.jsx 와 같은 차례)
  const cache = mods.createRoomCache();
  const app = { user: null, rooms: [], snap: null };
  const effect = () => mods.rememberProfiles([app.user, ...(app.snap?.members || []), ...app.rooms.map((r) => r.dm)]);
  const roomGot = (id, s, { stale = false } = {}) => {
    mods.keepPeople(s);
    if (app.snap?.room.id === id) { app.snap = mods.mergeFresh(app.snap, s, { stale }); effect(); }
  };
  const land = {
    me: (r) => { app.user = app.user ? mods.mergeMe(app.user, r.user) : r.user; effect(); },
    rooms: (r) => { app.rooms = r.rooms; effect(); },
    room: (r, id) => roomGot(id, r, { stale: true }),
    // 분할한 화면의 다른 칸·미리 받기: 열지 않은 방을 캐시에만 둬요
    pane: (r, id) => { mods.keepPeople(r); if (app.snap?.room.id !== id) cache.put(id, { snap: r }); },
    mention: (r) => mods.keepPeople(r),
    users: (r) => mods.keepPeople(r),
  };
  const heard = (m) => {
    if (m.type === 'org_changed') return ask('me');
    if (m.type === 'rooms.changed') return ask('rooms');
    if (m.type === 'space.members') { app.rooms = mods.roomsAfterMembers(app.rooms, m); return effect(); }
    if (app.snap?.room.id !== m.roomId) cache.update(m.roomId, (e) => ({ ...e, snap: mods.applyRoomEvent(e.snap, m.event, m.data) }));
    if (m.event === 'member.changed') mods.rememberProfiles([m.data.member], true);
    if (app.snap?.room.id === m.roomId) { app.snap = mods.applyRoomEvent(app.snap, m.event, m.data); effect(); }
    return undefined;
  };
  // ---------- 길: 사건은 온 차례대로, 답은 서버가 읽은 뒤 아무 때나
  const w = { on: true, late: false, events: [], pending: [], app, cache, state, landed: [] };
  const people2 = (x) => [x?.user, ...(x?.members || []), ...(x?.users || []), ...(x?.rooms || []).map((r) => r.dm), x?.data?.member].filter(Boolean);
  const note = (x) => { for (const row of people2(x)) w.landed.push([row.userId ?? row.id, row]); };
  const deliver = (p) => { note(p.r); land[p.kind](p.r, p.arg); };
  function ask(kind, arg) {
    if (!w.on) return;
    const p = { kind, arg, r: structuredClone(answers[kind === 'pane' ? 'room' : kind](arg)) }; // 서버가 읽은 때의 값
    if (w.late) w.pending.push(p); else deliver(p);
  }
  const emit = (m) => {
    if (!w.on) return; // 끊긴 동안의 소식은 놓쳐요
    const sent = structuredClone(m);
    if (w.late) w.events.push(sent); else { note(sent); heard(sent); }
  };
  Object.assign(w, {
    ask,
    /** 얼굴이 바뀜: PATCH /api/me 뒤 서버가 하는 일(server.js) */
    change(id, what) {
      const s = state.get(id);
      if ('photo' in what) { s.photo = what.photo; s.photoN += 1; if (s.photo) mods.putPhoto(id, s.photoN, `data:image/png;base64,${id}v${s.photoN}`); }
      if ('tone' in what) s.tone = what.tone;
      if ('status' in what) s.status = what.status;
      s.v += 1;
      for (const roomId of rooms) emit({ type: 'event', event: 'member.changed', roomId, data: { member: member(id) } });
      for (const [roomId, peer] of Object.entries(dms)) if (peer === id) { emit({ type: 'event', event: 'member.changed', roomId: Number(roomId), data: { member: member(id) } }); emit({ type: 'rooms.changed' }); }
      if (id === ME) emit({ type: 'org_changed' });
    },
    upload: (id) => w.change(id, { photo: true }),
    remove: (id) => w.change(id, { photo: false }),
    aiStatus(id, aiStatus = 'offline') { for (const roomId of rooms) emit({ type: 'event', event: 'member.status', roomId, data: { userId: id, aiStatus } }); },
    space(id, joined, spaceId = 2) { emit({ type: 'space.members', spaceId, joined: joined ? [id] : [], left: joined ? [] : [id] }); },
    /** 방을 열어요: 떠나는 방은 캐시에, 이미 본 방은 캐시로 먼저 그리고 뒤에서 받아요 */
    open(id) {
      if (app.snap?.room.id === id) return;
      if (app.snap) cache.put(app.snap.room.id, { snap: app.snap });
      const hit = cache.get(id);
      app.snap = hit ? hit.snap : { room: { id }, messages: [], members: [] };
      effect();
      ask('room', id);
    },
    drop() { w.on = false; w.events = []; w.pending = []; },
    back() {
      w.on = true;
      cache.markAllStale();
      mods.rosterReconnected();
      ask('me'); ask('rooms');
      if (app.snap) ask('room', app.snap.room.id);
    },
    stepEvent() { const m = w.events.shift(); if (m) { note(m); heard(m); } },
    stepAnswer(i) { const [p] = w.pending.splice(i, 1); if (p) deliver(p); },
    /** 남은 소식·답을 모두 받아요. pick(n): 0 부터 n-1 까지 하나(n 이 2 일 때 1 이면 소식 먼저) */
    drain(pick = () => 0) { while (w.events.length || w.pending.length) { if (w.events.length && (!w.pending.length || pick(2))) w.stepEvent(); else w.stepAnswer(pick(w.pending.length)); } },
    /** 화면에 보이는 얼굴: { photo: 사진 번호(글자면 0), tone, status } */
    shown(id) {
      let known = null;
      const Face = () => { known = mods.useProfile(id); return React.createElement(mods.Avatar, { id, name: '가' }); };
      const html = renderToStaticMarkup(React.createElement(Face));
      return { photo: Number(/base64,\d+v(\d+)/.exec(html)?.[1] || 0), tone: Number(/tone-(\d)/.exec(html)?.[1]), status: known?.statusText || '' };
    },
    /** 줄 하나(또는 서버의 지금 값)가 그려져야 할 모습 */
    want(id, row = face(id)) { return { photo: row.photoV, tone: Number.isInteger(row.tone) ? row.tone : id % 6, status: row.statusText || '' }; },
  });
  return w;
}
