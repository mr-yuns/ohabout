import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PrimaryNavigation, draftKeeper, windowApproval, windowMayAnswer, windowRequests } from '../electron/primaryNavigation.mjs';
function contents(id) { const events=[]; return { id, events, isDestroyed:()=>false, send:(...args)=>events.push(args) }; }
test('로그인과 화면 준비 전 알림 이동을 보관하고 준비 후 전달',()=>{
 const q=new PrimaryNavigation(), main=contents(1); q.bind(main);
 q.send('ui:openRoom',{roomId:2}); assert.deepEqual(main.events,[]);
 q.markReady(main); assert.deepEqual(main.events,[['ui:openRoom',{roomId:2}]]);
 q.send('ui:openSpace',{spaceId:3}); assert.equal(main.events.length,2);
});
test('다른 창 준비 신호는 주 창의 이동 요청을 실행하지 않음',()=>{
 const q=new PrimaryNavigation(), main=contents(1);q.bind(main);q.send('ui:openRoom',{roomId:2});
 q.markReady(contents(2));assert.deepEqual(main.events,[]);q.markReady(main);assert.equal(main.events.length,1);
});
test('재로딩 중 마지막 이동 선택을 유지하고 창 종료·계정 변경 때 제거',()=>{
 const q=new PrimaryNavigation(), main=contents(1);q.bind(main);q.markReady(main);q.suspend(main);
 q.send('ui:openRoom',{roomId:2});q.send('ui:openRoom',{roomId:3});q.markReady(main);
 assert.deepEqual(main.events,[['ui:openRoom',{roomId:3}]]);
 q.suspend(main);q.send('ui:openRoom',{roomId:4});q.clear();q.markReady(main);assert.equal(main.events.length,1);
 q.suspend(main);q.send('ui:openRoom',{roomId:5});q.detach(main);const next=contents(3);q.bind(next);q.markReady(next);assert.deepEqual(next.events,[]);
});

test('결정 27: 따로 뗀 창에는 그 방과 에이전트 작업의 요청 전체를 주고, 다른 방의 요청은 주지 않아요', () => {
  const form = { id: 11, roomId: 3, form: true, detail: '본문', fields: [{ key: 'a' }], roomTitle: '시험' };
  assert.equal(windowApproval(form, 3), form, '내용이 빠진 채 승인되지 않게 주 창과 같은 것');
  assert.equal(windowApproval(form, 4), null);
  assert.equal(windowApproval(form, null), null);
  const solo = { ...form, roomId: 'solo:codex:abcd', choice: true, form: false, questions: [{ id: 'q' }] };
  assert.equal(windowApproval(solo, 4), solo);
  // 서비스 봇의 확인은 기다린다는 것만: 답은 주 창에서
  const bot = { id: 12, roomId: 3, detail: 'git push -f', svcBot: { botId: 1, runId: 2 } };
  assert.deepEqual(windowApproval(bot, 3), { id: 12, roomId: 3, form: false, choice: false, primaryOnly: true });
});

test('결정 27: 뗀 창의 답은 내용을 받은 요청에만, 그 창에서 사람이 방금 누른 것만 받아요', () => {
  const tool = { id: 1, roomId: 3, detail: 'npm test' };
  const bot = { id: 2, roomId: 3, svcBot: { botId: 1 } };
  assert.equal(windowMayAnswer(tool, { roomId: 3 }), true);
  assert.equal(windowMayAnswer(tool, { roomId: 4 }), false, '다른 방의 창');
  assert.equal(windowMayAnswer(tool, {}), false, '앱 창이 아님');
  assert.equal(windowMayAnswer(bot, { roomId: 3 }), false);
  assert.equal(windowMayAnswer(bot, { main: true }), true);
  const main = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const body = main.slice(main.indexOf("handle('approval:respond'"), main.indexOf("handle('ui:confirmReady'"));
  assert.match(body, /if \(!windowMayAnswer\(pending\.item, \{ main: e\.sender === win\?\.webContents, roomId: windowRoom\(e\.sender\) \}\)\) throw/);
  assert.match(body, /const pressed = Date\.now\(\) - \(windowInput\.get\(e\.sender\) \|\| 0\) <= INPUT_WINDOW_MS;/);
  assert.match(body, /if \(want !== 'deny' && !pressed\) throw/);
  assert.doesNotMatch(body, /lastRealInput/, '다른 창에서 누른 것으로 승인하지 않음');
});

test('끝난 질문에 쓰던 글은 창 하나만 입력칸에 돌려놓아요: 이 Mac 에서 답했으면 어느 창도 되돌리지 않고, 다른 기기가 답했으면 마지막에 쓴 창만', () => {
  const [main, room, other] = [{}, {}, {}];
  assert.equal(draftKeeper([main, room], { here: true, writer: room }), null, '이 Mac 의 어느 창에서든 답함');
  assert.equal(draftKeeper([main, room], { writer: room }), room);
  assert.equal(draftKeeper([main, room], { writer: other }), main, '쓴 창이 닫혔으면 맨 앞 창(같은 글을 들고 있어요)');
  assert.equal(draftKeeper([main, room]), main);
  assert.equal(draftKeeper([]), null);
  const src = readFileSync(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const answer = src.slice(src.indexOf("handle('approval:respond'"), src.indexOf("handle('ui:confirmReady'"));
  assert.match(answer, /pending\.here = true;[^\n]*\n\s*pending\.finish\(picked\.length/);
  assert.equal(src.split('pending.here = true').length, 2, '폰의 답(respondApproval)에는 붙이지 않음');
  assert.match(src, /pending\.writer = e\.sender;[\s\S]{0,400}?to !== e\.sender && windowMayAnswer\(pending\.item, \{ main: to === win\?\.webContents, roomId: windowRoom\(to\) \}\)\) to\.send\('approval:draft'/, '답할 수 있는 창에만 나눠요');
});

test('쓰던 답은 그 요청에 답할 수 있는 창에만 실어요(S5P-47)', () => {
  const ask = { id: 1, roomId: 3, choice: true, questions: [{ id: 'q' }] };
  const other = { id: 2, roomId: 4, form: true, fields: [] };
  const bot = { id: 3, roomId: 3, choice: true, svcBot: { botId: 1 } };
  const draft = { typed: { q: '비밀번호' } };
  const waiting = new Map([ask, other, bot].map((item) => [item.id, { item, draft, finish() {} }]));
  assert.deepEqual(windowRequests(waiting.values(), { main: true }), [ask, other, bot].map((x) => ({ ...x, draft })));
  assert.deepEqual(windowRequests(waiting.values(), { roomId: 3 }), [{ ...ask, draft }, windowApproval(bot, 3)], '다른 방의 요청과 서비스 봇에 쓰던 답은 주지 않음');
  assert.deepEqual(windowRequests(waiting.values(), {}), [], '앱 창이 아님');
  assert.equal(windowRequests([{ item: ask }], { main: true })[0], ask, '쓰던 답이 없으면 요청 그대로');
  assert.equal('draft' in ask, false, '원래 요청(폰에도 보내는 것)에는 붙이지 않음');
});
