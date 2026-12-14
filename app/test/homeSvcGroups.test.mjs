// 홈의 서비스 봇 카드(fix-review, 사용자 원래 요청 범위): 내 확인 필요 아래에 진행 중·기다리는 중 · 다가오는 예정 · 최근 결과.
// 계산은 Mac 홈 카드·폰 홈이 같은 함수(src/lib/serviceBots.js homeSvcGroups), 폰 서비스 봇 칸의 liveRuns·upcoming·runStateText 도 같은 파일에서 가져와요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { HOME_SVC_GROUP_MAX, homeSvcGroups, inText, liveRuns, runStateText } from '../src/lib/serviceBots.js';
import { readKoSource } from './koSource.mjs';

const NOW = Date.parse('2026-12-03T09:00:00Z');
const iso = (min) => new Date(NOW + min * 60e3).toISOString();
const BOTS = [{ id: 1, name: 'CI 지킴이', state: 'on' }, { id: 2, name: '메일 비서', state: 'on' }, { id: 3, name: '멈춘 봇', state: 'paused' }];
const RUNS = {
  1: [
    { id: 11, botId: 1, kind: 'webhook', state: 'running', startedAt: iso(-6), roomId: 5 },
    { id: 12, botId: 1, kind: 'mention', state: 'done', startedAt: iso(-90), endedAt: iso(-80), usage: { ms: 120000 }, summary: { text: '## 테스트를 고쳤어요\n자세히' }, roomId: 5 },
    { id: 13, botId: 1, kind: 'webhook', state: 'failed', error: 'expired', endedAt: iso(-30) },
  ],
  2: [
    { id: 21, botId: 2, kind: 'schedule', state: 'waiting_mac', createdAt: iso(-3), expiresAt: iso(60 * 20) },
    { id: 22, botId: 2, kind: 'chat', state: 'needs_owner', startedAt: iso(-1), summary: { ask: '메일 정리해 줘' } },
    { id: 23, botId: 2, kind: 'lookaround', state: 'done', endedAt: iso(-10), summary: { look: { suggestions: [{ title: 'a' }, { title: 'b' }] } } },
    { id: 24, botId: 2, kind: 'upkeep', state: 'cancelled', endedAt: iso(-200) },
  ],
};
const TRIGGERS = {
  1: [
    { id: 101, kind: 'schedule', state: 'on', nextAt: iso(180), schedule: { cron: '0 9 * * 1-5' }, targetRoom: 5 },
    { id: 102, kind: 'webhook', state: 'on' },
    { id: 103, kind: 'schedule', state: 'paused', origin: 'template', schedule: { cron: '0 18 * * *' } },
    { id: 104, kind: 'schedule', state: 'paused', origin: 'self', schedule: { cron: '0 7 * * *' } },
  ],
  2: [
    { id: 201, kind: 'lookaround', state: 'on', nextAt: iso(25) },
    { id: 202, kind: 'upkeep', state: 'on', nextAt: iso(60 * 18) },
  ],
  3: [{ id: 301, kind: 'schedule', state: 'on', nextAt: iso(5), schedule: { cron: '0 12 * * *' } }],
};
const title = (id) => (id === 5 ? '배포' : '');
const g = (o = {}) => homeSvcGroups({ enabled: true, bots: BOTS, runs: RUNS, triggers: TRIGGERS, roomTitle: title, now: NOW, ...o });

test('진행 중·기다리는 중: 최근 것부터, 까닭(일하는 중·주인의 확인·실행 Mac 꺼짐)과 결과 채널까지', () => {
  const r = g();
  assert.deepEqual(r.live.map((l) => l.run.id), [22, 21, 11]);
  assert.equal(r.live[0].sub, '주인의 확인을 기다려요');
  assert.equal(r.live[0].title, '메일 비서 · 봇 대화 · 메일 정리해 줘');
  assert.match(r.live[1].sub, /^실행 Mac이 꺼져 있어 기다려요 · .+까지$/);
  assert.equal(r.live[2].sub, '일하는 중 · 6분째 · 결과 → 배포');
  assert.deepEqual(r.live.map((l) => l.tone), ['warn', 'wait', 'acc']);
});

test('다가오는 예정: 켠 예약·둘러보기·기억 정리의 다음 회차를 가까운 것부터(상대 시각), 그다음 손봐야 할 멈춘 것', () => {
  const r = g();
  assert.deepEqual(r.soon.map((l) => l.trigger.id), [201, 101, 202, 103, 301]);
  assert.deepEqual(r.soon.slice(0, 3).map((l) => l.sub.split(' · ')[0]), ['25분 뒤', '3시간 뒤', inText(iso(60 * 18), NOW)]);
  assert.equal(r.soon[0].title, '메일 비서 · 둘러보기');
  assert.equal(r.soon[1].sub, '3시간 뒤 · 결과 → 배포');
  assert.equal(r.soon[2].title, '메일 비서 · 기억 정리');
  assert.equal(r.soon[3].sub, '멈춘 채예요 · 템플릿에서 옴 · 켜야 돌아요');
  assert.equal(r.soon[4].sub, '봇이 멈춰 있어 돌지 않아요');
  assert.ok(!r.soon.some((l) => l.trigger.id === 104), '내가 멈춘 것은 손볼 것이 아니에요');
  assert.ok(!r.soon.some((l) => l.trigger.id === 102), '웹훅은 예정이 없어요');
});

test('최근 결과: 끝·실패·멈춤을 최근 것부터 3개, 한 줄 요약', () => {
  const r = g();
  assert.equal(HOME_SVC_GROUP_MAX.recent, 3);
  assert.deepEqual(r.recent.map((l) => l.run.id), [23, 13, 12]);
  assert.equal(r.counts.recent, 4);
  assert.equal(r.recent[0].title, '메일 비서 · 둘러보기 · 제안 2개');
  assert.equal(r.recent[1].sub, `실패 · ${runStateText(RUNS[1][2]).replace(/^실패 · /, '')}`);
  assert.equal(r.recent[1].tone, 'bad');
  assert.equal(r.recent[2].title, 'CI 지킴이 · 멘션 · 테스트를 고쳤어요');
  assert.equal(r.recent[2].sub, '끝 · 2분 · 1시간 전 · 결과 → 배포');
});

test('워크스페이스·꺼진 기능: 결과 채널이 지금 워크스페이스에 없으면 빼고(채널 없는 것은 늘), 끈 계정·봇 없음은 빈 묶음', () => {
  const r = g({ roomOk: () => false });
  assert.deepEqual(r.live.map((l) => l.run.id), [22, 21]);
  assert.ok(!r.soon.some((l) => l.trigger.id === 101));
  assert.deepEqual(r.recent.map((l) => l.run.id), [23, 13, 24]);
  for (const o of [{ enabled: false }, { bots: [] }, { bots: null }]) assert.deepEqual(g(o).counts, { live: 0, soon: 0, recent: 0 });
  assert.equal(inText(iso(0.5), NOW), '곧');
  assert.deepEqual(liveRuns(BOTS, RUNS).map((x) => x.run.id), [22, 21, 11]);
});

test('화면: Mac 카드와 폰 홈이 같은 함수·같은 묶음 이름, 내 확인 필요가 맨 위, "사용자가 빼기로 했다"는 옛 주석은 없음', () => {
  const mac = readKoSource(new URL('../src/components/HomeSvc.jsx', import.meta.url), 'utf8');
  const phone = readKoSource(new URL('../../mobile/src/ui/ServiceBots.jsx', import.meta.url), 'utf8');
  const phoneLib = readKoSource(new URL('../../mobile/src/ui/serviceBots.js', import.meta.url), 'utf8');
  for (const src of [mac, phone]) {
    assert.match(src, /homeSvcGroups\(/);
    for (const t of ['진행 중·기다리는 중', '다가오는 예정', '최근 결과']) assert.ok(src.includes(`'${t}'`) || (src === phone && ['live', 'soon', 'recent'].every((k) => src.includes(`'home.svc.group.${k}'`))) || (src === mac && readKoSource(new URL('../core/i18n/ko/home.mjs', import.meta.url), 'utf8').includes(`'${t}'`)), t); // 맥 카드의 묶음 이름은 사전 home.svc.group.* 에 있음
    assert.doesNotMatch(src, /꼭 답해야 할 것만|봇 화면에서 봐요/);
  }
  assert.ok(mac.indexOf('<h3>내 확인 필요</h3>') < mac.indexOf('<div className="hsvc-trio">'));
  assert.ok(phone.indexOf('내 확인 필요{total') < phone.indexOf('HOME_GROUPS.map'));
  assert.match(phoneLib, /export \{ RUN_KIND, endedRuns, liveRuns, runStateText, runTitle, upcoming \} from '@app\/lib\/serviceBots\.js';/);
  const board = readKoSource(new URL('../src/components/HomeBoard.jsx', import.meta.url), 'utf8');
  assert.doesNotMatch(board, /꼭 답해야 할 것만/);
  const lib = readKoSource(new URL('../src/lib/serviceBots.js', import.meta.url), 'utf8');
  assert.doesNotMatch(lib, /넣지 않아요\(봇 화면에서 봐요\)|꼭 답해야 할 것만/);
});

test('승인 종류 이름은 Mac·폰이 같은 함수(askKindName): Mac 작업 확인 · 명령 실행 승인 · 파일 수정 승인 · <도구> 승인', async () => {
  const { askKindName, askRow, homeSvcLine } = await import('../src/lib/serviceBots.js');
  assert.equal(askKindName({ kind: 'svcRun', tool: '서비스 봇 PC 작업' }), 'Mac 작업 확인');
  assert.equal(askKindName({ svcBot: { pcWork: true } }), 'Mac 작업 확인');
  for (const tool of ['Bash', 'commandExecution', 'execute']) assert.equal(askKindName({ kind: 'tool', tool }), '명령 실행 승인', tool);
  assert.equal(askKindName({ act: 'command', tool: 'x' }), '명령 실행 승인');
  for (const tool of ['Edit', 'Write', 'fileChange']) assert.equal(askKindName({ kind: 'tool', tool }), '파일 수정 승인', tool);
  assert.equal(askKindName({ kind: 'svcPush', tool: 'push·PR 만들기' }), 'push·PR 만들기 승인');
  assert.equal(askKindName({}), '도구 승인');
  assert.match(askRow({ id: 1, botName: 'b', kind: 'tool', tool: 'Write' }).title, /b · 파일 수정 승인/);
  assert.equal(homeSvcLine({ kind: 'ask', botName: 'b', ask: { kind: 'tool', tool: 'Bash' } }).title, '명령 실행 승인');
  const home = readKoSource(new URL('../src/components/ServiceBotHome.jsx', import.meta.url), 'utf8');
  assert.match(home, /<b>\{askKindName\(a\)\}<\/b>/);
  const phone = readKoSource(new URL('../../mobile/src/ui/serviceBots.js', import.meta.url), 'utf8');
  assert.match(phone, /export const askKind = \(a\) => askKindName\(a\);/);
});
