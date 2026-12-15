// 서비스 봇 r3 정리(소유자 결정 D2·D5·D6, 2026-12-15): 채널 안 단 하나의 자리, 승인은 알림 패널·봇 홈 탭 두 곳, 봇 화면 군더더기 빼기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createI18n } from '../core/i18n/index.mjs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('채널 진행 카드: [승인]·[거절] 없이 상태 + 주인에게만 [확인하러 가기] → 그 봇의 홈 탭(D5)', () => {
  const msg = read('src/components/Message.jsx');
  const card = msg.slice(msg.indexOf('function SvcRunCard('), msg.indexOf('function Body('));
  assert.doesNotMatch(card, /svcBotApprove|answer\('once'\)|answer\('deny'\)|chat\.msg\.allow|chat\.msg\.decline/);
  assert.match(card, /ctx\.onOpenSvcBot\(m\.meta\.svcBot\.id\)\}>\{t\('chat\.msg\.goCheck'\)\}/);
  assert.match(read('src/components/Room.jsx'), /onOpenSvcBot: onOpenSvc \? \(botId\) => latest\.current\.onOpenSvc\?\.\(botId\) : null/);
  assert.match(read('src/App.jsx'), /onOpenSvc=\{svc\.enabled && !config\.windowRoomId \? \(botId\) => openSvc\(\{ botId, tab: 'home' \}\) : null\}/);
  assert.equal(createI18n('ko').t('chat.msg.goCheck'), '확인하러 가기');
  assert.equal(createI18n('en').t('chat.msg.goCheck'), 'Go check');
});
