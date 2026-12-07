// 로그인이 끝났을 때 로그인 화면에 보여 줄 안내(src/lib/notices.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expiredNotice } from '../src/lib/notices.js';

test('까닭마다 할 일을 알리고, 직접 로그아웃한 것은 안내하지 않으며, 모르는 까닭은 "오래되어 로그아웃"으로', () => {
  assert.equal(expiredNotice('logout'), '');
  assert.match(expiredNotice('password_reset'), /임시 비밀번호로 로그인/);
  assert.match(expiredNotice('password_changed'), /다른 곳에서 비밀번호를 바꿔서/);
  assert.match(expiredNotice('disabled'), /사용을 중지/);
  assert.match(expiredNotice('locked'), /로그인이 풀렸어요/);
  assert.equal(expiredNotice('device_removed'), '다른 기기에서 이 Mac의 로그인을 끝냈어요. 다시 로그인해 주세요.');
  assert.equal(expiredNotice('알 수 없음'), expiredNotice('expired'));
  assert.equal(expiredNotice(undefined), expiredNotice('expired'));
});
