// 서비스 봇 r3 정리(소유자 결정 D2·D5·D6, 2026-12-15): 채널 안 단 하나의 자리, 승인은 알림 패널·봇 홈 탭 두 곳, 봇 화면 군더더기 빼기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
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

test('서비스 봇 화면은 봇 하나만 보여요(탭 줄·나란히 보기 없음)', () => {
  const bots = read('src/components/ServiceBots.jsx');
  assert.doesNotMatch(bots, /SvcDesk|useSvcDesk|svcDesk|data-drag-kind="svcbot"|onPin/);
  assert.match(bots, /<BotPane key=\{bot\.id\} bot=\{bot\} tab=\{tab\} onTab=\{setTab\}/);
  assert.match(bots, /onClick=\{\(\) => onSel\(b\.id\)\}/);
  for (const f of ['src/components/SvcDesk.jsx', 'src/lib/svcDesk.js', 'src/lib/useSvcDesk.js']) assert.equal(existsSync(new URL(`../${f}`, import.meta.url)), false, f);
  assert.doesNotMatch(read('src/App.jsx'), /svcDeskStorageKey|deskKey=/);
  // 예전 배치 값은 로그아웃할 때 계속 지워요
  assert.match(read('src/lib/draftKey.js'), /k\.startsWith\('svcDesk:'\)/);
});

test('확인 수는 막대·목록 줄·홈 탭 배지에만: 봇 머리 "확인 필요" 칩·홈 탭 묶음 숫자·"답할 때까지 남아요" 없음', () => {
  const bots = read('src/components/ServiceBots.jsx');
  const head = bots.slice(bots.indexOf('function DetailHead('), bots.indexOf('async function moveHere('));
  assert.doesNotMatch(head, /status\.key === 'asks'|nav\.rail\.needsReview/);
  assert.match(bots, /tb\.id === 'home' && asks > 0 && <span className="svc-tab-badge">/);
  const home = read('src/components/ServiceBotHome.jsx');
  assert.match(home, /<Section title=\{t\('bots\.group\.asks'\)\} tone="warn">/);
  assert.doesNotMatch(home, /askAside/);
  for (const l of ['ko', 'en']) assert.equal(createI18n(l).has('bots.homeTab.askAside'), false);
});

test('봇 목록은 하나: "서비스 봇 확인"·"내 봇" 묶음 이름 없음, 다른 Mac 봇만 작은 묶음(r3 D6)', () => {
  const bots = read('src/components/ServiceBots.jsx');
  assert.match(bots, /\{g\.label && <div className="side-label">/);
  assert.match(bots, /groupBots\(bots\)/); // 이름으로 찾기는 ⌘K 의 '서비스 봇' 묶음(2026-12-21)
  for (const l of ['ko', 'en']) assert.equal(createI18n(l).has('bots.group.mine'), false);
});

test('트리거 묶음: 거르기·검색·정렬은 트리거가 많을 때만, 안내 상자·아래 설명 줄 없음(r3 D6)', () => {
  const trig = read('src/components/ServiceBotTriggers.jsx');
  assert.match(trig, /const MANY_TRIGGERS = 6;/);
  assert.match(trig, /const many = all\.length >= MANY_TRIGGERS;/);
  assert.match(trig, /\{many && \(\n\s+<>\n\s+<SlideGroup className="svc-filters"/);
  assert.doesNotMatch(trig, /bots\.tf\.note|bots\.tf\.footNote|svc-foot-note/);
  for (const l of ['ko', 'en']) for (const k of ['bots.tf.note', 'bots.tf.footNote']) assert.equal(createI18n(l).has(k), false, k);
});

test('설정 탭: 첫 묶음 제목·"봇" 카드 제목 반복 없음, 기억 묶음은 상자 없이 한 줄 + 단추(r3 D6)', () => {
  assert.match(read('src/components/ServiceBotSettingsHub.jsx'), /\{s\.id !== 'general' && <h2 className="svc-sethub-h">\{s\.label\}<\/h2>\}/);
  assert.doesNotMatch(read('src/components/ServiceBotSettings.jsx'), /bots\.st\.botHead/);
  const mem = read('src/components/ServiceBotTabs.jsx');
  assert.match(mem, /<div className="svc-line"><p className="svc-mut">\{t\('bots\.mem\.noFolder'\)\}<\/p>/);
  const ko = createI18n('ko');
  for (const k of ['bots.mem.noFolder', 'bots.st.purposeSub', 'bots.st.repoNote', 'bots.st.replyCheckNote']) assert.ok(ko.t(k).length <= 40, k);
  assert.equal(ko.has('bots.st.botHead'), false);
});

test('봇이 없을 때: 제목 + [만들기] + 템플릿만, 목록 두 줄 안내·설명 카드 두 장 없음(r3 D6)', () => {
  const bots = read('src/components/ServiceBots.jsx');
  const empty = bots.slice(bots.indexOf('function EmptyDesk('), bots.indexOf('function BotPane('));
  assert.match(empty, /<h2>\{t\('bots\.desk\.title'\)\}<\/h2>/);
  assert.match(empty, /bots\.desk\.fromScratch/);
  assert.match(empty, /TEMPLATES\.map/);
  assert.doesNotMatch(empty, /desk\.lead|desk\.note|svc-empty-notes/);
  assert.doesNotMatch(bots, /bots\.list\.emptyHint/);
  for (const k of ['bots.desk.lead', 'bots.desk.note1.title', 'bots.list.emptyHint']) assert.equal(createI18n('ko').has(k), false, k);
});

test('⌘K 예시 질문 "서비스 봇은 어떻게 만들어?"는 서비스 봇을 쓰는 계정에만(audit 1-4 #13)', () => {
  assert.match(read('src/dialogs/SearchPalette.jsx'), /return svcOn \? ex : ex\.slice\(0, 2\);/);
  assert.match(read('src/App.jsx'), /<SearchPalette svcOn=\{svc\.enabled\} /);
});
