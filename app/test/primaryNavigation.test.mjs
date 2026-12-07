import test from 'node:test';
import assert from 'node:assert/strict';
import { approvalHint, PrimaryNavigation } from '../electron/primaryNavigation.mjs';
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

test('별도 창에는 같은 채널·홈 세션의 대기 종류와 이동 번호만 전달합니다', () => {
  const form = { id: 11, roomId: 3, form: true, detail: '본문', fields: [{ key: 'a' }], roomTitle: '시험' };
  assert.deepEqual(approvalHint(form, 3), { id: 11, roomId: 3, form: true, choice: false, primaryOnly: true });
  assert.equal(approvalHint(form, 4), null);
  assert.equal(approvalHint(form, null), null);
  const solo = { ...form, roomId: 'solo:codex:abcd', choice: true, form: false, questions: [{ id: 'q' }] };
  assert.deepEqual(approvalHint(solo, 4), { id: 11, roomId: solo.roomId, form: false, choice: true, primaryOnly: true });
});
