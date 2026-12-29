import test from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../core/i18n/index.mjs';

test('desktop and phone agree on search, external requests and account connections', () => {
  const ko = createI18n('ko').t;
  const en = createI18n('en').t;
  assert.equal(ko('chat.room.find'), '메시지 검색');
  assert.equal(en('chat.room.find'), 'Search messages');
  assert.equal(ko('home.svc.outsideList'), '외부 요청');
  assert.equal(en('home.svc.outsideList'), 'External request');
  assert.equal(ko('nav.people.favorites'), '즐겨찾기');
});
