import test from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../core/i18n/index.mjs';

test('desktop and phone agree on search, external requests and account connections', () => {
  const ko = createI18n('ko').t;
  const en = createI18n('en').t;
  assert.equal(ko('chat.room.find'), '메시지 검색');
  assert.equal(en('chat.room.find'), 'Search messages');
  for (const key of ['home.svc.outsideList', 'mobile.svc.extOut']) {
    assert.equal(ko(key), '외부 요청');
    assert.equal(en(key), 'External request');
  }
  assert.equal(ko('chat.room.favorite'), '즐겨찾기');
  assert.match(ko('mobile.svc.connMacNote'), /외부 계정 연결/);
});
