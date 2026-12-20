import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planCheck } from '../electron/flow.mjs';
import {
  advanceState, canActOnStage, claimOf, snapshotStages, stageAssignees,
  stageCovered, stageOf, stageOwnerId, stageResponders, stagesPayload,
} from '../src/lib/stages.js';

const members = [{ userId: 1, role: 'BE' }, { userId: 2, role: 'backend' }, { userId: 3 }, { userId: 4, role: 'QA' }];
const stage = { id: 'build', label: 'Build', roles: ['BE'] };
const assigned = (ownerId) => ({ ...stage, assignment: { revision: 2, ownerId, previousId: 1, nextId: null, byId: 4, mode: 'handoff' } });
const roomFor = (s) => ({ kind: 'feature', flow: true, aiGuide: 'Build', stage: s.id, stages: [s, { id: 'next' }] });
const tasks = [{ id: 10, stageId: stage.id, ownerId: 1, status: 'done' }];

test('수락한 책임자가 역할 없이도 제안을 직접 요청하고 기존 담당자도 계속 참여한다', () => {
  const s = assigned(3);
  const snap = { room: roomFor(s), members };
  assert.deepEqual(stageAssignees(s, members), [1, 2, 3]);
  assert.deepEqual(stageResponders(s, members), [1, 2, 3]);
  assert.deepEqual(members.map(m => canActOnStage(s, members, m.userId)), [true, true, true, false]);
  assert.equal(planCheck({ snap, meId: 3 }).run, false);
  assert.equal(planCheck({ snap, meId: 3, manual: true }).run, true);
  assert.equal(planCheck({ snap, meId: 1 }).run, true);
  assert.equal(planCheck({ snap, meId: 4, manual: true }).run, false);
});

test('같은 역할의 선점으로 책임자의 응답을 대신하지 않고 기존 분담도 유지한다', () => {
  const s = assigned(2);
  const snap = { room: roomFor(s), members, tasks };
  assert.deepEqual(stageResponders(s, members), [1, 2]);
  assert.equal(claimOf({ stage: s, members, tasks, userId: 1 }).claimer, 1);
  assert.equal(stageCovered(2, s, snap), false);
  assert.equal(stageCovered(2, s, { ...snap, passes: [{ stageId: s.id, userId: 2 }] }), true);
  assert.equal(planCheck({ snap, meId: 2, manual: true }).run, true);
  assert.equal(planCheck({ snap, meId: 2 }).run, false);
});

test('지목 대기 중에는 권한을 미리 주거나 스스로 넘기자고 묻지 않지만, 기다리는 시간이 지나면 누구나 넘길 수 있다', () => {
  const s = { ...stage, assignment: { revision: 1, byId: 4, nextId: 3, ownerId: null } };
  const room = roomFor(s);
  assert.equal(canActOnStage(s, members, 3), false);
  const pending = advanceState({ room, members, tasks });
  assert.equal(pending.ready, false);
  assert.deepEqual(pending.askIds, []);
  assert.equal(advanceState({ room: roomFor(stage), members, tasks }).ready, true);
  // 지목받은 사람이 답하지 않아도 단계가 멈추지 않아요: 넘길 권한이 열리는 때는 지목이 없을 때와 같아요.
  const at = Date.parse('2026-01-10T00:00:00Z');
  for (const now of [at + 1000, at + 365 * 24 * 3600 * 1000]) {
    const timed = (st) => advanceState({ room: { ...roomFor(st), stageAt: new Date(at).toISOString() }, members, now });
    assert.equal(timed(s).open, timed(stage).open);
    assert.equal(timed(s).until, timed(stage).until);
    assert.equal(timed(s).ready, false);
  }
  assert.equal(advanceState({ room: { ...room, stageAt: new Date(at).toISOString() }, members, now: at + 365 * 24 * 3600 * 1000 }).open, true);
  assert.equal(advanceState({ room: { ...room, stageAt: new Date(at).toISOString() }, members, now: at + 1000 }).open, false);
});

test('탈퇴·중지된 책임자는 제외하고 기존 역할 규칙을 적용한다', () => {
  for (const list of [members.slice(0, 2), [...members.slice(0, 2), { userId: 3, disabled: true }]]) {
    const s = assigned(3);
    assert.equal(stageOwnerId(s, list), null);
    assert.deepEqual(stageResponders(s, list), [1, 2]);
    assert.equal(canActOnStage(s, list, 3), false);
  }
  assert.equal(canActOnStage({ ...assigned(3), roles: [] }, members, 1), true);
});

test('화면 편집 사본은 책임자를 보존하고 단계 설정 요청으로 배정을 덮어쓰지 않는다', () => {
  const room = roomFor(assigned(3));
  const [copy] = snapshotStages(room.stages);
  assert.deepEqual(copy.assignment, stageOf(room).assignment);
  copy.assignment.ownerId = 4;
  assert.equal(stageOf(room).assignment.ownerId, 3);
  assert.deepEqual(stagesPayload([copy]), [stage]);
});
