import test from 'node:test';
import assert from 'node:assert/strict';
import { planPrompt } from '../electron/flow.mjs';
import { roomInfoParts, roomInfoChanges } from '../electron/prompts.mjs';
import { claimView, judgeInfos, progressLine } from '../src/lib/flow.js';

const me = { userId: 2, name: 'River', role: '', ai: 'codex' };
const stage = { id: 's1', label: 'Review', roles: ['Design'] };
const members = [{ userId: 1, name: 'Oak', role: 'Design' }, me];
const tasks = [{ id: 5, title: 'Original', status: 'done', ownerId: 1, stageId: 's1', stageSeq: 1, handoff: 'Published findings' },
  { id: 6, title: 'Hidden', ownerId: 1, locked: true, status: 'done', stageId: 's1', stageSeq: 1, handoff: 'Secret findings' }];
const snap = assignment => ({
  room: { id: 7, kind: 'feature', title: 'Review', stages: [{ ...stage, assignment }, {id:'s2',label:'QA',roles:[]}], stage: 's1', stageSeq: 1, flow: true, aiGuide:'Review orders' },
  members, tasks, me, messages: [],
});
const parts = assignment => roomInfoParts(snap(assignment), me, me.name, { includeTasks: true });

test('the recipient controls continuation, including in the same session', () => {
  const pending = parts({ nextId: 2 });
  const fresh = parts({ ownerId: 2, mode: 'fresh' });
  const continued = parts({ ownerId: 2, mode: 'handoff' });
  assert.doesNotMatch(pending.dynamicText + fresh.dynamicText, /Published findings/);
  assert.match(fresh.dynamicText, /처음부터 시작/);
  assert.match(continued.dynamicText, /이어서 진행/);
  assert.match(continued.dynamicText, /Published findings/);
  assert.doesNotMatch(continued.dynamicText, /Secret findings/);
  assert.match(roomInfoChanges(fresh, continued).map(c => c.text).join(' '), /Published findings/);
  assert.doesNotMatch(parts({ownerId:1, mode:'handoff'}).dynamicText, /Published findings/);
  assert.doesNotMatch(parts({ownerId:999, mode:'handoff'}).dynamicText, /이어서 진행/);
});

test('a designated member without a standing role can request a plan', () => {
  const p = planPrompt({snap: snap({ownerId:2,mode:'fresh'}),meId:2});
  assert.doesNotMatch(p,/지목되지 않았으면|역할이 정해지지 않은 구성원/);
  assert.match(p,/담당자/);
});

test('a nomination is visible even if stage automation is disabled', () => {
  const data = snap({nextId:2,byId:1});
  data.room.flow = false;
  const result = progressLine({...data,meId:2});
  assert.equal(result.cta?.kind,'assignment');
  assert.notEqual(result.tone,'done');
});

test('a designated lead is not shown as covered by a teammate’s earlier claim', () => {
  const data = snap({ownerId:2, mode:'handoff'});
  data.members = [members[0],{...me,role:'Design'}];
  const current = data.room.stages[0];
  assert.notEqual(judgeInfos(current,{...data,meId:2}).find(p=>p.me).state,'claimed');
  assert.equal(claimView(current,{...data,meId:2}).claimer,'');
});

test('a continuing owner is told which shared results exist, never their full text or hidden ones', () => {
  const note = (id, fields = {}) => ({ id, roomId: 7, kind: 'ai_note', authorId: 1, authorName: 'Oak', authorIsAi: true, createdAt: '2026-01-09T00:00:00Z', meta: { shared: true }, body: 'Stage one result\n' + 'x'.repeat(600), ...fields });
  const move = { id: 20, roomId: 7, kind: 'system', createdAt: '2026-01-10T00:00:00Z', body: 'moved', meta: { event: 'stage', from: { id: 's0', label: 'Plan' }, to: { id: 's1', label: 'Review' } } };
  const messages = [note(12), note(13, { locked: true, body: 'Locked result' }), note(14, { authorId: 2, authorName: 'River', body: 'My own result' }),
    note(15, { threadId: 12, body: 'Thread result' }), note(16, { meta: {}, body: 'Bot chat' }), move, note(22, { body: 'This stage result' })];
  const data = assignment => ({ ...snap(assignment), messages });
  const info = (assignment, includeTasks = true) => roomInfoParts(data(assignment), me, me.name, { includeTasks });
  const continued = info({ ownerId: 2, mode: 'handoff' });
  assert.match(continued.sections.handover, /앞 단계 ‘Plan’ · #12 · Oak님의 봇 · .* · Stage one result x+…$/m);
  assert.match(continued.sections.handover, /이번 단계 · #22 · Oak님의 봇 · .* · This stage result/);
  assert.match(continued.sections.handover.split('\n')[0], /^이 단계의 담당자는 나입니다\(이어서 진행\)/);
  assert.ok(continued.sections.handover.split('\n')[2].length < 400);
  assert.doesNotMatch(continued.dynamicText, /Locked result|My own result|Thread result|Bot chat/);
  assert.match(continued.dynamicText, /이어받은 공유 결과/);
  for (const other of [info({ nextId: 2 }), info({ ownerId: 1, mode: 'handoff' }), info({ ownerId: 2, mode: 'handoff' }, false), info({ ownerId: 2, mode: 'fresh' }, false)]) assert.equal(other.sections.handover, undefined);
  // Starting fresh says so and lists nothing. The stage line itself is the same on every kind of turn.
  assert.match(info({ ownerId: 2, mode: 'fresh' }).sections.handover, /^이 단계의 담당자는 나입니다\(처음부터 시작\)[^\n]*$/);
  assert.equal(continued.sections.stage, info({ ownerId: 2, mode: 'handoff' }, false).sections.stage);
  assert.doesNotMatch(continued.sections.stage, /이어서 진행/);
  // Sent once, then only when it changes; a flow turn (no to-do list) neither carries nor retracts it.
  assert.deepEqual(roomInfoChanges(continued, continued), []);
  assert.ok(roomInfoChanges(info({ ownerId: 2, mode: 'fresh' }), continued).some(c => c.key === 'handover' && /Stage one result/.test(c.text)));
  assert.ok(!roomInfoChanges(continued, info({ ownerId: 2, mode: 'handoff' }, false)).some(c => c.key === 'handover'));
  assert.doesNotMatch(roomInfoChanges(continued, info({ ownerId: 2, mode: 'fresh' })).find(c => c.key === 'handover').text, /Stage one result|이어받은 공유 결과/);
  assert.deepEqual(roomInfoChanges(continued, info({ ownerId: 2, mode: 'handoff' }, false)), []);
  assert.match(roomInfoChanges(continued, info({ ownerId: 1, mode: 'handoff' })).find(c => c.key === 'handover').text, /내가 이 단계의 담당자가 아닙니다/);
});

test('the hand-over list uses the same stage bounds as the screen and never guesses', () => {
  const note = (id, fields = {}) => ({ id, roomId: 7, kind: 'ai_note', authorId: 1, authorName: 'Oak', authorIsAi: true, createdAt: '2026-01-09T00:00:00Z', meta: { shared: true }, body: 'Result ' + id, ...fields });
  const move = { id: 20, roomId: 7, kind: 'system', createdAt: '2026-01-09T12:00:00Z', body: 'moved', meta: { event: 'stage', from: { id: 's0', label: 'Old name' }, to: { id: 's1', label: 'Review' } } };
  const hidden = [{ locked: true }, { deleted: true }, { blockedByViewer: true }, { concealed: true }, { pending: true }, { roomId: 8 }, { threadId: 1 }];
  const handover = (messages, patch = room => room) => {
    const data = snap({ ownerId: 2, mode: 'handoff' });
    return roomInfoParts({ ...data, room: patch(data.room), messages }, me, me.name, { includeTasks: true }).sections.handover;
  };
  const rows = text => text.split('\n').slice(2).map(line => line.split(' · ').slice(0, 2).join(' · '));
  const messages = [note(1), ...hidden.map((x, i) => note(2 + i, x)),
    { id: 18, roomId: 7, kind: 'chat', authorId: 1, authorName: 'Oak', authorIsAi: false, createdAt: '2026-01-09T00:00:00Z', meta: { shared: true, completedTaskId: 4 }, body: 'Done by hand' },
    { id: 19, roomId: 7, kind: 'chat', authorId: 1, authorName: 'Oak', authorIsAi: false, createdAt: '2026-01-09T00:00:00Z', meta: { shared: true }, body: 'Plain chat' },
    move, note(21, { authorIsAi: false, body: 'Typed by a person' }), note(22), note(23, { body: '---' })];
  // The flow was switched back on after #22 (the stage clock is later): the notice still decides.
  const later = room => ({ ...room, stageAt: '2026-01-10T00:00:00Z' });
  assert.deepEqual(rows(handover(messages, later)), ['- 앞 단계 ‘Old name’ · #1', '- 앞 단계 ‘Old name’ · #18', '- 이번 단계 · #22']);
  // A stage still in the list is called by its current name, like on the screen.
  assert.match(handover(messages, room => ({ ...room, stages: [{ id: 's0', label: 'Plan' }, ...room.stages] })), /^- 앞 단계 ‘Plan’ · #1 /m);
  // Neither a notice nor a start time: nothing is listed. With a start time only, what came after it.
  assert.doesNotMatch(handover([note(1), note(22)]), /#\d|이어받은 공유 결과/);
  // Eight of each part at most, the newest ones.
  const many = [...Array.from({ length: 10 }, (_, i) => note(1 + i)), move, ...Array.from({ length: 10 }, (_, i) => note(30 + i))];
  assert.deepEqual(rows(handover(many)).map(row => row.replace(/^.* · /, '')), ['#3', '#4', '#5', '#6', '#7', '#8', '#9', '#10', '#32', '#33', '#34', '#35', '#36', '#37', '#38', '#39']);
  assert.deepEqual(rows(handover([note(1), note(22, { createdAt: '2026-01-11T00:00:00Z' })], later)), ['- 이번 단계 · #22']);
});
