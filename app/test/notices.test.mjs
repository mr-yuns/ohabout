// 로그인이 끝났을 때 로그인 화면에 보여 줄 안내(src/lib/notices.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expiredNotice, goneNotice } from '../src/lib/notices.js';

test('까닭마다 할 일을 알리고, 직접 로그아웃한 것은 안내하지 않으며, 모르는 까닭은 "오래되어 로그아웃"으로', () => {
  assert.equal(expiredNotice('logout'), '');
  assert.match(expiredNotice('password_reset'), /임시 비밀번호로 로그인/);
  assert.match(expiredNotice('password_changed'), /^다른 기기에서 비밀번호를 바꿔 로그아웃됐어요\.$/);
  assert.match(expiredNotice('password_recovered'), /^비밀번호를 새로 정해서 로그아웃됐어요\.$/); // 메일로 다시 정한 것을 관리자 탓으로 말하지 않아요(QA MR-08)
  assert.match(expiredNotice('some_new_reason'), /오래되어 로그아웃/);
  assert.match(expiredNotice('disabled'), /사용을 중지/);
  assert.match(expiredNotice('locked'), /^다시 로그인해 주세요\.$/);
  assert.equal(expiredNotice('device_removed'), '다른 기기에서 이 Mac을 로그아웃했어요.');
  assert.equal(expiredNotice('알 수 없음'), expiredNotice('expired'));
  assert.equal(expiredNotice(undefined), expiredNotice('expired'));
});

test('고른 계정에 다시 들어갈 수 없으면 어느 계정인지 이름을 넣어 알려요(쓰던 계정의 일로 읽히지 않게)', () => {
  assert.equal(goneNotice('disabled', '이동료'), '이동료 계정은 관리자가 사용을 중지했어요.');
  assert.equal(goneNotice('account_deleted', '이동료'), '이동료 계정은 삭제됐어요.');
  assert.equal(goneNotice('disabled', ''), expiredNotice('disabled'), '이름도 이메일도 모르면 이름 없는 글');
});
