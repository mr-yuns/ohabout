import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfirmGate } from '../electron/confirmGate.mjs';
import { addConfirm, confirmReply, dropConfirm, approvalAnswer, nextConfirm } from '../src/lib/confirmQueue.js';

const fakeContents = () => {
  const sent = [];
  return { sent, isDestroyed: () => false, send: (channel, payload) => sent.push({ channel, payload }) };
};
const gateWith = () => {
  let n = 0;
  const gate = new ConfirmGate({ newId: () => `id-${++n}` });
  const main = fakeContents();
  gate.bind(main);
  gate.markReady(main);
  return { gate, main };
};

test('확인 게이트: 화면이 준비되기 전에는 쓸 수 없고, 준비된 주 창에만 질문을 보냄', async () => {
  const gate = new ConfirmGate({ newId: () => 'a' });
  const main = fakeContents();
  gate.bind(main);
  assert.equal(gate.available, false);
  assert.equal(gate.markReady(fakeContents()), false); // 다른 창은 준비시킬 수 없음
  assert.equal(gate.markReady(main), true);
  const pending = gate.ask({ message: '나래 님에게 ‘전체 공간’ 열쇠를 건네줄까요?', checkbox: '체크' });
  assert.deepEqual(main.sent, [{ channel: 'ui:confirm', payload: { id: 'a', message: '나래 님에게 ‘전체 공간’ 열쇠를 건네줄까요?', checkbox: '체크', dismissable: false } }]);
  assert.equal(gate.answer(main, { id: 'a', ok: true, checked: true }), true);
  assert.deepEqual(await pending, { ok: true, checked: true, dismissed: false });
});

test('확인 게이트: 주 창의 우리 화면이 아닌 곳의 답, 모르는 번호, 이미 답한 번호는 받지 않음', async () => {
  const { gate, main } = gateWith();
  const other = fakeContents();
  const pending = gate.ask({ message: '지울까요?' });
  assert.equal(gate.answer(other, { id: 'id-1', ok: true }), false); // 별도 창
  assert.equal(gate.answer(null, { id: 'id-1', ok: true }), false);
  assert.equal(gate.answer(main, { id: 'nope', ok: true }), false); // 모르는 번호
  assert.equal(gate.answer(main, { ok: true }), false);
  assert.equal(gate.answer(main, null), false);
  assert.equal(gate.pending.size, 1);
  assert.equal(gate.answer(main, { id: 'id-1', ok: false }), true);
  assert.equal(gate.answer(main, { id: 'id-1', ok: true }), false); // 한 번만
  assert.deepEqual(await pending, { ok: false, checked: false, dismissed: false });
});

test('확인 게이트: 승인은 ok === true 일 때만, 체크는 체크박스가 있는 질문에서만, 닫기는 닫기를 허용한 질문에서만', async () => {
  const { gate, main } = gateWith();
  let p = gate.ask({ message: 'a' });
  gate.answer(main, { id: 'id-1', ok: 'true', checked: true });
  assert.deepEqual(await p, { ok: false, checked: false, dismissed: false });
  p = gate.ask({ message: 'b' });
  gate.answer(main, { id: 'id-2', ok: true, checked: true }); // 체크박스 없는 질문
  assert.deepEqual(await p, { ok: true, checked: false, dismissed: false });
  p = gate.ask({ message: 'c' });
  gate.answer(main, { id: 'id-3', ok: true, dismissed: true }); // 닫기를 허용하지 않은 질문
  assert.deepEqual(await p, { ok: true, checked: false, dismissed: false });
  p = gate.ask({ message: 'd', dismissable: true });
  gate.answer(main, { id: 'id-4', ok: true, dismissed: true });
  assert.deepEqual(await p, { ok: false, checked: false, dismissed: true });
});

test('확인 게이트: 취소 신호·화면 다시 읽기·창 닫힘이면 답하지 않은 것으로 끝나고 화면에 거두라고 알림', async () => {
  const { gate, main } = gateWith();
  const controller = new AbortController();
  const p1 = gate.ask({ message: 'a', dismissable: true, signal: controller.signal });
  controller.abort();
  assert.deepEqual(await p1, { ok: false, checked: false, dismissed: true });
  assert.deepEqual(main.sent.at(-1), { channel: 'ui:confirmCancel', payload: { id: 'id-1' } });
  assert.equal(gate.answer(main, { id: 'id-1', ok: true }), false);
  const p2 = gate.ask({ message: 'b' });
  gate.suspend(main);
  assert.equal(gate.available, false);
  assert.deepEqual(await p2, { ok: false, checked: false, dismissed: true, gone: true }); // 화면이 사라져 끝난 것은 사람이 닫은 것과 구분(gone)
  assert.equal((await gate.ask({ message: 'c' })).dismissed, true); // 준비되지 않으면 바로 닫힌 것으로 돌려줌(호출한 쪽이 네이티브로 떨어짐)
  gate.markReady(main);
  const p3 = gate.ask({ message: 'd' });
  gate.detach(main);
  assert.equal((await p3).ok, false);
  assert.equal(gate.available, false);
});

test('확인 모달 줄: 같은 번호는 한 번만 줄 세우고, 단추·Esc 의 답이 질문 종류에 맞게 만들어짐', () => {
  let q = addConfirm([], { id: 'a', message: '지울까요?' });
  q = addConfirm(q, { id: 'a', message: '또' });
  q = addConfirm(q, { id: 'b', message: '연결할까요?', checkbox: '확인하기', dismissable: true });
  q = addConfirm(q, { message: '번호 없음' });
  assert.deepEqual(q.map((r) => r.id), ['a', 'b']);
  assert.deepEqual(dropConfirm(q, 'a').map((r) => r.id), ['b']);
  assert.equal(dropConfirm(q, 'zzz'), q);
  const [a, b] = q;
  assert.deepEqual(confirmReply(a, 'approve', true), { id: 'a', ok: true, checked: false }); // 체크박스 없는 질문은 체크 없음
  assert.deepEqual(confirmReply(b, 'approve', true), { id: 'b', ok: true, checked: true });
  assert.deepEqual(confirmReply(a, 'reject'), { id: 'a', ok: false, checked: false });
  assert.deepEqual(confirmReply(a, 'close'), { id: 'a', ok: false, checked: false }); // Esc = 취소
  assert.deepEqual(confirmReply(b, 'close'), { id: 'b', ok: false, checked: false, dismissed: true }); // Esc = 닫기
  assert.equal(approvalAnswer(true), 'room');
  assert.equal(approvalAnswer(false), 'once');
});

test('설정에서 직접 연 닫을 수 있는 확인은 다른 설정 대화상자가 열려도 바로 보임', () => {
  const automatic = addConfirm([], { id: 'auto', message: '자동', dismissable: true });
  const explicit = addConfirm(automatic, { id: 'manual', message: '직접 열기', dismissable: true, force: true });
  assert.equal(nextConfirm(automatic, true), null);
  assert.equal(nextConfirm(explicit, true).id, 'manual');
});

test('이미 자동으로 열린 요청도 사용자가 확인 창 보기를 누르면 즉시 표시 우선으로 승격함', async () => {
  const { gate, main } = gateWith();
  const { signal } = new AbortController();
  const pending = gate.ask({ message: '열쇠를 건넬까요?', dismissable: true, signal });
  assert.equal(gate.promote(new AbortController().signal), false);
  assert.equal(gate.promote(signal), true);
  assert.deepEqual(main.sent.at(-1), { channel: 'ui:confirm', payload: { id: 'id-1', message: '열쇠를 건넬까요?', dismissable: true, force: true } });
  assert.equal(gate.answer(main, { id: 'id-1', ok: false }), true);
  assert.equal((await pending).ok, false);
});

test('메인 프로세스: 확인 답은 보낸 곳 확인을 거치는 통로 하나로만 받고, 승인은 실제 입력일 때만 받으며, 확인 창 글에 detail 이 없음', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const main = readFileSync(join(here, '../electron/main.mjs'), 'utf8');
  assert.match(main, /handle\('ui:confirmAnswer', \(e, payload\) => \{\n  if \(payload\?\.ok === true && Date\.now\(\) - lastRealInput > INPUT_WINDOW_MS\) throw/);
  // handle 이 trustedSender 로 보낸 곳을 확인. 모달이 준비되면 띄우지 못한 흐름 물음(넘기기·참여)을 다시 봄
  assert.match(main, /handle\('ui:confirmReady', \(e\) => \{\n  const ready = confirmGate\.markReady\(e\.sender\);[^}]*if \(ready\) orchestrator\.flowConfirmReady\(\);\n  return ready;\n\}, \{ sender: true \}\)/);
  assert.equal((main.match(/ipcMain\.handle\(/g) || []).length, 1); // 모든 통로가 handle 을 거침
  assert.ok(!/confirmBox\(\{[^}]*detail/.test(main) && !/bullets/.test(main));
  assert.equal((main.match(/confirmGate\.answer\(/g) || []).length, 1);
});

test('거절한 열쇠 요청을 되돌리면 사용자가 직접 연 확인으로 다시 표시함', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const main = readFileSync(join(here, '../electron/main.mjs'), 'utf8');
  assert.match(main, /if \(again\) openKeyAsk\(id, true\)\.catch/);
});

test('보고 있던 구성원 확인이 같은 사람의 새 요청으로 바뀌어 거둬지면 새 요청 창을 이어서 띄움', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const main = readFileSync(join(here, '../electron/main.mjs'), 'utf8');
  assert.match(main, /if \(controller\.signal\.aborted\) \{\n      setImmediate\(\(\) => \{\n        const next = vault\.pendingAsks\(\)\.find\(\(a\) => a\.userId === ask\.userId && \(explicit \|\| shouldAutoOpenKeyAsk\(a\)\)\);\n        if \(next\) openKeyAsk\(next\.id, explicit\)\.catch/);
  assert.match(main, /function shouldAutoOpenKeyAsk\(ask\)[\s\S]*?ask\.reason === 'new'[\s\S]*?ask\.isDefault/);
});
