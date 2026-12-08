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
  const sent = await content.seal('PUT', '/api/rooms/7/direction', { baseRev: 0, direction: { v: 1, basis, rows: cleanRows(rawRows, stages), ai: null, solo: false } });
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

test('open: wrong by or rev -> directionLocked failed; key not received -> waiting', async () => {
  const vault = vaultWith(7);
  const content = new Content({ vault, api: async () => ({}) });
  const sent = await content.seal('PUT', '/api/rooms/7/direction', { baseRev: 0, direction: { v: 1, basis, rows: cleanRows(rawRows, stages), ai: null, solo: true } });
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
  const ev = content.openEvent({ type: 'event', event: 'direction.changed', data: { room: { id: 7, direction: '', directionRev: 0 }, answers: [a] } });
  assert.equal(ev.data.room.direction, null);
  assert.equal(ev.data.answers[0].note, 'fix scope');
  assert.equal(ev.data.answers[0].noteKey, undefined);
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

test('roomCache: direction.changed merges room fields and answers', () => {
  const s = { room: { id: 1, title: 'room', directionRev: 0 }, messages: [], directionAnswers: [ans(1, 1, { a: 'agree' })] };
  const next = applyRoomEvent(s, 'direction.changed', { room: { id: 1, directionRev: 2, direction: { rev: 2, rows: [] } }, answers: [ans(2, 2, { a: 'agree' })] });
  assert.equal(next.room.title, 'room');
  assert.equal(next.room.directionRev, 2);
  assert.deepEqual(next.directionAnswers, [ans(2, 2, { a: 'agree' })]);
  assert.equal(applyRoomEvent(s, 'direction.changed', null), s);
});
