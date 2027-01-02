// 작업 공간 채널 기록의 작업 카드(WP3, WorkCards.jsx): Mac 작업 공간 패널(WorkspacePanel.jsx channelEntry·AiTaskCard.jsx)과 같은 자리에 같은 글·상태·단추.
// 줄은 Mac 이 줄여 보낸 그대로(app/electron/remoteWork.mjs slimEntry) 그려 봐요. 단추는 원격 요청(room.answerReview·ws.flowBrief)과 진행 단계 화면으로 가요.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React, { act } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { createServer } from 'vite';
import { slimEntry } from '../../app/electron/remoteAi.mjs';
import { reviewBase } from '../../app/electron/remoteWork.mjs';
import { fakePage, findAll, propsOf } from './support/dom.mjs';

const server = await createServer({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', server: { middlewareMode: true, hmr: false }, appType: 'custom' });
after(() => server.close());
const { AiEntry } = await server.ssrLoadModule('/src/ui/AiParts.jsx');
const { WorkPlace } = await server.ssrLoadModule('/src/ui/WorkCards.jsx');
const { mergeEntries } = await server.ssrLoadModule('/src/ui/aiState.js');
const { t } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/i18n/index.mjs', import.meta.url).pathname);
const { handoffText } = await server.ssrLoadModule('/@fs' + new URL('../../app/core/botHandoff.mjs', import.meta.url).pathname);
const { TurnData } = await server.ssrLoadModule('/src/ui/stepData.js');

const plain = (html) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const draw = (raw, place = {}, working = false) => plain(renderToStaticMarkup(React.createElement(WorkPlace.Provider, { value: { roomId: 1, dm: 'channel', ...place } },
  React.createElement(AiEntry, { e: slimEntry(raw), ai: 'claude', working, toast() {} }))));

test('할 일 제안·결과: 종류·단계·상태 칩·항목·질문·보류·메모, 확인할 것은 진행 단계 화면으로(Mac 의 진행 현황)', () => {
  const plan = { id: 'p1', type: 'plan', status: 'pending', stageLabel: 'Build', items: [{ title: 'Write tests', ownerName: 'Kim' }], questions: [{ toName: 'Lee', text: 'Which API?' }], held: ['Deploy | waiting for keys'], memo: 'why' };
  let text = draw(plan, { onFlowOpen() {} });
  for (const s of [t('workspace.flow.kind.plan'), t('workspace.flow.stage', { label: 'Build' }), t('workspace.flow.plan.pending'), 'Write tests', ' · Kim', t('workspace.flow.askTo', { name: 'Lee', text: 'Which API?' }), t('workspace.ans.memo'), t('workspace.flow.openInfo')]) assert.ok(text.includes(s), s);
  assert.ok(!text.includes(t('workspace.flow.answerCond')), '지금 보류 제안이 아니면 조건 답하기 없음');
  assert.ok(draw({ ...plan, status: 'deferred', items: [] }, { onFlowOpen() {}, flow: { deferredId: 'p1' } }).includes(t('workspace.flow.answerCond')));
  assert.ok(draw({ ...plan, status: 'approved' }, { onFlowOpen() {} }).includes(t('workspace.flow.seeTasks')));
  assert.ok(!draw(plan).includes(t('workspace.flow.openInfo')), '갈 곳이 없으면 단추 없음');
  assert.ok(draw({ ...plan, status: 'expired', reason: 'Too old' }).includes('Too old'));
  text = draw({ id: 'r1', type: 'result', status: 'shared', outcome: 'done', title: 'Write tests', share: 'All **green**', reason: 'x', postedBody: 'Posted body' });
  for (const s of [t('workspace.flow.kind.result'), t('flow.start.title', { title: 'Write tests' }), t('workspace.flow.result.shared'), 'Posted body']) assert.ok(text.includes(s), s);
  text = draw({ id: 'r2', type: 'result', status: 'pending', outcome: 'ask', title: 'T', share: '', questions: [{ toName: 'me', text: 'Pick one' }], answer: 'A' });
  for (const s of [t('workspace.flow.kind.ask'), t('workspace.flow.askMe', { text: 'Pick one' }), t('workspace.flow.myAnswer', { text: 'A' })]) assert.ok(text.includes(s), s);
  assert.ok(draw({ id: 'r3', type: 'result', status: 'shared', outcome: 'blocked', title: 'T', share: 's' }).includes(t('workspace.flow.queued')));
});

test('기준 문서: 자료 읽기 한 줄·채널 이해 요약·접은 본문, 지금 확인을 기다리는 요약에만 [맞아요]·[고쳐 주세요]', () => {
  const brief = { id: 'b1', type: 'brief', stageLabel: 'Build', text: 'Body text', sources: [{ id: 'S1', kind: 'link', status: 'read', title: 'Spec' }, { id: 'S2', kind: 'link', status: 'unread', title: 'Wiki' }], summary: { goal: 'Ship it', scope: [{ text: 'Phone', src: ['S1'] }], decided: [], open: [{ text: 'Date', src: [] }] }, corrections: ['less'] };
  const remote = { ws: { flowBrief() {} } };
  let text = draw(brief, { remote, flow: { brief: { id: 'b1', confirm: 'wait' } } });
  for (const s of [t('workspace.flow.baseDoc'), t('flow.brief.readLine', { read: 1, total: 2, partial: 0 }), t('flow.briefUi.summary'), 'Ship it', 'Phone', 'Spec', 'Date', t('flow.briefUi.corrections', { list: 'less' }), t('workspace.flow.summaryOpen'), 'Body text', t('flow.briefUi.fix'), t('flow.briefUi.confirm')]) assert.ok(text.includes(s), s);
  for (const flow of [null, { brief: { id: 'b1', confirm: '' } }, { brief: { id: 'other', confirm: 'wait' } }]) assert.ok(!draw(brief, { remote, flow }).includes(t('flow.briefUi.confirm')), JSON.stringify(flow));
  // 혼자인 채널의 방향 초안: 줄을 요약 위에 보이고 단추는 하나(Mac 과 같은 글)
  text = draw(brief, { remote, flow: { brief: { id: 'b1', confirm: 'wait', solo: true, draft: [{ stageId: 's1', label: 'Build', produce: 'App', done: 'Live' }], diff: [{ stageId: 's1', label: 'Build', field: 'done', says: 'Beta' }] } } });
  for (const s of ['App', 'Live', t('flow.direction.diffTitle'), 'Beta', t('flow.direction.soloConfirm')]) assert.ok(text.includes(s), s);
});

test('질문에 대한 답: 확인 대기는 고칠 칸·조사한 곳·[버리기]·[채널에 공유], 바뀐 질문은 견주기와 [다시 조사], 끝난 답은 글 그대로(접지 않음)', () => {
  const remote = { room: { answerReview() {} } };
  const pending = { id: 'a1', type: 'answer', status: 'pending', title: 'About API', share: 'Use v2', sources: 'docs/api.md', reason: 'Check first', relayBy: 'bot', original: 'raw' };
  let text = draw(pending, { remote });
  for (const s of [t('workspace.ans.kind'), t('workspace.ans.pending'), 'About API', 'Check first', t('chat.msg.relayOriginal'), t('workspace.ans.sourcesLabel'), t('workspace.ans.discard')]) assert.ok(text.includes(s), s);
  assert.match(renderToStaticMarkup(React.createElement(WorkPlace.Provider, { value: { roomId: 1, dm: 'channel', remote } }, React.createElement(AiEntry, { e: slimEntry(pending), toast() {} }))), /<textarea[^>]*>Use v2<\/textarea>/);
  text = draw({ ...pending, status: 'stale', reason: '', questionText: 'Old Q', currentQuestionText: 'New Q' }, { remote });
  for (const s of [t('workspace.ans.stale'), t('workspace.ans.staleReason'), t('workspace.ans.compare'), 'Old Q', 'New Q', t('workspace.ans.retry')]) assert.ok(text.includes(s), s);
  const long = 'line\n\n'.repeat(80) + 'THE END';
  text = draw({ ...pending, status: 'shared', share: long, reason: '' }, { remote });
  for (const s of [t('workspace.ans.kind'), 'THE END', t('chat.msg.sources'), 'docs/api.md']) assert.ok(text.includes(s), s);
  assert.ok(!text.includes(t('workspace.ans.discard')));
  for (const [status, key] of [['discarded', 'workspace.ans.discarded'], ['superseded', 'workspace.ans.superseded'], ['question_deleted', 'workspace.ans.deleted']]) assert.ok(draw({ ...pending, status }).includes(t(key)), status);
});

test('조사·판정 한 줄과 옛 맡긴 일 카드: 도는 일이 없으면 멈춘 것으로, 맡긴 메시지·결과·참고한 대화·복사', () => {
  const task = { id: 't1', type: 'task', status: 'running', flow: 'plan', text: 'Reading', at: '2027-01-02T01:00:00Z' };
  assert.ok(draw(task, {}, true).includes(`Reading · ${t('workspace.flow.sum.running')}`));
  assert.ok(draw(task, {}, false).includes(`Reading · ${t('workspace.flow.sum.stalled')}`));
  assert.ok(draw({ ...task, flow: undefined, status: 'failed' }).includes(`Reading · ${t('workspace.flow.res.failed')}`));
  assert.ok(draw({ ...task, status: 'waiting' }).includes(t('workspace.flow.sum.waiting')));
  assert.ok(draw({ id: 'd1', type: 'decision', text: 'Kim approved' }).includes('Kim approved'));
  const k = { id: 'k1', type: 'aitask', status: 'done', dest: 'reply', title: '', origin: { id: 5, text: 'Can you check?', kind: 'chat', authorName: 'Park' }, rounds: [{ note: 'be brief' }], result: { body: 'Checked it', refs: [{ id: 6, snippet: 'earlier msg', authorName: 'Park', createdAt: '2027-01-02T00:00:00Z' }], examined: ['a.js'] } };
  const text = draw(k, { onView() {} });
  for (const s of [t('ai.task.status.done'), 'Can you check?', 'be brief', 'Checked it', t('ai.task.refs'), 'earlier msg', t('ai.task.examined'), t('ai.task.copy')]) assert.ok(text.includes(s), s);
  assert.ok(!text.includes(t('ai.ask.giveUp')) && !text.includes(handoffText(t).carryButton), '요청을 모르는 Mac(다리 없음)이면 [그만두기]·[이어 하기]를 두지 않아요');
  assert.ok(draw({ ...k, status: 'running', since: new Date().toISOString(), result: null }).includes(t('ai.task.running')));
  assert.ok(draw({ ...k, status: 'running', since: '2020-01-01T00:00:00Z', result: null }).includes(t('ai.task.status.stopped')), '앱을 껐다 켠 뒤 남은 줄');
});

test('단추: 답 공유·버리기·다시 조사는 room.answerReview, 기준 문서 확인은 ws.flowBrief(받은 작업 공간 정보를 화면에), 제안은 진행 단계 화면, 참고한 글로 가기', async (t0) => {
  const doc = fakePage(t0);
  globalThis.ResizeObserver ||= class { observe() {} disconnect() {} };
  const calls = [];
  const remote = {
    room: { answerReview: async (...a) => { calls.push(['answerReview', ...a]); return { ok: true }; } },
    ws: { flowBrief: async (...a) => { calls.push(['flowBrief', ...a]); return { has: true, flow: {} }; } },
  };
  const place = { roomId: 1, dm: 'channel', remote, flow: { brief: { id: 'b1', confirm: 'wait' } }, onFlowOpen: () => calls.push(['flowOpen']), onView: (...a) => calls.push(['view', ...a]), onWs: (ws) => calls.push(['ws', ws.has]) };
  const rows = [
    { id: 'a1', type: 'answer', status: 'pending', title: 'Q', share: 'Use v2', sources: 'docs' },
    { id: 'a2', type: 'answer', status: 'stale', title: 'Q2', share: 'x' },
    { id: 'b1', type: 'brief', stageLabel: '', text: 'b', summary: { goal: 'G', scope: [], decided: [], open: [] } },
    { id: 'p1', type: 'plan', status: 'pending', stageLabel: 'Build', items: [{ title: 'x' }] },
    { id: 'k1', type: 'aitask', status: 'done', dest: 'reply', origin: { id: 5, text: 'origin' }, result: { body: 'b', refs: [{ id: 6, threadId: 9, snippet: 'ref msg' }] } },
  ];
  const box = doc.createElement('div');
  doc.body.appendChild(box);
  const root = createRoot(box);
  await act(async () => root.render(React.createElement(WorkPlace.Provider, { value: place }, rows.map((r) => React.createElement(AiEntry, { key: r.id, e: slimEntry(r), toast() {} })))));
  const button = (label, nth = 0) => findAll(box, (n) => n.tagName === 'BUTTON' && n.textContent.includes(label))[nth];
  const press = async (el) => { assert.ok(el); await act(async () => { await propsOf(el).onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: el }); await new Promise((r) => setTimeout(r, 0)); }); };
  await press(button(t('room.term.shareLabel', { kind: 'channel', pair: '' })));
  await press(button(t('workspace.ans.retry')));
  await press(button(t('flow.briefUi.confirm')));
  await press(button(t('workspace.flow.openInfo')));
  await press(button('ref msg'));
  await press(button('origin'));
  assert.deepEqual(calls, [
    ['answerReview', 1, 'a1', 'share', { share: 'Use v2', sources: 'docs', edited: false, base: reviewBase(rows[0]) }],
    ['answerReview', 1, 'a2', 'retry', {}],
    ['flowBrief', 1, 'b1', 'confirm', ''], ['ws', true],
    ['flowOpen'],
    ['view', 6, 9],
    ['view', 5, null],
  ]);
  calls.length = 0;
  await press(button(t('workspace.ans.discard')));
  assert.deepEqual(calls, [['answerReview', 1, 'a1', 'discard', { base: reviewBase(rows[0]) }]], '고치지 않았으면 묻지 않고 버려요');
  await act(async () => root.unmount());
});

test('기록 합치기·연결: 작업 카드 줄도 받아 두고(모르는 줄은 건너뜀), 작업 공간 화면이 맥락을 주고, 폰 bridge 에 두 요청이 있어요', () => {
  const list = mergeEntries([], [{ id: 'p1', type: 'plan', status: 'pending' }, { id: 'x', type: 'mystery' }, { id: 'a1', type: 'answer', status: 'pending' }]);
  assert.deepEqual(list.map((e) => e.id), ['p1', 'a1']);
  assert.equal(mergeEntries(list, [{ id: 'a1', type: 'answer', status: 'shared', reason: '' }])[1].status, 'shared');
  const screen = readFileSync(new URL('../src/ui/WorkspaceScreen.jsx', import.meta.url), 'utf8');
  assert.match(screen, /<WorkPlace\.Provider value=\{workPlace\}><AiChat/);
  assert.match(readFileSync(new URL('../src/ui/routes.jsx', import.meta.url), 'utf8'), /onFlowOpen=\{\(\) => c\.openRoom\(p\.roomId, \{ stage: true \}\)\}/);
  const bridge = readFileSync(new URL('../src/bridge/remote.js', import.meta.url), 'utf8');
  assert.match(bridge, /answerReview: \(roomId, entryId, action, o = \{\}\) => this\.request\('room\.answerReview'/);
  assert.match(bridge, /flowBrief: \(roomId, entryId, action, text = ''\) => this\.request\('ws\.flowBrief'/);
});

test('WP3b 그리기: 답의 넘긴 방의 글·한 일 접기, 혼자인 채널 초안의 정할 사람·근거·어디서 온 줄, 맡긴 일의 [그만두기]·[이어 하기]·파일 열기', () => {
  const answer = { id: 'a1', type: 'answer', status: 'shared', title: 'Q', share: 'Done', contextText: '<room_message_ab12>\nKim: ship it\n</room_message_ab12>', contextNote: '', parts: [{ id: 'x1', kind: 'tool', name: 'Read', input: { file_path: 'a.md' }, output: 'ok' }] };
  let text = draw(answer);
  for (const s of [t('workspace.ans.contextView', { note: t('workspace.ans.contextNote') }), 'Kim: ship it', t('ai.parts.research')]) assert.ok(text.includes(s), s);
  assert.ok(!text.includes('room_message_'), '넘긴 글의 표시 태그는 빼요(Mac 과 같음)');
  // 긴 넘긴 글은 펼칠 때 받아요(글 대신 접힌 제목만)
  text = draw({ ...answer, contextText: 'z'.repeat(5000), parts: undefined });
  assert.ok(text.includes(t('workspace.ans.contextView', { note: t('workspace.ans.contextNote') })) && !text.includes('zzzz'));
  // 혼자인 채널: 정할 사람(빈 자리는 나)·근거 칩·어디서 온 줄
  const brief = { id: 'b1', type: 'brief', stageLabel: '', text: 'b', sources: [{ id: 'S1', kind: 'link', status: 'read', title: 'Spec' }], summary: { goal: 'G', scope: [], decided: [], open: [] } };
  const flow = { brief: { id: 'b1', confirm: 'wait', solo: true, draft: [{ stageId: 's1', label: 'Build', produce: 'App', done: '', decider: null, quotes: [{ src: 'S1', text: 'must ship' }, { src: 'M12', text: 'from chat' }], certainty: 'guess' }, { stageId: 's2', label: 'Test', produce: 'QA', decider: { role: 'qa' }, quotes: [], certainty: 'habit' }] } };
  text = draw(brief, { remote: { ws: { flowBrief() {} } }, flow, me: { id: 3, name: 'Yun' } });
  for (const s of [t('flow.direction.decider'), 'Yun', 'Spec', t('flow.direction.guess'), t('flow.direction.habitOther')]) assert.ok(text.includes(s), s);
  assert.ok(text.includes('“from chat”') || text.includes(t('flow.panel.src.chat')), '출처를 모르는 근거는 Mac 처럼 대화 칩');
  // 맡긴 일: 도는 중이면 [그만두기], 끝났으면 [작업 공간에서 이어 하기](이미 넘긴 것은 없음), 내 파일은 눌러 열어요
  const remote = { ws: { taskCancel() {}, taskCarry() {} }, ai: { sentFile() {} } };
  const k = { id: 'k1', type: 'aitask', status: 'running', since: new Date().toISOString(), dest: 'reply', origin: { id: 5, text: 'Check' }, rounds: [{ batch: 'b1', files: [{ file: 'f1', name: 'log.txt', size: 3 }] }] };
  assert.ok(draw(k, { remote }, true).includes(t('ai.ask.giveUp')));
  const done = { ...k, status: 'done', result: { body: 'Checked' }, parts: [{ id: 'x1', kind: 'text', text: 'thinking aloud' }] };
  text = draw(done, { remote });
  for (const s of [handoffText(t).carryButton, t('ai.task.myFiles'), 'log.txt', t('ai.parts.research')]) assert.ok(text.includes(s), s);
  assert.ok(!draw({ ...done, carried: true }, { remote }).includes(handoffText(t).carryButton));
  const html = renderToStaticMarkup(React.createElement(WorkPlace.Provider, { value: { roomId: 1, dm: 'channel', remote } }, React.createElement(AiEntry, { e: slimEntry(done), toast() {} })));
  assert.match(html, /<button type="button" class="wc-file"/);
});

test('WP3b 단추: 고친 답은 잠깐 멈춘 뒤 한 칸씩 room.answerEdit, 맡긴 일 [그만두기]·[이어 하기]·파일, 긴 넘긴 글은 펼칠 때 받기', async (t0) => {
  const doc = fakePage(t0);
  globalThis.ResizeObserver ||= class { observe() {} disconnect() {} };
  const calls = [];
  const remote = {
    room: { answerReview: async () => ({ ok: true }), answerEdit: async (...a) => { calls.push(['answerEdit', ...a]); return { ok: true }; } },
    ws: { taskCancel: async (...a) => { calls.push(['taskCancel', ...a]); return { cancelled: true }; }, taskCarry: async (...a) => { calls.push(['taskCarry', ...a]); return { started: true, workspace: { has: true } }; } },
    ai: { sentFile: async (...a) => { calls.push(['sentFile', a[0]]); throw Object.assign(new Error('stop'), { code: 'aborted' }); } },
  };
  const place = { roomId: 1, dm: 'channel', remote, onWs: (ws) => calls.push(['ws', ws.has]) };
  const data = { key: 'k', part: async () => null, entry: async (id) => { calls.push(['entry', id]); return true; } };
  const rows = [
    { id: 'a1', type: 'answer', status: 'pending', title: 'Q', share: 'Use v2', sources: 'docs', reviewDraft: { share: 'Mac draft' } },
    { id: 'a3', type: 'answer', status: 'shared', title: 'Q3', share: 'x', contextText: 'y'.repeat(5000) },
    { id: 'k1', type: 'aitask', status: 'running', since: new Date().toISOString(), dest: 'reply', origin: { id: 5, text: 'origin' } },
    { id: 'k2', type: 'aitask', status: 'done', dest: 'reply', origin: { id: 5, text: 'origin2' }, rounds: [{ batch: 'b1', files: [{ file: 'f1', name: 'log.txt' }] }], result: { body: 'b' } },
  ];
  const box = doc.createElement('div');
  doc.body.appendChild(box);
  const root = createRoot(box);
  await act(async () => root.render(React.createElement(TurnData.Provider, { value: data }, React.createElement(WorkPlace.Provider, { value: place }, rows.map((r) => React.createElement(AiEntry, { key: r.id, e: slimEntry(r), working: r.id === 'k1', toast() {} }))))));
  const area = findAll(box, (n) => n.tagName === 'TEXTAREA')[0];
  assert.equal(propsOf(area).value, 'Mac draft', 'Mac 에서 고치던 글부터');
  await act(async () => { propsOf(area).onChange({ target: { value: 'Use v' } }); propsOf(area).onChange({ target: { value: 'Use v9' } }); });
  assert.equal(calls.filter((c) => c[0] === 'answerEdit').length, 0, '고치는 동안은 보내지 않아요');
  await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
  assert.deepEqual(calls.filter((c) => c[0] === 'answerEdit'), [['answerEdit', 1, 'a1', 'share', 'Use v9', reviewBase(rows[0])]]);
  const button = (label) => findAll(box, (n) => n.tagName === 'BUTTON' && n.textContent.includes(label))[0];
  const press = async (el) => { assert.ok(el); await act(async () => { await propsOf(el).onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: el }); await new Promise((r) => setTimeout(r, 0)); }); };
  await press(button(t('ai.ask.giveUp')));
  await press(button(handoffText(t).carryButton));
  await press(button('log.txt'));
  const fold = findAll(box, (n) => n.tagName === 'DETAILS' && n.textContent.includes(t('workspace.ans.contextView', { note: t('workspace.ans.contextNote') })))[0];
  await act(async () => { propsOf(fold).onToggle({ currentTarget: { open: true } }); await new Promise((r) => setTimeout(r, 0)); });
  assert.deepEqual(calls.filter((c) => c[0] !== 'answerEdit'), [
    ['taskCancel', 1, 'k1'],
    ['taskCarry', 1, 'k2', { carry: null, folder: undefined }], ['ws', true],
    ['sentFile', { roomId: 1, entryId: 'k2', i: 0 }],
    ['entry', 'a3'],
  ]);
  await act(async () => root.unmount());
});

test('WP3b 연결: 폰 bridge 의 새 요청 셋, 작업 공간 화면이 나(me)를 넘겨요', () => {
  const bridge = readFileSync(new URL('../src/bridge/remote.js', import.meta.url), 'utf8');
  assert.match(bridge, /answerEdit: \(roomId, entryId, field, value, base = ''\) => this\.request\('room\.answerEdit', \{ roomId, entryId, field, value, \.\.\.\(base \? \{ base \} : \{\}\) \}\)/);
  assert.match(bridge, /taskCancel: \(roomId, entryId\) => this\.request\('ws\.taskCancel'/);
  assert.match(bridge, /taskCarry: \(roomId, entryId, \{ carry = null, folder \} = \{\}\) => this\.#start\('ws\.taskCarry'/);
  assert.match(readFileSync(new URL('../src/ui/WorkspaceScreen.jsx', import.meta.url), 'utf8'), /me: me \|\| null/);
  // 옛 맡긴 일의 활동 제안은 Mac 처럼 미리보기(폰 ActivityPreview, 올리기 없이)
  assert.match(readFileSync(new URL('../src/ui/WorkCards.jsx', import.meta.url), 'utf8'), /<ActivityPreview key=\{act\.key\} proposal=\{act\} sourceId=\{taskActivitySource\(act\)\} revision=\{0\} post=\{null\}/);
});

const { withWholes } = await server.ssrLoadModule('/src/ui/AiParts.jsx');
const { shortSig } = await server.ssrLoadModule('/src/ui/aiFeed.js');

test('리뷰 2: 받은 온전한 작업 카드 줄은 카드의 긴 칸(넘긴 방의 글·답 글·맡긴 일 결과)도 바꾸고, 상태·고치던 글은 지금 줄의 것', () => {
  const now = slimEntry({ id: 'a3', type: 'answer', status: 'shared', title: 'Q', share: 'x', contextText: 'y'.repeat(5000) });
  assert.deepEqual([now.more, now.contextMore, now.context], [true, true, '']);
  const whole = slimEntry({ id: 'a3', type: 'answer', status: 'shared', title: 'Q', share: 'x', contextText: 'y'.repeat(5000) }, 400000, { full: true });
  const [got] = withWholes([{ ...now, status: 'discarded' }], new Map([['a3', { of: shortSig(now), e: { ...whole, status: 'shared' } }]]));
  assert.deepEqual([got.context.length, got.contextMore, got.more, got.status], [5000, false, false, 'discarded']);
  const html = renderToStaticMarkup(React.createElement(WorkPlace.Provider, { value: { roomId: 1, dm: 'channel' } }, React.createElement(AiEntry, { e: got, toast() {} })));
  assert.ok(html.includes('y'.repeat(200)), '받은 뒤 접기 안에 넘긴 방의 글이 보여요');
  const task = slimEntry({ id: 'k3', type: 'aitask', status: 'done', result: { body: 'z'.repeat(30000) } });
  const full = slimEntry({ id: 'k3', type: 'aitask', status: 'done', result: { body: 'z'.repeat(30000) } }, 400000, { full: true });
  const [t2] = withWholes([task], new Map([['k3', { of: shortSig(task), e: full }]]));
  assert.deepEqual([t2.result.body.length, t2.cut], [30000, false]);
});

test('리뷰 1·3·4·6: 줄인 확인 대기 답은 온전한 줄을 받기 전 고치기·올리기를 막고, changed 면 고친 글을 버리고, 줄인 맡긴 일은 [전체 보기]·온전한 글 복사', async (t0) => {
  const doc = fakePage(t0);
  globalThis.ResizeObserver ||= class { observe() {} disconnect() {} };
  const calls = [];
  const toasts = [];
  let editFails = false;
  const remote = {
    room: {
      answerReview: async (...a) => { calls.push(['answerReview', ...a]); throw Object.assign(new Error('The answer you got changed.'), { code: 'changed' }); },
      answerEdit: async (...a) => { calls.push(['answerEdit', ...a]); if (editFails) throw Object.assign(new Error('The answer you got changed.'), { code: 'changed' }); return { ok: true, base: 'abcdef01' }; },
    },
    turn: { entry: async (scope, id) => { calls.push(['turnEntry', scope, id]); return slimEntry({ id, type: 'aitask', status: 'done', result: { body: 'FULL RESULT' } }, 400000, { full: true }); } },
  };
  const data = { key: 'k', part: async () => null, entry: async (id) => { calls.push(['entry', id]); return true; } };
  const cutRow = { ...slimEntry({ id: 'a5', type: 'answer', status: 'pending', title: 'Q', share: 'part' }), cut: true, more: true }; // 옛 Mac 이 줄인 줄
  const okRow = slimEntry({ id: 'a6', type: 'answer', status: 'pending', title: 'Q6', share: 'Full', sources: '' });
  const taskRow = slimEntry({ id: 'k5', type: 'aitask', status: 'done', dest: 'reply', origin: { id: 5, text: 'o' }, result: { body: 'r'.repeat(30) } }, 10);
  const place = { roomId: 1, dm: 'channel', remote };
  const box = doc.createElement('div');
  doc.body.appendChild(box);
  const root = createRoot(box);
  const copied = [];
  const win = globalThis.window || globalThis;
  const had = win.room;
  win.room = { ...(had || {}), copyText: async (x) => { copied.push(x); return true; } };
  t0.after(() => { win.room = had; });
  await act(async () => root.render(React.createElement(TurnData.Provider, { value: data }, React.createElement(WorkPlace.Provider, { value: place }, [cutRow, okRow, taskRow].map((r) => React.createElement(AiEntry, { key: r.id, e: r, toast: (m, tone) => toasts.push([m, tone]) }))))));
  await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  const areas = findAll(box, (n) => n.tagName === 'TEXTAREA');
  assert.equal(propsOf(areas[0]).disabled, true, '줄인 답은 고칠 수 없어요');
  assert.ok(calls.some((c) => c[0] === 'entry' && c[1] === 'a5'), '온전한 줄을 곧바로 받아요');
  const shares = findAll(box, (n) => n.tagName === 'BUTTON' && n.textContent.includes(t('room.term.shareLabel', { kind: 'channel', pair: '' })));
  assert.equal(propsOf(shares[0]).disabled, true);
  // 고치다가 changed: 이 폰의 고친 글을 버리고 Mac 이 보낸 줄로(알림 한 줄)
  editFails = true;
  await act(async () => { propsOf(areas[1]).onChange({ target: { value: 'Full phone' } }); });
  assert.equal(propsOf(findAll(box, (n) => n.tagName === 'TEXTAREA')[1]).value, 'Full phone');
  await act(async () => { await new Promise((r) => setTimeout(r, 700)); });
  assert.equal(propsOf(findAll(box, (n) => n.tagName === 'TEXTAREA')[1]).value, 'Full');
  assert.deepEqual(toasts.at(-1), ['The answer you got changed.', 'bad']);
  assert.deepEqual(calls.find((c) => c[0] === 'answerEdit').slice(1), [1, 'a6', 'share', 'Full phone', okRow.base]);
  // 올리기도 changed 면 같은 길(표·고쳤는지와 함께 보냄)
  await act(async () => { await propsOf(shares[1]).onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: shares[1] }); });
  assert.deepEqual(calls.find((c) => c[0] === 'answerReview').slice(1), [1, 'a6', 'share', { share: 'Full', sources: '', edited: false, base: okRow.base }]);
  // 줄인 맡긴 일: [전체 보기]가 있고, 복사는 온전한 줄을 받아서
  assert.ok(findAll(box, (n) => n.tagName === 'BUTTON' && n.textContent.includes(t('ai.parts.viewAll'))).length >= 1);
  const copy = findAll(box, (n) => n.tagName === 'BUTTON' && n.textContent === t('ai.task.copy'))[0];
  await act(async () => { await propsOf(copy).onClick({ preventDefault() {}, stopPropagation() {}, currentTarget: copy }); });
  assert.deepEqual(calls.find((c) => c[0] === 'turnEntry').slice(1), [{ kind: 'room', roomId: 1 }, 'k5']);
  assert.deepEqual(copied, ['FULL RESULT'], '줄인 글이 아니라 온전한 글');
  assert.deepEqual(toasts.at(-1), [t('ai.task.copied'), '']);
  await act(async () => root.unmount());
});
