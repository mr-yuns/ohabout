// 서버의 구성원 정보가 없거나·되돌려졌거나·읽을 수 없으면(이 Mac 에 사본이 있어도) 조용히 이어 가지 않고 사람에게 묻습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { trustBrokenText } from '../electron/dialogText.mjs';
import { splitConfirmTitle } from '../src/lib/confirmText.js';
import { addConfirm, confirmReply, nextConfirm } from '../src/lib/confirmQueue.js';

const main = readFileSync(fileURLToPath(new URL('../electron/main.mjs', import.meta.url)), 'utf8');
const handler = main.slice(main.indexOf("vault.on('trust-broken'"), main.indexOf('// 열쇠 기억을 이 Mac 에도 둡니다'));

test("trust-broken: 사본이 있어도 묻는다(묻기 전에 resetTrust 하지 않음) - missing·rollback·unreadable 모두", () => {
  assert.ok(handler.includes('confirmBox('));
  assert.ok(!/info\.local\s*\)\s*\{\s*vault\.resetTrust/.test(handler), '사본이 있다고 조용히 이어 가면 안 됨');
  // resetTrust 는 확인 창에서 "확인"을 누르고, 로그아웃·계정 바뀜이 아닐 때만 한 번
  assert.equal(handler.match(/vault\.resetTrust\(\)/g).length, 1);
  assert.ok(/answer\.ok && !asked\.controller\.signal\.aborted && trustAnswerApplies\(asked, trustAccount\(\)\)\) vault\.resetTrust\(\)/.test(handler));
});

test("확인 창 글(DM-220): 첫 줄은 물음 하나, 왜 달라졌는지·모르겠으면 먼저 물어보라는 말이 있고, 단추는 하는 일 이름과 [나중에], 암호 말이 없음", () => {
  for (const reason of ['missing', 'rollback', 'unreadable']) {
    const local = trustBrokenText({ reason, local: true });
    assert.equal(local.approve, '이어 가기');
    assert.ok(!local.danger);
    const fresh = trustBrokenText({ reason, local: false });
    assert.equal(fresh.approve, '새로 만들기');
    assert.equal(fresh.danger, true);
    assert.ok(fresh.message.includes('처음 보는 기기처럼 다시 믿게'), '새로 만들기의 결과를 사실대로');
    assert.ok(!fresh.message.includes('이전 메시지'), '지난 메시지가 사라진다고 하지 않음');
    for (const t of [local, fresh]) {
      assert.match(t.message, /^구성원 목록|^이 Mac에 있던 구성원 목록/);
      assert.equal(splitConfirmTitle(t.message).q, t.message.split('\n')[0], '굵은 글은 물음 한 줄뿐');
      assert.match(t.message, /잘 모르겠으면 관리자에게 먼저 물어보세요\.$/);
      assert.equal(t.reject, '나중에');
      assert.equal(t.later, true, '첫 설정 창 위에 겹치지 않아요');
      assert.ok(!/열쇠|지문|서명|암호|키|번호|구성원 확인/.test(t.message));
    }
  }
  assert.match(handler, /orchestrator\.me\?\.id !== asked\.userId/, 'MR-14: 계정의 언어가 정해진 뒤에 글을 만들어요');
});

test('미뤄도 되는 물음(later)은 다른 창이 열려 있는 동안 기다리고, 닫을 수 있는 물음이 아니라 답은 그대로 받아요', () => {
  const q = addConfirm([], { id: 'a', message: 'x?', approve: '이어 가기', reject: '나중에', later: true });
  assert.equal(nextConfirm(q, true), null);
  assert.equal(nextConfirm(q, false).reject, '나중에');
  assert.deepEqual(confirmReply(q[0], 'close'), { id: 'a', ok: false, checked: false });
});
