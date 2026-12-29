// 채널 방향: 잠그기 종류·풀기 검사·행별 동의 계산(저장된 답으로만)·클라이언트 캐시 반영.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as e2ee from '../electron/e2ee.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content, KIND } from '../electron/content.mjs';
import { cleanRows, rowNeed, directionStatus, mineOf, withSince, agreedShape, DIRECTION_ROWS_MAX, ROW_TEXT_MAX } from '../electron/direction.mjs';
import { applyRoomEvent } from '../src/lib/roomCache.js';

function vaultWith(roomId, version = 1, userId = 1) {
  const pair = e2ee.generateKeyPair();
  const sign = e2ee.generateSignKeyPair();
  const vault = new KeyVault({ api: async () => { throw new Error('no server'); } });
  vault.open({ userId, publicKey: pair.publicKey, privateKey: pair.privateKey, ...sign });
  vault.roomKeys.set(roomId, new Map([[version, e2ee.newKey()]]));
  vault.rooms.set(roomId, { version, stale: false, spaceId: 1, visibility: 'private', joined: true });
  return vault;
}

const stages = [
  { id: 'a', label: 'Plan', roles: ['기획'] },
  { id: 'b', label: 'Build', roles: ['프론트'] },
];
const members = [
  { userId: 1, role: '기획' },
  { userId: 2, role: '프론트' },
];
const rawRows = [
  { stageId: 'a', produce: 'one-page spec', decider: { role: '기획' }, done: 'owner signs off', quotes: [], certainty: 'sure' },
  { stageId: 'b', produce: 'working screen', decider: { role: '프론트' }, done: 'matches spec', quotes: [], certainty: 'guess' },
];
const basis = { flowHash: 'f1', stagesHash: 's1' };
const dir = (rows, rev = 1, extra = {}) => ({ rev, basis, rows: rows.map((r) => ({ since: 1, ...r })), ai: null, solo: false, by: 1, ...extra });
const ans = (userId, rev, rows) => ({ userId, rev, rows });

test('seal: direction request carries no row text', async () => {
  const content = new Content({ vault: vaultWith(7), api: async () => ({}) });
  const sent = await content.seal('PUT', '/api/rooms/7/direction', { baseRev: 0, direction: { v: 1, basis, rows: withSince([], cleanRows(rawRows, stages), 1), ai: null, solo: false } });
  const json = JSON.stringify(sent);
  assert.deepEqual(Object.keys(sent).sort(), ['baseRev', 'body', 'keyVersion']);
  assert.ok(!json.includes('one-page spec') && !json.includes('produce') && !json.includes('done'));
  assert.match(sent.body, /^v1\./);
});

test('seal: answers send enums plus a sealed note, nothing else', async () => {
  const content = new Content({ vault: vaultWith(7), api: async () => ({}) });
  const sent = await content.seal('POST', '/api/rooms/7/direction/answers', { rev: 2, rows: { a: 'agree', b: 'change' }, note: 'secret reason', agreedNow: true, extra: 'x' });
  assert.deepEqual(Object.keys(sent).sort(), ['agreedNow', 'note', 'noteKey', 'rev', 'rows']);
  assert.ok(!JSON.stringify(sent).includes('secret reason'));
  assert.match(sent.note, /^v1\./);
  const bare = await content.seal('POST', '/api/rooms/7/direction/answers', { rev: 2, rows: { a: 'agree' } });
  assert.deepEqual(bare, { rev: 2, rows: { a: 'agree' } });
});

test('M1: clearing the reason (note \'\') reaches the server as note \'\'; a blank note that was never set is not sent', async () => {
  const content = new Content({ vault: vaultWith(7), api: async () => ({}) });
  const cleared = await content.seal('POST', '/api/rooms/7/direction/answers', { rev: 2, rows: { a: 'agree', b: 'agree' }, note: '' });
  assert.deepEqual(cleared, { rev: 2, rows: { a: 'agree', b: 'agree' }, note: '' });
  assert.deepEqual(await content.seal('POST', '/api/rooms/7/direction/answers', { rev: 2, rows: { a: 'agree' }, note: '   ' }), { rev: 2, rows: { a: 'agree' } });
  assert.deepEqual(await content.seal('POST', '/api/rooms/7/direction/answers', { rev: 2, rows: { a: 'agree' }, note: null }), { rev: 2, rows: { a: 'agree' } });
});

test('open: wrong by or rev -> directionLocked failed; key not received -> waiting', async () => {
  const vault = vaultWith(7);
  const content = new Content({ vault, api: async () => ({}) });
  const sent = await content.seal('PUT', '/api/rooms/7/direction', { baseRev: 0, direction: { v: 1, basis, rows: withSince([], cleanRows(rawRows, stages), 1), ai: null, solo: true } });
  const room = { id: 7, direction: sent.body, directionKey: sent.keyVersion, directionRev: 1, directionBy: 1 };
  const ok = content.openRoom(room);
  assert.equal(ok.direction.rev, 1);
  assert.equal(ok.direction.by, 1);
  assert.equal(ok.direction.solo, true);
  assert.equal(ok.direction.rows.length, 2);
  assert.equal(ok.directionLocked, undefined);
  assert.equal(content.openRoom({ ...room, directionBy: 2 }).directionLocked, 'failed');
  assert.equal(content.openRoom({ ...room, directionRev: 2 }).directionLocked, 'failed');
  assert.equal(content.openRoom({ ...room, direction: '' }).direction, null);
  const late = new Content({ vault: (() => { const v = vaultWith(8); return v; })(), api: async () => ({}) });
  const waiting = late.openRoom({ ...room, id: 7 });
  assert.equal(waiting.directionLocked, 'waiting');
  assert.equal(waiting.direction, null);
});

test('open: answer notes check author and rev; snapshot and event are opened', async () => {
  const vault = vaultWith(7);
  const content = new Content({ vault, api: async () => ({}) });
  const sent = await content.seal('POST', '/api/rooms/7/direction/answers', { rev: 2, rows: { a: 'change' }, note: 'fix scope' });
  const a = { userId: 1, rev: 2, rows: { a: 'change' }, note: sent.note, noteKey: sent.noteKey };
  assert.equal(content.openDirectionAnswer(a, 7).note, 'fix scope');
  assert.equal(content.openDirectionAnswer({ ...a, userId: 2 }, 7).noteLocked, 'failed');
  assert.equal(content.openDirectionAnswer({ ...a, rev: 3 }, 7).noteLocked, 'failed');
  const ev = content.openEvent({ type: 'event', event: 'direction.updated', data: { room: { id: 7, direction: '', directionRev: 0 }, answers: [a] } });
  assert.equal(ev.data.room.direction, null);
  assert.equal(ev.data.answers[0].note, 'fix scope');
  assert.equal(ev.data.answers[0].noteKey, undefined);
});

test('open: the old direction.changed event (whole room) is still opened', async () => {
  const vault = vaultWith(7);
  const content = new Content({ vault, api: async () => ({}) });
  const sent = await content.seal('POST', '/api/rooms/7/direction/answers', { rev: 2, rows: { a: 'change' }, note: 'fix scope' });
  const a = { userId: 1, rev: 2, rows: { a: 'change' }, note: sent.note, noteKey: sent.noteKey };
  const ev = content.openEvent({ type: 'event', event: 'direction.changed', data: { room: { id: 7, title: 'room', direction: '', directionRev: 0 }, answers: [a] } });
  assert.equal(ev.data.room.direction, null);
  assert.equal(ev.data.answers[0].note, 'fix scope');
});

test('open: PUT and answers responses open answers[].note like the event', async () => {
  const content = new Content({ vault: vaultWith(7), api: async () => ({}) });
  const sent = await content.seal('POST', '/api/rooms/7/direction/answers', { rev: 2, rows: { a: 'change' }, note: 'fix scope' });
  const a = { userId: 1, rev: 2, rows: { a: 'change' }, note: sent.note, noteKey: sent.noteKey };
  for (const path of ['/api/rooms/7/direction', '/api/rooms/7/direction/answers']) {
    const out = content.open(path.endsWith('answers') ? 'POST' : 'PUT', path, { room: { id: 7, direction: '', directionRev: 0 }, answers: [a] });
    assert.equal(out.answers[0].note, 'fix scope', path);
    assert.equal(out.answers[0].noteKey, undefined);
  }
  // other responses with an `answers` key are left alone
  assert.deepEqual(content.open('GET', '/api/rooms/7/other', { room: { id: 7 }, answers: [a] }).answers, [a]);
});

test('kinds can\'t be swapped: a sealed direction in aiGuide fails, and the reverse', async () => {
  const content = new Content({ vault: vaultWith(7), api: async () => ({ members: [], room: { id: 7, aiGuide: '' } }) });
  const d = await content.seal('PUT', '/api/rooms/7/direction', { baseRev: 0, direction: { v: 1, basis, rows: [], ai: null, solo: false } });
  assert.equal(content.openRoom({ id: 7, aiGuide: d.body, aiGuideKey: d.keyVersion, aiGuideBy: 1 }).aiGuideLocked, 'failed');
  const g = await content.seal('PATCH', '/api/rooms/7', { aiGuide: 'guide text' });
  assert.equal(content.openRoom({ id: 7, direction: g.aiGuide, directionKey: g.aiGuideKey, directionRev: 1, directionBy: 1 }).directionLocked, 'failed');
  assert.equal(KIND.direction, 'room.direction');
  assert.equal(KIND.directionNote, 'room.direction.note');
});

test('cleanRows: drops unknown stages, follows stage order, clips text', () => {
  const rows = cleanRows([{ stageId: 'zzz', produce: 'x' }, { ...rawRows[1], produce: 'p'.repeat(500), quotes: [{ src: 's', text: 't' }, { src: 's', text: 't2' }, { src: 's', text: 't3' }] }, rawRows[0]], stages);
  assert.deepEqual(rows.map((r) => r.stageId), ['a', 'b']);
  assert.equal(rows[1].produce.length, ROW_TEXT_MAX);
  assert.equal(rows[1].quotes.length, 2);
  assert.equal(rows[0].certainty, 'sure');
  assert.equal(cleanRows('nope', stages).length, 0);
  assert.ok(DIRECTION_ROWS_MAX === 12);
});

test('rowNeed: responders plus decider role holders or user id', () => {
  const row = { stageId: 'a', decider: { role: '프론트' } };
  assert.deepEqual(rowNeed({ stageId: 'a', decider: { role: '기획' } }, stages[0], members), [1]);
  assert.deepEqual(rowNeed(row, stages[0], members), [1, 2]);
  assert.deepEqual(rowNeed({ stageId: 'a', decider: { userId: 2 } }, stages[0], members), [1, 2]);
});

test('rowNeed: a stage nobody is assigned to names only its decider, not every member', () => {
  const open = { id: 'o', label: 'Open', roles: [] };
  const three = [...members, { userId: 3, role: '디자인' }];
  assert.deepEqual(rowNeed({ stageId: 'o', decider: { userId: 1 } }, open, three), [1]);
  assert.deepEqual(rowNeed({ stageId: 'o', decider: { role: '디자인' } }, open, three), [3]);
  assert.deepEqual(rowNeed({ stageId: 'o', decider: { role: '' } }, open, three), []);
  // a role nobody holds also leaves the stage unassigned
  assert.deepEqual(rowNeed({ stageId: 'o', decider: { userId: 2 } }, { id: 'o', label: 'Open', roles: ['법무'] }, three), [2]);
});

test('status: agreed only when every named person agreed after since; time never agrees', () => {
  const d = dir(cleanRows(rawRows, stages));
  const none = directionStatus(d, [], members, stages);
  assert.equal(none.status, 'proposed');
  const half = directionStatus(d, [ans(1, 1, { a: 'agree', b: 'agree' })], members, stages);
  assert.equal(half.status, 'proposed');
  assert.deepEqual(half.rows[0].waiting, []);
  assert.deepEqual(half.rows[1].waiting, [2]);
  const onlyB = directionStatus(d, [ans(1, 1, { b: 'agree' }), ans(2, 1, { b: 'agree' })], members, stages);
  assert.equal(onlyB.rows[0].status, 'proposed'); // person 1 never answered row a
  assert.equal(onlyB.rows[1].status, 'agreed');
  const full = directionStatus(d, [ans(1, 1, { a: 'agree', b: 'agree' }), ans(2, 1, { a: 'agree', b: 'agree' })], members, stages);
  assert.equal(full.status, 'agreed');
  // time never makes a row agreed
  const later = directionStatus({ ...d, at: Date.now() + 1e9 }, [], members, stages);
  assert.equal(later.status, 'proposed');
  // an answer for an older rev than since does not count
  const fresh = dir(cleanRows(rawRows, stages).map((r) => ({ ...r, since: 3 })), 3);
  assert.equal(directionStatus(fresh, [ans(1, 2, { a: 'agree', b: 'agree' }), ans(2, 2, { a: 'agree', b: 'agree' })], members, stages).status, 'proposed');
  // an answer for a newer rev than the direction is ignored
  assert.equal(directionStatus(d, [ans(1, 9, { a: 'agree', b: 'agree' }), ans(2, 9, { a: 'agree', b: 'agree' })], members, stages).status, 'proposed');
});

test('status: one object -> row split, direction split', () => {
  const d = dir(cleanRows(rawRows, stages));
  const s = directionStatus(d, [ans(1, 1, { a: 'agree', b: 'agree' }), ans(2, 1, { a: 'agree', b: 'object' })], members, stages);
  assert.equal(s.rows[1].status, 'split');
  assert.deepEqual(s.rows[1].objected, [2]);
  assert.equal(s.status, 'split');
  assert.equal(mineOf(s, 2), 'wait');
  assert.equal(mineOf(s, 1), 'agreed'); // person 1 is named only on row a
});

test('status: solo and mineOf', () => {
  const solo = dir(cleanRows(rawRows, stages), 1, { solo: true });
  assert.equal(directionStatus(solo, [], [members[0]], stages).status, 'solo');
  assert.notEqual(directionStatus(solo, [], members, stages).status, 'solo'); // someone joined
  const d = dir(cleanRows(rawRows, stages));
  const s = directionStatus(d, [ans(1, 1, { a: 'agree', b: 'agree' })], members, stages);
  assert.equal(mineOf(s, 1), 'agreed');
  assert.equal(mineOf(s, 2), 'wait');
  assert.equal(mineOf(s, 99), null);
});

test('withSince keeps since for unchanged rows; changed row needs fresh answers', () => {
  const prev = cleanRows(rawRows, stages).map((r) => ({ ...r, since: 1 }));
  const next = cleanRows([rawRows[0], { ...rawRows[1], done: 'matches spec and design' }], stages);
  const merged = withSince(prev, next, 2);
  assert.equal(merged[0].since, 1);
  assert.equal(merged[1].since, 2);
  const d = dir(merged, 2);
  const s = directionStatus(d, [ans(1, 1, { a: 'agree', b: 'agree' }), ans(2, 1, { a: 'agree', b: 'agree' })], members, stages);
  assert.equal(s.rows[0].status, 'agreed');
  assert.equal(s.rows[1].status, 'proposed');
});

test('agreedShape has exactly {stage,produce,deciderRole,done}', () => {
  const d = dir(cleanRows(rawRows, stages).map((r) => ({ ...r, quotes: [{ src: 'doc', text: 'quoted' }] })));
  const shape = agreedShape(d, stages);
  assert.deepEqual(shape, [
    { stage: 0, produce: 'one-page spec', deciderRole: '기획', done: 'owner signs off' },
    { stage: 1, produce: 'working screen', deciderRole: '프론트', done: 'matches spec' },
  ]);
  assert.ok(!JSON.stringify(shape).includes('quoted'));
});

test('roomCache: direction.updated merges room fields and answers', () => {
  const s = { room: { id: 1, title: 'room', directionRev: 0, directionLocked: 'wait' }, messages: [], directionAnswers: [ans(1, 1, { a: 'agree' })] };
  const next = applyRoomEvent(s, 'direction.updated', { room: { id: 1, directionRev: 2, direction: { rev: 2, rows: [] } }, answers: [ans(2, 2, { a: 'agree' })] });
  assert.equal(next.room.title, 'room'); // the event carries only the direction fields: merged into the room already held
  assert.equal(next.room.directionLocked, undefined); // a stale lock flag cannot stick
  assert.equal(next.room.directionRev, 2);
  assert.deepEqual(next.directionAnswers, [ans(2, 2, { a: 'agree' })]);
  assert.equal(applyRoomEvent(s, 'direction.updated', null), s);
});

test('roomCache: the old direction.changed replaces the room and answers', () => {
  const s = { room: { id: 1, title: 'room', directionRev: 0, directionLocked: 'wait' }, messages: [], directionAnswers: [ans(1, 1, { a: 'agree' })] };
  const room = { id: 1, title: 'new title', directionRev: 2, direction: { rev: 2, rows: [] } };
  const next = applyRoomEvent(s, 'direction.changed', { room, answers: [ans(2, 2, { a: 'agree' })] });
  assert.deepEqual(next.room, room);
  assert.deepEqual(next.directionAnswers, [ans(2, 2, { a: 'agree' })]);
  assert.equal(applyRoomEvent(s, 'direction.changed', null), s);
});

test('vacant rows never count as agreed; overall needs a named row', () => {
  const st = [...stages, { id: 'c', label: 'done', roles: [] }];
  const rows = (extra) => cleanRows([...rawRows, ...extra], st);
  // closing stage with no responders and a decider role nobody holds
  const d = dir(rows([{ stageId: 'c', produce: 'sign off', decider: { role: '디자인' }, done: 'ok' }]));
  const s = directionStatus(d, [ans(1, 1, { a: 'agree' }), ans(2, 1, { b: 'agree' })], members, st);
  assert.equal(s.rows[2].status, 'vacant');
  assert.deepEqual(s.vacant, ['c']);
  assert.equal(s.status, 'agreed'); // named rows all agreed
  // only vacant rows -> never agreed
  const only = directionStatus(dir(cleanRows([{ stageId: 'c', produce: 'x', decider: { role: '디자인' } }], st)), [], members, st);
  assert.equal(only.status, 'proposed');
  // role decider with no member
  assert.equal(directionStatus(dir(cleanRows([{ stageId: 'c', produce: 'x', decider: { role: 'QA' } }], st)), [], members, st).rows[0].status, 'vacant');
  // deleted stage: row stays but has no named people
  const gone = directionStatus(dir(cleanRows(rawRows, stages)), [], members, [stages[0]]);
  assert.equal(gone.rows[1].status, 'vacant');
  // decider userId who left
  const left = directionStatus(dir(cleanRows([{ stageId: 'c', produce: 'x', decider: { userId: 9 } }], st)), [], members, st);
  assert.deepEqual(left.rows[0].need, []);
  assert.equal(left.rows[0].status, 'vacant');
});

test('since: missing, invalid or above rev fails closed to rev', async () => {
  const base = cleanRows(rawRows, stages);
  const old = [ans(1, 1, { a: 'agree', b: 'agree' }), ans(2, 1, { a: 'agree', b: 'agree' })];
  for (const since of [undefined, 0, -1, 1.5, 'x', 9]) {
    const d = { rev: 2, basis, rows: base.map((r) => ({ ...r, since })), ai: null, solo: false, by: 1 };
    assert.equal(directionStatus(d, old, members, stages).status, 'proposed', String(since));
  }
  assert.equal(base[0].since, undefined);
  const content = new Content({ vault: vaultWith(7), api: async () => ({}) });
  const code = (p) => p.then(() => 'ok', (e) => e.code);
  assert.equal(await code(content.seal('PUT', '/api/rooms/7/direction', { baseRev: 0, direction: { v: 1, basis, rows: base, ai: null, solo: false } })), 'bad_direction');
  assert.equal(await code(content.seal('PUT', '/api/rooms/7/direction', { baseRev: 0, direction: { v: 1, basis, rows: base.map((r) => ({ ...r, since: 2 })), ai: null, solo: false } })), 'bad_direction');
  assert.equal(await code(content.seal('PUT', '/api/rooms/7/direction', { baseRev: 0, direction: { v: 1, basis, rows: withSince([], base, 1), ai: null, solo: false } })), 'ok');
});

test('seal: by and rev inside cannot be overridden by the direction object', async () => {
  const vault = vaultWith(7);
  const content = new Content({ vault, api: async () => ({}) });
  const sent = await content.seal('PUT', '/api/rooms/7/direction', { baseRev: 0, direction: { v: 1, by: 99, rev: 50, basis, rows: withSince([], cleanRows(rawRows, stages), 1), ai: null, solo: false } });
  const o = content.openRoom({ id: 7, direction: sent.body, directionKey: sent.keyVersion, directionRev: 1, directionBy: 1 });
  assert.equal(o.direction.by, 1);
  assert.equal(o.direction.rev, 1);
});

test('othersAgreed: late joiner sees the row as proposed but others already agreed', () => {
  const d = dir(cleanRows([{ ...rawRows[1], decider: { role: '기획' } }], stages));
  const s = directionStatus(d, [ans(1, 1, { b: 'agree' })], members, stages, 2);
  assert.equal(s.rows[0].status, 'proposed');
  assert.equal(s.rows[0].othersAgreed, true);
  assert.equal(directionStatus(d, [ans(1, 1, { b: 'agree' })], members, stages, 1).rows[0].othersAgreed, undefined);
  assert.equal(directionStatus(d, [], members, stages, 2).rows[0].othersAgreed, undefined);
});

test('unknown when no active member is known', () => {
  const d = dir(cleanRows(rawRows, stages), 1, { solo: true });
  assert.equal(directionStatus(d, [], [], stages).status, 'unknown');
});
