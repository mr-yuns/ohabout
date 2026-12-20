import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { advanceNomineeStart, handoffSummary, newerAssignment, nextOwnerChoices, nominateBody, stageAssignmentView } from '../src/lib/stageAssignment.js';

const dir = fs.mkdtempSync(path.join(import.meta.dirname, '.tmp-assignment-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const outfile = path.join(dir, 'bundle.mjs');
await build({
  stdin: { contents: "export { default as StageAssignment } from './src/components/StageAssignment.jsx'; export { I18nProvider } from './src/lib/i18n.jsx';", resolveDir: path.join(import.meta.dirname, '..') },
  outfile, logLevel: 'silent', bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], loader: { '.css': 'empty' },
});
const { StageAssignment, I18nProvider } = await import(pathToFileURL(outfile).href);

const stageAt = '2026-01-10T00:00:00Z';
const earlier = '2026-01-09T00:00:00Z';
const members = [{ userId: 1, name: 'Oak', role: 'Design' }, { userId: 2, name: 'Bay', role: '' }, { userId: 3, name: 'Ash', role: 'QA' }];
const entry = { id: 1, roomId: 7, stageId: 'a', stageSeq: 2, title: 'Review', status: 'done', note: 'Shared result' };
const room = { id: 7, kind: 'feature', stage: 'a', stageSeq: 2, stageAt, flow: false };
const pending = { ownerId: 1, nextId: 2, byId: 1, revision: 4 };
const render = (assignment, { id = 2, enabled = true, patch = {}, locale = 'ko' } = {}) => {
  const stage = { id: 'a', roles: ['Design'], assignment };
  const user = { id, features: { stageAssignment: enabled } };
  const snap = { room: { ...room, stages: [stage] }, me: { userId: id }, members, tasks: [entry], ...patch };
  return renderToStaticMarkup(React.createElement(I18nProvider, { locale }, React.createElement(StageAssignment, { snap, stage, user })));
};

test('active members can assign across roles even when automation is off', () => {
  assert.match(render(), /담당자 지정/);
  assert.equal(render(null, { enabled: false }), '');
  assert.equal(render(null, { patch: { me: null } }), '');
  assert.equal(render(null, { patch: { members: [{ userId: 2, disabled: true }] } }), '');
  assert.equal(render(null, { patch: { room: { ...room, stages: [{ id: 'a' }], archived: true } } }), '');
});

test('nominees include self and other roles, excluding disabled, current and pending members', () => {
  const stage = { id: 'a', roles: ['Design'] };
  const snap = { room: { ...room, stages: [stage] }, me: members[2], members: [...members, { userId: 4, disabled: true }] };
  const user = { id: 3, features: { stageAssignment: true } };
  const view = stageAssignmentView(snap, stage, user, key => key);
  assert.equal(view.revision, 0);
  assert.deepEqual(view.choices, members);
  assert.deepEqual(stageAssignmentView(snap, { ...stage, assignment: pending }, user, key => key).choices, [members[2]]);
});

test('only the nominee can choose how to start, while the owner stays visible', () => {
  const mine = render(pending);
  for (const text of ['단계 담당자 · Oak', '처음부터 시작', '이어서 진행', '거절']) assert.ok(mine.includes(text));
  assert.match(render(pending, { locale: 'en' }), />Continue</);
  assert.doesNotMatch(mine, /Shared result/);
  assert.match(render(pending, { id: 1 }), /지정 취소/);
  assert.doesNotMatch(render(pending, { id: 1 }), /처음부터 시작|이어서 진행/);
  assert.doesNotMatch(render(pending, { id: 3 }), /처음부터 시작|이어서 진행|지정 취소|거절/);
});

test('only a continuing owner sees the shared summary', () => {
  const accepted = { ownerId: 2, mode: 'handoff' };
  assert.match(render(accepted), /Shared result/);
  assert.doesNotMatch(render(accepted, { id: 3 }), /인수 요약|Shared result/);
  assert.doesNotMatch(render({ ...accepted, mode: 'fresh' }), /인수 요약|Shared result/);
});

test('summary filters by room, visit and visibility, including loaded files and decision sources', () => {
  const decision = { id: 11, roomId: 7, requestId: 21, title: 'Approved', createdAt: stageAt };
  const material = { id: 22, roomId: 7, title: 'Brief', updatedAt: stageAt };
  const msg = { id: 41, roomId: 7, createdAt: stageAt, meta: { files: [{ id: 5, name: 'brief.txt' }] } };
  const hidden = [{ locked: true }, { deleted: true }, { blockedByViewer: true }, { concealed: true }, { roomId: 8 }, { stageId: 'b' }, { stageSeq: 1 }];
  const mix = x => [x, ...hidden.map((change, index) => ({ ...x, ...change, id: 100 + index }))];
  const snap = {
    room, tasks: [...mix(entry), { ...entry, status: 'dropped' }],
    decisions: [...mix(decision), { ...decision, createdAt: earlier }, { ...decision, requestId: 42 }],
    artifacts: [...mix(material), { ...material, updatedAt: earlier }],
    messages: [...mix(msg), { ...msg, createdAt: earlier }, { id: 42, roomId: 7, locked: true }],
  };
  assert.deepEqual(handoffSummary(snap), { tasks: [entry], decisions: [decision], artifacts: [material], files: [{ id: 5, name: 'brief.txt', messageId: 41, author: undefined, at: stageAt }], shared: [], prior: null });
});

test('a stage that has just begun shows what the stage before it left in the channel', () => {
  const note = (id, fields = {}) => ({ id, roomId: 7, kind: 'ai_note', authorId: 1, authorName: 'Oak', authorIsAi: true, createdAt: earlier, meta: { shared: true }, body: '## Stage one result\n\n- agreed: A', ...fields });
  const move = (id, from, to) => ({ id, roomId: 7, kind: 'system', createdAt: stageAt, meta: { event: 'stage', from: { id: from, label: 'Plan' }, to: { id: to, label: 'Design' } }, body: 'moved' });
  const messages = [
    note(5, { body: 'Before the earlier visit' }), move(10, 'z', 'p'),
    note(12), note(13, { locked: true }), note(14, { threadId: 12 }), note(15, { meta: {} }),
    { id: 16, roomId: 7, kind: 'chat', authorName: 'Bay', createdAt: earlier, meta: { files: [{ id: 9, name: 'proto.html' }] }, body: 'proto.html' },
    move(20, 'p', 'a'),
    note(22, { createdAt: stageAt, body: 'This stage result' }),
  ];
  const decisions = [{ id: 1, roomId: 7, requestId: 11, title: 'Earlier', createdAt: earlier }, { id: 2, roomId: 7, requestId: 4, title: 'Too old', createdAt: earlier },
    { id: 3, roomId: 7, requestId: 21, title: 'Now', createdAt: stageAt }];
  const stages = [{ id: 'p', label: 'Plan' }, { id: 'a', label: 'Design', assignment: { ownerId: 2, mode: 'handoff' } }];
  const summary = handoffSummary({ room: { ...room, stages }, messages, decisions });
  assert.deepEqual(summary.shared.map(x => [x.id, x.title]), [[22, 'This stage result']]);
  assert.deepEqual(summary.decisions.map(d => d.title), ['Now']);
  assert.equal(summary.prior.stageId, 'p');
  assert.deepEqual(summary.prior.shared.map(x => [x.id, x.title, x.who.author]), [[12, 'Stage one result', 'Oak']]);
  assert.deepEqual(summary.prior.decisions.map(d => d.title), ['Earlier']);
  assert.deepEqual(summary.prior.files.map(f => [f.name, f.messageId]), [['proto.html', 16]]);
  // The newest notice must be the move into this stage; otherwise nothing is guessed.
  assert.equal(handoffSummary({ room: { ...room, stage: 'p', stages }, messages, decisions }).prior, null);
  assert.equal(handoffSummary({ room: { ...room, stages }, messages: messages.filter(m => m.id !== 20), decisions }).prior, null);
  const html = render({ ownerId: 2, mode: 'handoff' }, { patch: { room: { ...room, stages }, messages, decisions, tasks: [] } });
  for (const text of ['채널에 공유된 결과', 'This stage result', '앞 단계 ‘Plan’에서 넘어온 것', 'Stage one result', 'Earlier', 'proto.html']) assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /확인할 수 있는 기록이 없어요|Before the earlier visit|Too old/);
  assert.match(render({ ownerId: 2, mode: 'handoff' }, { locale: 'en', patch: { room: { ...room, stages }, messages, decisions, tasks: [] } }), /From the previous stage, &quot;Plan&quot;/);
});

test('hand-over lists follow the stage notice, hide what the viewer cannot read and keep eight readable rows', () => {
  const note = (id, fields = {}) => ({ id, roomId: 7, kind: 'ai_note', authorId: 1, authorName: 'Oak', authorIsAi: true, createdAt: earlier, meta: { shared: true }, body: 'Result ' + id, ...fields });
  const file = (id, fields = {}) => ({ id, roomId: 7, kind: 'chat', authorName: 'Bay', createdAt: earlier, meta: { files: [{ id: 'f' + id, name: `file-${id}.txt` }] }, body: `file-${id}.txt`, ...fields });
  const moved = '2026-01-09T12:00:00Z', after = '2026-01-09T13:00:00Z';
  const move = { id: 20, roomId: 7, kind: 'system', createdAt: moved, meta: { event: 'stage', from: { id: 'p', label: 'Plan' }, to: { id: 'a', label: 'Design' } }, body: 'moved' };
  const hidden = [{ locked: true }, { deleted: true }, { blockedByViewer: true }, { concealed: true }, { pending: true }, { roomId: 8 }, { threadId: 1 }];
  const stages = [{ id: 'p', label: 'Plan' }, { id: 'a', label: 'Design' }];
  const messages = [note(1), ...hidden.map((x, i) => note(2 + i, x)), file(10), ...hidden.map((x, i) => file(11 + i, x)),
    // A finished to-do its owner posted under their own name counts; a plain chat that only claims to be shared does not.
    { id: 18, roomId: 7, kind: 'chat', authorId: 3, authorName: 'Ash', authorIsAi: false, createdAt: earlier, meta: { shared: true, completedTaskId: 4 }, body: 'Done by hand' },
    { id: 19, roomId: 7, kind: 'chat', authorId: 3, authorName: 'Ash', authorIsAi: false, createdAt: earlier, meta: { shared: true }, body: 'Plain chat' },
    move, note(21, { authorIsAi: false, createdAt: after, body: 'Typed by a person' }),
    // Posted after the move but before the flow was switched back on (the stage clock is later): still this stage.
    note(22, { createdAt: after }), file(23, { createdAt: after })];
  const decisions = [{ id: 1, roomId: 7, requestId: 1, title: 'Seen', createdAt: earlier }, { id: 2, roomId: 7, requestId: 2, title: 'Hidden source', createdAt: earlier },
    { id: 3, roomId: 7, requestId: 22, title: 'Decided here', createdAt: after }];
  const material = { id: 9, roomId: 7, title: 'Spec', updatedAt: after };
  const summary = handoffSummary({ room: { ...room, stages }, messages, decisions, artifacts: [material, { ...material, id: 8, title: 'Old spec', updatedAt: earlier }] });
  assert.deepEqual([summary.shared.map(x => x.id), summary.files.map(f => f.messageId)], [[22], [23]]);
  // Decisions and materials have no message number: the notice's time is their start, not the stage clock.
  assert.deepEqual([summary.decisions.map(d => d.title), summary.artifacts.map(a => a.title)], [['Decided here'], ['Spec']]);
  assert.deepEqual(summary.prior.shared.map(x => [x.id, x.title]), [[1, 'Result 1'], [18, 'Done by hand']]);
  assert.deepEqual(summary.prior.files.map(f => f.messageId), [10]);
  assert.deepEqual(summary.prior.decisions.map(d => d.title), ['Seen']);
  // Rows with nothing to show do not take up the eight places.
  const many = [...Array.from({ length: 9 }, (_, i) => note(1 + i)), note(10, { body: '---' }), note(11, { body: '' }), move];
  assert.deepEqual(handoffSummary({ room: { ...room, stages }, messages: many, decisions: [] }).prior.shared.map(x => x.id), [2, 3, 4, 5, 6, 7, 8, 9]);
  // No notice loaded: the stage's start time decides, as before, and nothing is called the previous stage.
  const loose = handoffSummary({ room: { ...room, stages }, messages: [note(22), note(24, { createdAt: stageAt })], decisions: [] });
  assert.deepEqual([loose.shared.map(x => x.id), loose.prior], [[24], null]);
});

test('a late reply to my own action never replaces a newer assignment already on screen', () => {
  const at = (revision, extra = {}) => ({ ...room, stages: [{ id: 'a', assignment: revision == null ? undefined : { revision } }], ...extra });
  assert.equal(newerAssignment(at(null), at(1)), true);
  assert.equal(newerAssignment(at(4), at(5)), true);
  assert.equal(newerAssignment(at(5), at(5)), false);
  assert.equal(newerAssignment(at(6), at(5)), false); // someone else's change arrived first
  assert.equal(newerAssignment(at(4, { stageSeq: 3 }), at(5)), false); // the stage moved on meanwhile
  assert.equal(newerAssignment(at(4, { id: 8 }), at(5)), false);
  assert.equal(newerAssignment(null, at(5)), false);
  assert.equal(newerAssignment(at(4), null), false);
});

test('the nominator can suggest how to start; the nominee sees it and still picks either way', () => {
  const suggested = { ...pending, suggest: 'handoff' };
  const mine = render(suggested);
  assert.ok(mine.includes('Oak 님이 이 단계를 맡아 달라고 요청했고, 이어서 진행하기를 권했어요.'));
  for (const text of ['처음부터 시작', '이어서 진행', '거절']) assert.ok(mine.includes(text));
  assert.match(mine, /class="btn sm primary"[^>]*>이어서 진행/);
  assert.doesNotMatch(mine, /class="btn sm primary"[^>]*>처음부터 시작/);
  assert.match(render({ ...pending, suggest: 'fresh' }), /class="btn sm primary"[^>]*>처음부터 시작/);
  assert.ok(render({ ...pending, suggest: 'fresh' }, { locale: 'en' }).includes('Oak asked you to take this stage and suggested Start from scratch.'));
  // No suggestion, an unknown one, or my own pick: today's line and two plain buttons.
  for (const a of [pending, { ...pending, suggest: 'later' }]) {
    assert.ok(render(a).includes('Oak 님이 이 단계를 맡아 달라고 요청했어요.'));
    assert.doesNotMatch(render(a), /btn sm primary/);
  }
  const self = render({ ownerId: 1, nextId: 2, byId: 2, revision: 4, suggest: 'handoff' });
  assert.ok(self.includes('이 단계를 어떻게 시작할까요?'));
  assert.doesNotMatch(self, /btn sm primary/);
  // Everyone else only sees who is being waited for.
  assert.ok(render(suggested, { id: 3 }).includes('Bay 님의 수락을 기다리고 있어요.'));
  assert.doesNotMatch(render(suggested, { id: 3 }), /권했어요/);
});

test('a nomination carries a suggestion only for someone else, and the advance confirm lists active members', () => {
  assert.deepEqual(nominateBody(2, 'handoff', 1), { targetId: 2, suggest: 'handoff' });
  assert.deepEqual(nominateBody(2, 'fresh', 1), { targetId: 2, suggest: 'fresh' });
  assert.deepEqual(nominateBody(1, 'handoff', 1), { targetId: 1 });
  assert.deepEqual(nominateBody(2, undefined, 1), { targetId: 2 });
  assert.deepEqual(nominateBody(2, 'later', 1), { targetId: 2 });
  const t = key => key;
  const user = { id: 2, features: { stageAssignment: true } };
  const list = [...members, { userId: 4, name: 'Elm', disabled: true }];
  const room = { id: 7, kind: 'feature', stage: 'a', stages: [{ id: 'a' }, { id: 'b' }] };
  assert.deepEqual(nextOwnerChoices({ room, members: list, user }, t), [
    { value: 1, label: 'Oak' }, { value: 2, label: 'Bay', hint: 'flow.panel.me' }, { value: 3, label: 'Ash' },
  ]);
  assert.deepEqual(nextOwnerChoices({ room, members: list, user: { id: 2, features: {} } }, t), []);
  assert.deepEqual(nextOwnerChoices({ room: { ...room, archived: true }, members: list, user }, t), []);
  assert.deepEqual(nextOwnerChoices({ room: { ...room, kind: 'dm' }, members: list, user }, t), []);
});

test('a re-asked advance confirm (open to-dos) keeps the next owner and suggestion picked the first time, from either entry', () => {
  // The first confirm starts empty; a re-ask starts from what was sent (nominateBody's result).
  assert.deepEqual(advanceNomineeStart(undefined), { targetId: 0, suggest: 'handoff' });
  assert.deepEqual(advanceNomineeStart(null), { targetId: 0, suggest: 'handoff' });
  assert.deepEqual(advanceNomineeStart(nominateBody(3, 'fresh', 1)), { targetId: 3, suggest: 'fresh' });
  assert.deepEqual(advanceNomineeStart(nominateBody(3, 'handoff', 1)), { targetId: 3, suggest: 'handoff' });
  assert.deepEqual(advanceNomineeStart(nominateBody(1, 'fresh', 1)), { targetId: 1, suggest: 'handoff' }); // self-pick: no suggestion
  assert.deepEqual(advanceNomineeStart({ targetId: '3', suggest: 'later' }), { targetId: 0, suggest: 'handoff' });
  const src = file => fs.readFileSync(path.join(import.meta.dirname, '../src', file), 'utf8');
  const confirm = src('components/AdvanceConfirm.jsx');
  assert.match(confirm, /useState\(\(\) => advanceNomineeStart\(info\.nominee\)\.targetId\)/);
  assert.match(confirm, /useState\(\(\) => advanceNomineeStart\(info\.nominee\)\.suggest\)/);
  // Both entries (the progress line's [Advance] and the stage card) put the nominee back on the re-ask.
  assert.match(src('App.jsx'), /return setAdvanceCta\(\{ \.\.\.a, open: fail\.reask, nominee \}\)/);
  assert.match(src('components/FlowPanel.jsx'), /return setAsk\(\{ \.\.\.info, open: fail\.reask, nominee \}\)/);
});

test('the suggestion step can go back to the people list on the Mac menu and the phone sheet alike', () => {
  const mac = fs.readFileSync(path.join(import.meta.dirname, '../src/components/StageAssignment.jsx'), 'utf8');
  const phone = fs.readFileSync(path.join(import.meta.dirname, '../../mobile/src/ui/StageAssignment.jsx'), 'utf8');
  assert.match(mac, /<MenuItem onClick=\{\(\) => setPick\(null\)\}>\{t\('flow\.assignment\.pickOther'\)\}<\/MenuItem>/);
  assert.match(phone, /onClick=\{\(\) => setPick\(null\)\}>\{t\('flow\.assignment\.pickOther'\)\}/);
});
